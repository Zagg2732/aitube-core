import type { ApprovedChannelCollectionResult, DiscoveryUploadsResponse } from '@aitube/contracts'
import { COLLECTION_FAILURE_LABELS } from './channel-collection'

export const UPLOADS_COPY = {
  submit: '심사용 최근 영상 받기',
  pending: '심사용 최근 영상 수집 중…',
  quota: '예상 쿼터 약 1 unit/대상 채널',
  empty: '심사용 최근 영상을 받을 채널이 없습니다.',
}

export const APPROVED_COLLECTION_COPY = {
  submit: '승인 채널 전체 새 영상 수집',
  pending: '승인 채널 새 영상 수집 중…',
  quota: '예상 쿼터 약 1~2 units/조회 페이지 (채널별 조회 페이지 수에 따라 달라짐)',
  empty: '수집할 승인 채널이 없습니다.',
}

const APPROVED_COLLECTION_STATUS_LABELS: Record<ApprovedChannelCollectionResult['status'], string> =
  {
    collected: '수집 완료',
    failed: '수집 실패',
    busy: '이미 수집 중',
    not_approved: '미승인 채널',
    channel_missing: '채널 없음',
  }

export function formatApprovedCollectionItem(item: ApprovedChannelCollectionResult): string {
  const label = APPROVED_COLLECTION_STATUS_LABELS[item.status]
  const status =
    item.status === 'failed' ? `${label} (${COLLECTION_FAILURE_LABELS[item.code]})` : label
  return `${item.channelId} · ${status} · ${item.videoCount}편`
}

export function formatDiscoveryUploadsSummary(result: DiscoveryUploadsResponse): string {
  return [
    `대상 ${result.targetCount}개`,
    `성공 ${result.succeeded}개`,
    `실패 ${result.failures.length}개`,
    `영상 ${result.videoCount}편`,
    `사용 쿼터(추정) ${result.estimatedQuotaUnits} units`,
  ].join(' · ')
}

export function formatDiscoveryUploadsStop(
  stop: NonNullable<DiscoveryUploadsResponse['quotaStop']>,
): string {
  return `YouTube API 할당량 초과로 ${stop.at}번째 요청에서 수집을 중단했습니다.`
}
