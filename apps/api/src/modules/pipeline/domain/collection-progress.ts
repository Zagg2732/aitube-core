// 승인 채널 수집의 잡 규칙(순수 함수): 수집 잡의 전사 모델과 채널별 진행 집계. 응답 계약은 @aitube/contracts discovery.ts다.
import type { AdminJobState, ChannelCollectionProgress } from '@aitube/contracts'

/** 영상의 대표 잡 상태(종류별 마지막 변경 잡). 그 종류의 잡이 없으면 null */
export interface VideoJobStateEntry {
  transcribe: AdminJobState | null
  summarize: AdminJobState | null
}

/** 승인 채널 수집이 만드는 전사 잡의 whisper 모델(워커가 지원하는 운영 모델, 관리자 화면 제출과 같다) */
export const COLLECTION_WHISPER_MODEL = 'large-v3'

/**
 * 채널에서 수집한 영상별 대표 잡 상태로 진행을 센다(영상 수). 전사 완료·요약 완료는 그 종류의 대표 잡이 COMPLETED인 영상,
 * 실패·취소는 전사·요약 중 하나라도 그 상태인 영상이다. 잡이 없는 영상은 수집 편수에만 든다
 */
export function countCollectionProgress(
  videoIds: readonly string[],
  statesByVideo: ReadonlyMap<string, VideoJobStateEntry>,
): ChannelCollectionProgress {
  const progress: ChannelCollectionProgress = {
    collectedCount: videoIds.length,
    transcribedCount: 0,
    summarizedCount: 0,
    failedCount: 0,
    cancelledCount: 0,
  }
  for (const videoId of videoIds) {
    const states = statesByVideo.get(videoId)
    if (states === undefined) continue
    const kindStates = [states.transcribe, states.summarize]
    if (states.transcribe === 'COMPLETED') progress.transcribedCount += 1
    if (states.summarize === 'COMPLETED') progress.summarizedCount += 1
    if (kindStates.includes('FAILED')) progress.failedCount += 1
    if (kindStates.includes('CANCELLED')) progress.cancelledCount += 1
  }
  return progress
}
