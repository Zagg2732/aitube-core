// yt2script 실행기: 잡 자식 안에서 yt2script로 실행하고 잡 종류의 결과 계약 형태를 돌려준다.
// - transcribe: processVideo로 실제 다운로드·전사를 하고 결과 문서에서 전사 결과 계약 필드만 꺼낸다.
//   도구(yt-dlp·ffmpeg·whisper-cli)는 자식 PATH에서 찾고, 자식 프로세스 그룹 안에서 돈다.
// - summarize: claim 응답의 실행 입력(제목·전사 세그먼트)으로 summarize를 부른다. Ollama는 yt2script 기본 주소다.
import type { SummaryResult, TranscriptResult } from '@aitube/job-contracts'
import {
  createFfmpegWavConverter,
  createOllamaGenerator,
  createOllamaModelCheck,
  createWhisperModelCheck,
  createWhisperTranscriber,
  createYtDlpAudioDownloader,
  createYtDlpVideoInfoFetcher,
  ProcessingError,
  processVideo,
  summarize,
  type VideoId,
  videoUrl,
} from 'yt2script'
import type { JobChildRequest } from './job-process.client.js'

type TranscribeChildRequest = Extract<JobChildRequest, { kind: 'transcribe' }>
type SummarizeChildRequest = Extract<JobChildRequest, { kind: 'summarize' }>

/** 지원하는 whisper 모델: 운영 모델 파일은 large-v3 하나다 */
const SUPPORTED_WHISPER_MODEL = 'large-v3'

/** 요약 형식 검사 실패 때 다시 요청하는 횟수(첫 요청 포함 최대 3회) */
const SUMMARY_RETRIES = 2

/** 이 실행기가 실행하지 않는 잡(지원하지 않는 모델). 메시지에는 잡 종류·모델 이름만 싣는다 */
export class UnsupportedJobError extends Error {
  override readonly name = 'UnsupportedJobError'
}

/** 잡 하나를 실행해 잡 종류의 결과 계약 형태를 돌려준다. 실행하지 않는 잡이면 UnsupportedJobError를 던진다 */
export function createYt2scriptJobResult(
  request: JobChildRequest,
): Promise<TranscriptResult | SummaryResult> {
  if (request.kind === 'summarize') return createSummaryResult(request)
  return createTranscriptResult(request)
}

/** 로그용 실패 설명: ProcessingError는 kind·stage만 싣는다(도구 args·stderr·프롬프트·전사 문장 없음) */
export function describeYt2scriptFailure(error: unknown): string {
  if (error instanceof ProcessingError) {
    return `yt2script 처리 실패(kind=${error.kind}, stage=${error.stage ?? '없음'})`
  }
  if (error instanceof UnsupportedJobError) return error.message
  return `yt2script 실행기 오류(${(error as Error).name})`
}

async function createTranscriptResult(request: TranscribeChildRequest): Promise<TranscriptResult> {
  const { whisperModel } = request.params
  if (whisperModel !== SUPPORTED_WHISPER_MODEL) {
    throw new UnsupportedJobError(`지원하지 않는 whisper 모델입니다: ${whisperModel}`)
  }
  const modelsDir = request.whisperModelsDir
  const outcome = await processVideo(
    {
      link: videoUrl(request.videoId as VideoId),
      whisperModel,
      outputDir: request.outputDir,
    },
    {
      checkModel: createWhisperModelCheck(modelsDir),
      fetchVideoInfo: createYtDlpVideoInfoFetcher(),
      downloadAudio: createYtDlpAudioDownloader(),
      convertToWav: createFfmpegWavConverter(),
      transcribe: createWhisperTranscriber(modelsDir),
      // summary를 넘기지 않으면 processVideo가 요약 의존성을 부르지 않는다
      checkSummaryModel: refuseSummary,
      generate: refuseSummary,
      now: () => new Date(),
    },
  )
  const { source, model, language, segments } = outcome.result.transcript
  return { source, model, language, segments }
}

/** 모델을 확인한 뒤 요약하고 요약 결과 계약 형태로 옮긴다(createdAt은 요약을 마친 UTC 시각) */
async function createSummaryResult(request: SummarizeChildRequest): Promise<SummaryResult> {
  const model = request.params.summaryModel
  await createOllamaModelCheck()(model)
  const { summary, attempts } = await summarize(
    {
      title: request.input.title,
      segments: request.input.segments,
      model,
      contextLength: request.summaryContextLength,
      retries: SUMMARY_RETRIES,
    },
    createOllamaGenerator(),
  )
  return { model, createdAt: new Date().toISOString(), attempts, ...summary }
}

/** 요약 의존성 자리 채움: 요약 없는 processVideo는 부르지 않는다 */
async function refuseSummary(): Promise<never> {
  throw new UnsupportedJobError('전사 잡의 processVideo는 요약을 실행하지 않습니다.')
}
