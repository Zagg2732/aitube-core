// 공개 영상의 숫자·날짜 표시 형식(피드와 상세가 같이 쓴다). 서버에서 렌더하므로 시간대를 서울로 고정한다.
import type { PublicVideoStats } from '@aitube/contracts'

/** 큰 글자 값과 그 뒤에 작게 붙는 단위(예: "3.5" + "만회") */
export interface CountDisplay {
  value: string
  unit: string
}

/** 서울 날짜 조각. month·day는 앞자리 0 없는 숫자, shortDate는 "11.25", dotDate는 "2026.11.25" */
export interface CalendarDate {
  isoDate: string
  year: string
  month: string
  day: string
  weekday: string
  shortDate: string
  dotDate: string
}

export const EMPTY_VALUE = '—'
/** 제목이 없는 영상(수집하지 않은 영상)의 제목 자리 */
export const NO_TITLE = '제목 없음'

const DISPLAY_LOCALE = 'ko-KR'
const DISPLAY_TIME_ZONE = 'Asia/Seoul'
const TEN_THOUSAND = 10_000
// 만 단위 값이 이 이상이면 소수점 없이 반올림한다(예: 123만)
const ROUND_TEN_THOUSANDS_FROM = 100
const TRAILING_ZERO_DECIMAL = /\.0$/
const GROUPED_NUMBER = new Intl.NumberFormat(DISPLAY_LOCALE)
const DATE_PARTS = new Intl.DateTimeFormat(DISPLAY_LOCALE, {
  timeZone: DISPLAY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
})

/** 조회수: 1만 이상은 만 단위로 줄이고("3.5" + "만회"), 그 아래는 쉼표("8,210" + "회"). 수치가 없으면 "—" */
export function formatViewCount(stats: PublicVideoStats | null): CountDisplay {
  if (stats === null) return { value: EMPTY_VALUE, unit: '' }
  if (stats.viewCount < TEN_THOUSAND) {
    return { value: GROUPED_NUMBER.format(stats.viewCount), unit: '회' }
  }
  const tenThousands = stats.viewCount / TEN_THOUSAND
  const value =
    tenThousands >= ROUND_TEN_THOUSANDS_FROM
      ? String(Math.round(tenThousands))
      : tenThousands.toFixed(1).replace(TRAILING_ZERO_DECIMAL, '')
  return { value, unit: '만회' }
}

/** 좋아요: 쉼표("1,483" + "개"). 수치가 없거나 비공개(null)면 "—" */
export function formatLikeCount(stats: PublicVideoStats | null): CountDisplay {
  if (stats === null || stats.likeCount === null) return { value: EMPTY_VALUE, unit: '' }
  return { value: GROUPED_NUMBER.format(stats.likeCount), unit: '개' }
}

/** ISO 시각을 서울 날짜 조각으로 나눈다. 게시일이 없으면 null(화면은 "—") */
export function toCalendarDate(iso: string | null): CalendarDate | null {
  if (iso === null) return null
  const parts = Object.fromEntries(
    DATE_PARTS.formatToParts(new Date(iso)).map((part) => [part.type, part.value]),
  )
  return {
    isoDate: `${parts.year}-${parts.month}-${parts.day}`,
    year: parts.year,
    month: String(Number(parts.month)),
    day: String(Number(parts.day)),
    weekday: parts.weekday,
    shortDate: `${parts.month}.${parts.day}`,
    dotDate: `${parts.year}.${parts.month}.${parts.day}`,
  }
}
