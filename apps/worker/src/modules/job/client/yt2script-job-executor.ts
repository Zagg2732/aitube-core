// yt2script 실행기: 잡 자식 안에서 yt2script로 실행하고 잡 종류의 결과 계약 형태를 돌려준다.
// - transcribe: processVideo로 실제 다운로드·전사를 하고 결과 문서에서 전사 결과 계약 필드만 꺼낸다.
//   fetchVideoInfo·downloadAudio는 로컬 오디오 파일 캐시로 감싸고, 캐시가 없어 yt-dlp를 부를 때만 워커 전체 다운로드 슬롯을 잡는다. 도구(yt-dlp·ffmpeg·whisper-cli)는 자식 PATH에서 찾고, 자식 프로세스 그룹 안에서 돈다.
// - summarize: claim 응답의 실행 입력(제목·전사 세그먼트)으로 summarize를 부른다. Ollama는 yt2script 기본 주소다.
// 진행은 report로 알린다(고르는 규칙은 job-progress.ts, 자식이 IPC로 부모에 보낸다).
import type { SummaryResult, TranscriptResult } from '@aitube/job-contracts'
import {
  createFfmpegWavConverter,
  createOllamaGenerator,
  createOllamaModelCheck,
  createWhisperModelCheck,
  createWhisperTranscriber,
  createYtDlpAudioDownloader,
  createYtDlpVideoInfoFetcher,
  type OnProgress,
  processVideo,
  summarize,
  type VideoId,
  videoUrl,
} from 'yt2script'
import { createCachedYtDlp } from './job-audio-cache.js'
import { createIpcDownloadSlot, withDownloadSlot } from './job-download-slot.js'
import type { JobChildRequest } from './job-process.client.js'
import { createProgressTracker, type ReportJobProgress } from './job-progress.js'

type TranscribeChildRequest = Extract<JobChildRequest, { kind: 'transcribe' }>
type SummarizeChildRequest = Extract<JobChildRequest, { kind: 'summarize' }>
type Yt2scriptChildRequest = TranscribeChildRequest | SummarizeChildRequest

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
  request: Yt2scriptChildRequest,
  report: ReportJobProgress,
): Promise<TranscriptResult | SummaryResult> {
  if (request.kind === 'summarize') return createSummaryResult(request, report)
  return createTranscriptResult(request, report)
}

async function createTranscriptResult(
  request: TranscribeChildRequest,
  report: ReportJobProgress,
): Promise<TranscriptResult> {
  const { whisperModel } = request.params
  if (whisperModel !== SUPPORTED_WHISPER_MODEL) {
    throw new UnsupportedJobError(`지원하지 않는 whisper 모델입니다: ${whisperModel}`)
  }
  const modelsDir = request.whisperModelsDir
  const ytDlp = createCachedYtDlp(
    request.audioCacheDir,
    withDownloadSlot(
      {
        fetchVideoInfo: createYtDlpVideoInfoFetcher(),
        downloadAudio: createYtDlpAudioDownloader(),
      },
      createIpcDownloadSlot(),
    ),
    (source) => report({ type: 'audio', source }),
  )
  const outcome = await processVideo(
    {
      link: videoUrl(request.videoId as VideoId),
      whisperModel,
      outputDir: request.outputDir,
    },
    {
      checkModel: createWhisperModelCheck(modelsDir),
      fetchVideoInfo: ytDlp.fetchVideoInfo,
      downloadAudio: ytDlp.downloadAudio,
      convertToWav: createFfmpegWavConverter(),
      transcribe: createWhisperTranscriber(modelsDir),
      // summary를 넘기지 않으면 processVideo가 요약 의존성을 부르지 않는다
      checkSummaryModel: refuseSummary,
      generate: refuseSummary,
      now: () => new Date(),
    },
    createProgressTracker(report),
  )
  const { source, model, language, segments } = outcome.result.transcript
  return { source, model, language, segments }
}

/**
 * 모델을 확인한 뒤 요약하고 요약 결과 계약 형태로 옮긴다(createdAt은 요약을 마친 UTC 시각).
 * summarize는 processVideo 밖이라 단계 시작을 직접 알리고, 생성 진행을 processVideo의 요약 단계 이벤트 모양으로 옮긴다
 */
async function createSummaryResult(
  request: SummarizeChildRequest,
  report: ReportJobProgress,
): Promise<SummaryResult> {
  const model = request.params.summaryModel
  const onProgress: OnProgress = createProgressTracker(report)
  onProgress({ stage: 'check-model', state: 'started' })
  await createOllamaModelCheck()(model)
  onProgress({ stage: 'summarize', state: 'started' })
  const { summary, attempts } = await summarize(
    {
      title: request.input.title,
      segments: request.input.segments,
      model,
      contextLength: request.summaryContextLength,
      retries: SUMMARY_RETRIES,
    },
    createOllamaGenerator(),
    ({ type, ...progress }) => {
      if (type === 'generating') onProgress({ stage: 'summarize', state: 'running', ...progress })
    },
  )
  return { model, createdAt: new Date().toISOString(), attempts, ...summary }
}

/** 요약 의존성 자리 채움: 요약 없는 processVideo는 부르지 않는다 */
async function refuseSummary(): Promise<never> {
  throw new UnsupportedJobError('전사 잡의 processVideo는 요약을 실행하지 않습니다.')
}
