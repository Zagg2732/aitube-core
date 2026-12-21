/** 관리자 잡 화면 경로. 사이드바 항목과 액션의 갱신 경로가 같이 쓴다 */
export const JOBS_PATH = '/admin/jobs'

export const JOBS_NAV_LABEL = '영상 처리'

/** 현재 경로에 맞는 사이드바 "잡" 항목의 aria-current. 잡 화면이면 page, 그 밖이면 없음 */
export function findJobsNavCurrent(pathname: string): 'page' | undefined {
  return pathname === JOBS_PATH ? 'page' : undefined
}
