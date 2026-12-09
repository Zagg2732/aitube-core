// 잡 종류·파라미터 계약과 job_key 규칙. api(제출·저장)와 워커(실행)가 같은 스키마로 검증한다.
import { z } from 'zod'

export const JOB_KINDS = ['transcribe', 'summarize'] as const
export type JobKind = (typeof JOB_KINDS)[number]
export const jobKindSchema = z.enum(JOB_KINDS)

/** YouTube 영상 ID: 11자 [A-Za-z0-9_-] */
export const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/

/** 모델 이름 최대 길이(whisper·요약 공통) */
export const MODEL_NAME_MAX_LENGTH = 64

/**
 * whisper 모델 이름(예: large-v3): 소문자·숫자 덩어리를 `.`·`_`·`-` 하나로 잇는다.
 * 대문자·공백·셸 메타문자·콜론·슬래시가 없어 job_key에 그대로 넣어도 콜론이 생기지 않고 1:1로 대응한다.
 */
export const WHISPER_MODEL_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/

/**
 * 요약 모델 이름(예: gemma4:12b): 영문·숫자 덩어리를 `.`·`_`·`-`·`:`·`/` 하나로 잇는다.
 * Ollama 태그의 콜론을 허용하므로 job_key에 그대로 넣지 않는다. 공백·셸 메타문자는 없다.
 */
export const SUMMARY_MODEL_PATTERN = /^[A-Za-z0-9]+(?:[._:/-][A-Za-z0-9]+)*$/

/** transcribe job_key: `transcribe-<videoId 11자>-<whisperModel>` */
export const TRANSCRIBE_JOB_KEY_PATTERN =
  /^transcribe-[A-Za-z0-9_-]{11}-[a-z0-9]+(?:[._-][a-z0-9]+)*$/

const videoIdSchema = z.string().regex(VIDEO_ID_PATTERN, '영상 ID는 11자 [A-Za-z0-9_-]여야 합니다.')

const whisperModelSchema = z
  .string()
  .max(MODEL_NAME_MAX_LENGTH)
  .regex(WHISPER_MODEL_PATTERN, 'whisper 모델 이름 형식이 아닙니다.')

const summaryModelSchema = z
  .string()
  .max(MODEL_NAME_MAX_LENGTH)
  .regex(SUMMARY_MODEL_PATTERN, '요약 모델 이름 형식이 아닙니다.')

/** transcribe 잡 파라미터(= yt2script run <링크> --whisper-model <이름> --no-summary) */
export const transcribeJobParamsSchema = z.strictObject({
  videoId: videoIdSchema,
  whisperModel: whisperModelSchema,
})
export type TranscribeJobParams = z.infer<typeof transcribeJobParamsSchema>

/** summarize 잡 파라미터(= yt2script sum <영상폴더>). 전사 잡과 같은 영상이어야 한다 */
export const summarizeJobParamsSchema = z
  .strictObject({
    videoId: videoIdSchema,
    transcriptJobKey: z
      .string()
      .max(200)
      .regex(TRANSCRIBE_JOB_KEY_PATTERN, '전사 job_key 형식이 아닙니다.'),
    summaryModel: summaryModelSchema,
  })
  .refine((params) => params.transcriptJobKey.startsWith(`transcribe-${params.videoId}-`), {
    message: '전사 job_key의 영상 ID가 videoId와 다릅니다.',
    path: ['transcriptJobKey'],
  })
export type SummarizeJobParams = z.infer<typeof summarizeJobParamsSchema>

export type JobParams = TranscribeJobParams | SummarizeJobParams

/**
 * 같은 영상·같은 모델의 전사 요청이 같은 키가 되는 결정적 job_key(BullMQ jobId로도 쓰므로 콜론 없음).
 * 검증된 파라미터만 받는다: 패턴상 videoId는 11자 고정이고 모델 이름에 콜론이 없어 키 ↔ (videoId, whisperModel)이 1:1이다.
 */
export function transcribeJobKey(params: TranscribeJobParams): string {
  return `transcribe-${params.videoId}-${params.whisperModel}`
}
