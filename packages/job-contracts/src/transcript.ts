// transcribe 잡 결과(워커 → 서버) 계약: yt2script --no-summary 전사 결과 형태. 시각은 소수 초로 오고 정수 ms로 정규화한다.
import { z } from 'zod'

export type TranscriptResult = z.infer<typeof transcriptResultSchema>

export interface NormalizedTranscriptSegment {
  startMs: number
  endMs: number
  text: string
}

export interface NormalizedTranscript {
  source: 'whisper'
  model: string
  language: string
  segments: NormalizedTranscriptSegment[]
}

/** 0 이상 유한 소수 초 */
const secondsSchema = z.number().nonnegative()

const MS_PER_SECOND = 1000

/** 세그먼트 1개. end == start(길이 0)는 허용하고 end < start(시각 역전)는 거절한다 */
export const transcriptSegmentSchema = z
  .object({
    start: secondsSchema,
    end: secondsSchema,
    text: z.string(),
  })
  .refine((segment) => segment.end >= segment.start, {
    message: '세그먼트 end가 start보다 앞섭니다(시각 역전).',
    path: ['end'],
  })

/**
 * 전사 결과. 세그먼트는 start 오름차순(같은 start 허용)이어야 한다.
 * 앞 세그먼트의 end와 겹치는 것은 순서 규칙으로 보지 않아 거절하지 않는다.
 */
export const transcriptResultSchema = z
  .object({
    source: z.literal('whisper'),
    model: z.string().min(1),
    language: z.string().min(1),
    segments: z.array(transcriptSegmentSchema),
  })
  .superRefine((result, context) => {
    for (let index = 1; index < result.segments.length; index += 1) {
      if (result.segments[index].start < result.segments[index - 1].start) {
        context.addIssue({
          code: 'custom',
          message: '세그먼트 start가 앞 세그먼트보다 작습니다(순서 역전).',
          path: ['segments', index, 'start'],
        })
      }
    }
  })

/** 알 수 없는 입력을 검증하고 정규화한다. 형식이 틀리면 ZodError를 던진다 */
export function parseTranscriptResult(input: unknown): NormalizedTranscript {
  return normalizeTranscript(transcriptResultSchema.parse(input))
}

/** 검증된 전사 결과의 세그먼트 시각을 정수 ms로 바꾼다(반올림은 단조라 순서·end ≥ start가 유지된다) */
export function normalizeTranscript(result: TranscriptResult): NormalizedTranscript {
  return {
    source: result.source,
    model: result.model,
    language: result.language,
    segments: result.segments.map((segment) => ({
      startMs: secondsToMs(segment.start),
      endMs: secondsToMs(segment.end),
      text: segment.text,
    })),
  }
}

/** 정수 ms → 초(normalizeTranscript의 역방향, 반올림한 값 그대로). 예: 1761ms → 1.761초 */
export function msToSeconds(ms: number): number {
  return ms / MS_PER_SECOND
}

/** 소수 초 → 정수 ms(반올림). 예: 1.7605초 → 1761ms */
export function secondsToMs(seconds: number): number {
  return Math.round(seconds * MS_PER_SECOND)
}
