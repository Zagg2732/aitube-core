// yt2script 실행기: 잡 자식 안에서 yt2script processVideo로 실제 다운로드·전사를 하고
// 결과 문서에서 전사 결과 계약 필드만 꺼낸다.
// 도구(yt-dlp·ffmpeg·whisper-cli)는 자식 PATH에서 찾고, 자식 프로세스 그룹 안에서 돈다.
import type { TranscriptResult } from '@aitube/job-contracts'
import {
  createFfmpegWavConverter,
  createWhisperModelCheck,
  createWhisperTranscriber,
  createYtDlpAudioDownloader,
  createYtDlpVideoInfoFetcher,
  ProcessingError,
  processVideo,
  type VideoId,
  videoUrl,
} from 'yt2script'
import type { JobChildRequest } from './job-process.client.js'

/** 지원하는 whisper 모델: 운영 모델 파일은 large-v3 하나다 */
const SUPPORTED_WHISPER_MODEL = 'large-v3'

/** 이 실행기가 실행하지 않는 잡(요약, 지원하지 않는 모델). 메시지에는 잡 종류·모델 이름만 싣는다 */
export class UnsupportedJobError extends Error {
  override readonly name = 'UnsupportedJobError'
}

/** transcribe 잡 하나를 실행해 전사 결과 계약 형태를 돌려준다. 실행하지 않는 잡이면 UnsupportedJobError를 던진다 */
export async function createYt2scriptJobResult(
  request: JobChildRequest,
): Promise<TranscriptResult> {
  if (request.kind !== 'transcribe') {
    throw new UnsupportedJobError(`${request.kind} 잡은 yt2script 실행기가 아직 실행하지 않습니다.`)
  }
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

/** 로그용 실패 설명: ProcessingError는 kind·stage만 싣는다 */
export function describeYt2scriptFailure(error: unknown): string {
  if (error instanceof ProcessingError) {
    return `yt2script 처리 실패(kind=${error.kind}, stage=${error.stage ?? '없음'})`
  }
  if (error instanceof UnsupportedJobError) return error.message
  return `yt2script 실행기 오류(${(error as Error).name})`
}

/** 요약 의존성 자리 채움: 요약 없는 processVideo는 부르지 않는다 */
async function refuseSummary(): Promise<never> {
  throw new UnsupportedJobError('yt2script 실행기는 요약을 실행하지 않습니다.')
}
