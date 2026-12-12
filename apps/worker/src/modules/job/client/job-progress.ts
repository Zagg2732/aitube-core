// 잡 자식의 yt2script 진행 이벤트를 부모 로그로 보낼 만한 진행만 골라낸다(단계 전환·25% 경계·요약 요청 전환).
// 콜백마다 보내면 whisper·yt-dlp 진행률 수백 줄이 로그를 덮으므로 자식에서 걸러 IPC로 보낸다.
import type { OnProgress, ProgressEvent } from 'yt2script'
import type { JobChildProgress, JobProgress } from './job-process.client.js'

/** 부모로 보낼 진행 하나를 받는다 */
export type ReportJobProgress = (progress: JobProgress) => void

type RunningEvent = Extract<ProgressEvent, { state: 'running' }>

/** 진행률을 남기는 간격(%): 25·50·75·100을 처음 넘을 때만 */
const PERCENT_STEP = 25

/**
 * yt2script 진행 콜백을 만든다. 단계는 한 번에 하나씩 돌므로 마지막 단계의 경계·요청 순번만 기억한다.
 * - started: 단계 한 줄. 직전에 시작한 단계와 같으면 생략한다(yt2script는 전사본 저장·완료 문서 저장을 save-result로 연달아 연다).
 *   다른 단계를 사이에 둔 재진입은 남긴다. 오디오 단계는 캐시 적중 여부를 아는 audio 진행(createCachedYtDlp)이 대신 남긴다
 * - running + percent: 25% 경계를 처음 넘을 때 한 줄(한 번에 여러 경계를 넘으면 가장 높은 경계 하나)
 * - running + attempt(요약, percent 없음): 요청 순번이 바뀔 때 한 줄. tokens만 바뀌는 콜백은 남기지 않는다
 * - done·failed·retry: 남기지 않는다(끝·실패는 부모가 남기고, 재요청은 다음 순번 줄이 보인다)
 */
export function createProgressTracker(report: ReportJobProgress): OnProgress {
  let percentStep = 0
  let attempt = 0
  let lastStartedStage: ProgressEvent['stage'] | null = null

  function reportRunning(event: RunningEvent): void {
    if (event.percent !== undefined) {
      const step = Math.floor(event.percent / PERCENT_STEP) * PERCENT_STEP
      if (step <= percentStep) return
      percentStep = step
      report({ type: 'percent', stage: event.stage, percent: step })
      return
    }
    if (event.attempt === undefined || event.attempts === undefined) return
    if (event.attempt === attempt) return
    attempt = event.attempt
    report({ type: 'attempt', stage: event.stage, attempt, attempts: event.attempts })
  }

  return (event) => {
    if (event.state === 'running') {
      reportRunning(event)
      return
    }
    if (event.state !== 'started') return
    percentStep = 0
    attempt = 0
    const isRepeated = event.stage === lastStartedStage
    lastStartedStage = event.stage
    if (isRepeated || event.stage === 'download-audio') return
    report({ type: 'stage', stage: event.stage })
  }
}

/**
 * 진행 하나를 부모에 IPC로 보낸다. 진행은 버려도 되는 정보라 전송 실패(부모 종료로 채널이 닫힘 등)는 무시한다:
 * 콜백이 없으면 Node가 실패를 'error' 이벤트로 던져 자식이 죽는다
 */
export function sendJobProgress(progress: JobProgress): void {
  const message: JobChildProgress = { progress }
  process.send?.(message, () => {})
}
