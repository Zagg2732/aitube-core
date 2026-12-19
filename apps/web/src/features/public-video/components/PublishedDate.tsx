import { EMPTY_VALUE, toCalendarDate } from '../model/video-display'

interface PublishedDateProps {
  publishedAt: string | null
}

/** 숫자 띠의 업로드 날짜 "2026년 11월 25일 (수)": 숫자는 크게, 년·월·일·요일은 작게 */
export function PublishedDate({ publishedAt }: PublishedDateProps) {
  const date = toCalendarDate(publishedAt)
  if (date === null) return EMPTY_VALUE
  return (
    <time dateTime={date.isoDate}>
      {date.year}
      <small>년</small> {date.month}
      <small>월</small> {date.day}
      <small>일</small> <small className="ml-1">({date.weekday})</small>
    </time>
  )
}
