/** 승인 채널 관리 화면 경로. 사이드바 항목과 판정 저장 액션의 갱신 경로가 같이 쓴다 */
export const APPROVED_CHANNELS_PATH = '/admin/channels'

export const APPROVED_CHANNELS_NAV_LABEL = '승인 채널'

/** 현재 경로에 맞는 사이드바 "승인 채널" 항목의 aria-current. 승인 채널 화면이면 page, 그 밖이면 없음 */
export function findApprovedChannelsNavCurrent(pathname: string): 'page' | undefined {
  return pathname === APPROVED_CHANNELS_PATH ? 'page' : undefined
}
