import type { ReviewOption } from './human-review'

/** 승인 취소 동작(기존 판정 저장 API에 이 상태와 상태별 사전 사유를 보낸다) */
export const APPROVAL_REVOKE_OPTIONS: readonly ReviewOption[] = [
  { status: 'rejected', label: '거절로 변경' },
  { status: 'on_hold', label: '보류로 변경' },
  { status: 'reset', label: '2차 심사 이전으로' },
]

/** 저장 전 확인 안내(API의 승인 취소 처리: 대기 잡만 취소, 진행 중·완료는 유지, 공개 피드는 현재 승인 채널만) */
export const APPROVAL_REVOKE_NOTICE =
  '승인을 취소합니다. 이 채널에서 아직 대기 중인 전사·요약 작업은 취소되고, 진행 중이거나 끝난 작업은 그대로 남습니다. 공개 피드에서는 이 채널의 영상이 빠집니다.'
