const DISPLAY_LOCALE = 'ko-KR'
// 서버 컴포넌트에서도 렌더링하므로 시간대를 고정해 서버 환경과 무관하게 같은 값을 보여준다
const DISPLAY_TIME_ZONE = 'Asia/Seoul'

/** ISO 시각을 서울 시간대의 짧은 날짜·시각으로 표시한다 */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(DISPLAY_LOCALE, {
    timeZone: DISPLAY_TIME_ZONE,
    dateStyle: 'short',
    timeStyle: 'short',
  })
}

/** ISO 시각을 서울 시간대의 짧은 날짜로 표시한다 */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(DISPLAY_LOCALE, {
    timeZone: DISPLAY_TIME_ZONE,
    dateStyle: 'short',
  })
}
