// 잡 종류·파라미터 계약과 job_key 규칙. api(제출·저장)와 워커(실행)가 같은 스키마로 검증한다.
import { z } from 'zod'
import { JOB_KEY_MAX_LENGTH } from './queue.js'

export type JobKind = (typeof JOB_KINDS)[number]
export type TranscribeJobParams = z.infer<typeof transcribeJobParamsSchema>
export type SummarizeJobParams = z.infer<typeof summarizeJobParamsSchema>
export type ClassifyJobParams = z.infer<typeof classifyJobParamsSchema>
export type JobParams = TranscribeJobParams | SummarizeJobParams | ClassifyJobParams

/** summarize job_key 입력: 전사 잡의 영상·whisper 모델과 요약 모델 */
export interface SummarizeJobKeyInput {
  videoId: string
  whisperModel: string
  summaryModel: string
}

export const JOB_KINDS = ['transcribe', 'summarize', 'classify'] as const
export const jobKindSchema = z.enum(JOB_KINDS)

/** YouTube 영상 ID: 11자 [A-Za-z0-9_-] */
export const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/
const VIDEO_ID_LENGTH = 11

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

/** 요약 모델 기본값(마이그레이션 0006이 pipeline.pipeline_settings에 넣는 값) */
export const DEFAULT_SUMMARY_MODEL = 'gemma4:12b'

const SUMMARIZE_JOB_KEY_PREFIX = 'summarize-'
/** whisper 모델과 요약 모델 사이 구분자. 두 모델 패턴 모두 연속 구분자를 허용하지 않아 모델 이름 안에 나올 수 없다 */
const SUMMARIZE_JOB_KEY_MODEL_SEPARATOR = '--'

/**
 * summarize job_key에 들어가는 요약 모델 부분(encodeURIComponent 결과)의 최대 길이.
 * 접두사(10)·영상 ID(11)·구분자 `-`(1)·최장 whisper 모델 이름(64)·구분자 `--`(2)를 뺀 나머지(112)라,
 * 어떤 전사 잡과 짝지어도 job_key 최대 길이(200)를 넘지 않는다.
 */
export const SUMMARY_MODEL_ENCODED_MAX_LENGTH =
  JOB_KEY_MAX_LENGTH -
  SUMMARIZE_JOB_KEY_PREFIX.length -
  VIDEO_ID_LENGTH -
  1 -
  MODEL_NAME_MAX_LENGTH -
  SUMMARIZE_JOB_KEY_MODEL_SEPARATOR.length

/** 요약 모델 이름(설정 변경 CLI·summarize 파라미터 공용) */
export const summaryModelSchema = z
  .string()
  .max(MODEL_NAME_MAX_LENGTH)
  .regex(SUMMARY_MODEL_PATTERN, '요약 모델 이름 형식이 아닙니다.')
  .refine((model) => encodeURIComponent(model).length <= SUMMARY_MODEL_ENCODED_MAX_LENGTH, {
    message: 'job_key에 넣기에 너무 깁니다(인코딩 후 길이 초과).',
  })

/** transcribe 잡 파라미터(= yt2script run <링크> --whisper-model <이름> --no-summary) */
export const transcribeJobParamsSchema = z.strictObject({
  videoId: videoIdSchema,
  whisperModel: whisperModelSchema,
})

/** summarize 잡 파라미터(= yt2script sum <영상폴더>). 전사 잡과 같은 영상이어야 한다 */
export const summarizeJobParamsSchema = z
  .strictObject({
    videoId: videoIdSchema,
    transcriptJobKey: z
      .string()
      .max(JOB_KEY_MAX_LENGTH)
      .regex(TRANSCRIBE_JOB_KEY_PATTERN, '전사 job_key 형식이 아닙니다.'),
    summaryModel: summaryModelSchema,
  })
  .refine((params) => params.transcriptJobKey.startsWith(`transcribe-${params.videoId}-`), {
    message: '전사 job_key의 영상 ID가 videoId와 다릅니다.',
    path: ['transcriptJobKey'],
  })

export const classifyJobParamsSchema = z.strictObject({
  videoId: videoIdSchema,
  classificationModel: summaryModelSchema,
})

/**
 * 같은 영상·같은 모델의 전사 요청이 같은 키가 되는 결정적 job_key(BullMQ jobId로도 쓰므로 콜론 없음).
 * 검증된 파라미터만 받는다: 패턴상 videoId는 11자 고정이고 모델 이름에 콜론이 없어 키 ↔ (videoId, whisperModel)이 1:1이다.
 */
export function transcribeJobKey(params: TranscribeJobParams): string {
  return `transcribe-${params.videoId}-${params.whisperModel}`
}

/**
 * 전사 완료 뒤 만드는 summarize 잡의 job_key: `summarize-<videoId 11자>-<whisperModel>--<encodeURIComponent(summaryModel)>`.
 * 키 ↔ (videoId, whisperModel, summaryModel)은 전역 1:1이다.
 * - videoId는 11자 고정이라 그 뒤의 `-`까지 위치가 정해진다.
 * - whisper·요약 모델 패턴은 구분자를 연속으로 쓰지 않고 구분자로 시작·끝나지 않는다. 그래서 whisper 부분에는 `--`가 없고
 *   그 뒤 첫 `--`가 경계다(요약 모델은 `-`로 시작하지 않는다).
 * - 요약 모델 부분은 encodeURIComponent라 콜론·슬래시가 %3A·%2F로 바뀌고(키에 콜론 없음), 패턴에 `%`가 없어 디코딩이 1:1이다.
 * 검증된 값만 받는다(길이는 SUMMARY_MODEL_ENCODED_MAX_LENGTH로 job_key 200자 이내 보장).
 */
export function summarizeJobKey(input: SummarizeJobKeyInput): string {
  return `${SUMMARIZE_JOB_KEY_PREFIX}${input.videoId}-${input.whisperModel}${SUMMARIZE_JOB_KEY_MODEL_SEPARATOR}${encodeURIComponent(input.summaryModel)}`
}

/** 영상 ID가 고정 길이라 모델과의 경계가 명확하고 인코딩한 모델 이름에 콜론이 없다. */
export function classifyJobKey(params: ClassifyJobParams): string {
  return `classify-${params.videoId}-${encodeURIComponent(params.classificationModel)}`
}
