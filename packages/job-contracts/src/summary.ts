// summarize 잡 결과(워커 → 서버) 계약: yt2script sum 요약 결과 형태. 장면 시각은 정수 초, createdAt은 UTC 정수 ms로 정규화한다.
import { z } from 'zod'

export type SummaryResult = z.infer<typeof summaryResultSchema>

export type NormalizedSummary = Omit<SummaryResult, 'createdAt'> & {
  /** createdAt을 UTC 기준 epoch 정수 ms로 바꾼 값 */
  createdAtMs: number
}

/** 빈 문자열이 아닌 텍스트 */
const textSchema = z.string().min(1)

/** 0 이상 정수 초(전사 세그먼트와의 대조는 Ticket 15·18) */
const startSecondsSchema = z.number().int().nonnegative()

export const summaryResultSchema = z.object({
  model: z.string().min(1),
  /** 오프셋(또는 Z)이 있는 ISO 8601. 오프셋 없는 지역 시각은 거절한다 */
  createdAt: z.iso.datetime({ offset: true }),
  attempts: z.number().int().min(1),
  oneLine: textSchema,
  keyPoints: z.array(textSchema),
  details: z.array(z.object({ start: startSecondsSchema, content: textSchema })),
  terms: z.array(z.object({ term: textSchema, description: textSchema })),
  watchPoints: z.array(
    z.object({
      audience: textSchema,
      reason: textSchema,
      scenes: z.array(z.object({ start: startSecondsSchema, description: textSchema })),
    }),
  ),
  aiTech: z.array(textSchema),
  generalTech: z.array(textSchema),
})

/** 알 수 없는 입력을 검증하고 정규화한다. 형식이 틀리면 ZodError를 던진다 */
export function parseSummaryResult(input: unknown): NormalizedSummary {
  return normalizeSummary(summaryResultSchema.parse(input))
}

/** 검증된 요약 결과의 createdAt을 UTC 정수 ms로 바꾼다 */
export function normalizeSummary(result: SummaryResult): NormalizedSummary {
  const { createdAt, ...rest } = result
  return { ...rest, createdAtMs: Date.parse(createdAt) }
}
