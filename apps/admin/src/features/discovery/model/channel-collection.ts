import type {
  ChannelCollectionFailureCode,
  ChannelCollectionProgress,
  ChannelCollectionReason,
  ChannelCollectionStatus,
} from '@aitube/contracts'
import { formatDateTime } from '@/lib/format-date-time'

interface ProgressItem {
  key: keyof ChannelCollectionProgress
  label: string
}

/** 수집 실패 코드 → 관리자에게 보여 줄 사유 */
export const COLLECTION_FAILURE_LABELS: Record<ChannelCollectionFailureCode, string> = {
  api_key_missing: 'YouTube API 키가 설정되지 않음',
  quota_exceeded: 'YouTube API 할당량 초과',
  youtube_api_error: 'YouTube API 호출 오류(재시도 후에도 실패)',
  raw_log_save_failed: '원본 응답 저장 실패',
  db_write_failed: 'DB 저장 실패',
  interrupted: '수집 중 서버가 중단됨',
  unexpected: '예상하지 못한 오류',
}

/** 진행 집계 표시 순서 */
export const PROGRESS_ITEMS: readonly ProgressItem[] = [
  { key: 'collectedCount', label: '수집' },
  { key: 'transcribedCount', label: '전사 완료' },
  { key: 'summarizedCount', label: '요약 완료' },
  { key: 'failedCount', label: '실패' },
  { key: 'cancelledCount', label: '취소' },
]

const NO_COLLECTION_LABEL = '수집 기록 없음'
/** 상태 줄 끝에 붙이는 수집 사유(승인 예약은 붙이지 않는다) */
const REASON_LABELS: Record<ChannelCollectionReason, string | null> = {
  approval_schedule: null,
  manual: '수동 수집',
  scheduled: '정기 수집',
}

/**
 * 수집 상태 한 줄. 예약 대기는 실행 예정 시각, 수집 중은 시작 시각, 그 밖은 끝난 시각을 붙이고,
 * 실제로 실행한 수집(수집 중·완료·실패)은 재시도 횟수를 붙인다
 */
export function formatCollectionStatus(collection: ChannelCollectionStatus | null): string {
  if (collection === null) return NO_COLLECTION_LABEL
  const at = formatDateTime(collection.at)
  const retry = `재시도 ${collection.retryCount}회`
  const parts = formatStateParts(collection, at, retry)
  const reasonLabel = REASON_LABELS[collection.reason]
  if (reasonLabel !== null) parts.push(reasonLabel)
  return parts.join(' · ')
}

function formatStateParts(
  collection: ChannelCollectionStatus,
  at: string,
  retry: string,
): string[] {
  switch (collection.state) {
    case 'scheduled':
      return ['예약 대기', `${at} 실행 예정`]
    case 'running':
      return ['수집 중', `${at} 시작`, retry]
    case 'collected':
      return ['완료', `${collection.videoCount}편`, at, retry]
    case 'failed':
      // failed면 계약상 실패 코드가 있다(타입은 null을 포함해 기본 사유로 좁힌다)
      return ['실패', COLLECTION_FAILURE_LABELS[collection.failureCode ?? 'unexpected'], at, retry]
    case 'skipped':
      return ['건너뜀', at]
  }
}
