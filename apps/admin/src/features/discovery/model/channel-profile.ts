import type { ChannelProfile } from '@aitube/contracts'
import { formatCount } from '@/lib/format-count'

/** 승인 당시 사본과 현재 값을 나란히 보여 줄 항목 1줄 */
export interface ProfileComparisonRow {
  label: string
  /** 승인 당시 값. 사본이 없으면(사본 저장 전 승인) null */
  snapshot: string | null
  current: string
  /** 사본이 있고 표시 값이 다르면 true */
  isChanged: boolean
}

type FormatProfileField = (profile: ChannelProfile) => string

interface ProfileField {
  label: string
  format: FormatProfileField
}

const EMPTY_LABEL = '정보 없음'
const HIDDEN_SUBSCRIBER_LABEL = '비공개'
/** 비교 항목(설명은 제3자 연락처가 섞일 수 있어 관리자 화면에서도 보여 주지 않는다) */
const PROFILE_FIELDS: readonly ProfileField[] = [
  { label: '채널명', format: (profile) => profile.title },
  { label: '핸들', format: (profile) => profile.customUrl ?? EMPTY_LABEL },
  { label: '구독자', format: formatSubscriberCount },
  { label: '영상 수', format: (profile) => formatCount(profile.videoCount, EMPTY_LABEL) },
  { label: '총 조회수', format: (profile) => formatCount(profile.viewCount, EMPTY_LABEL) },
  { label: '국가', format: (profile) => profile.country ?? EMPTY_LABEL },
]

/** 승인 당시 사본과 현재 채널 정보를 항목별 표시 값으로 비교한다 */
export function compareChannelProfiles(
  snapshot: ChannelProfile | null,
  current: ChannelProfile,
): ProfileComparisonRow[] {
  return PROFILE_FIELDS.map((field) => {
    const currentText = field.format(current)
    const snapshotText = snapshot === null ? null : field.format(snapshot)
    return {
      label: field.label,
      snapshot: snapshotText,
      current: currentText,
      isChanged: snapshotText !== null && snapshotText !== currentText,
    }
  })
}

function formatSubscriberCount(profile: ChannelProfile): string {
  if (profile.hiddenSubscriberCount) return HIDDEN_SUBSCRIBER_LABEL
  return formatCount(profile.subscriberCount, EMPTY_LABEL)
}
