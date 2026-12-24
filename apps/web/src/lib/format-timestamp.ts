// 재생 시각 표시("4:07"·"1:02:03"). 상세의 구간·장면 시각과 검색 결과의 구간 시각이 함께 쓴다.

const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3600

/** 초 → "4:07"·"1:02:03"(소수 초는 버린다) */
export function formatTimestamp(timeSec: number): string {
  const totalSec = Math.floor(timeSec)
  const hours = Math.floor(totalSec / SECONDS_PER_HOUR)
  const minutes = Math.floor((totalSec % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)
  const seconds = padTwoDigits(totalSec % SECONDS_PER_MINUTE)
  if (hours === 0) return `${minutes}:${seconds}`
  return `${hours}:${padTwoDigits(minutes)}:${seconds}`
}

function padTwoDigits(value: number): string {
  return String(value).padStart(2, '0')
}
