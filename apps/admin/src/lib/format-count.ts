const COUNT_LOCALE = 'ko-KR'

/** 숫자를 천 단위 구분으로 표시한다. 값이 없으면(비공개·미수집) 대체 문구 */
export function formatCount(value: number | null, emptyLabel: string): string {
  return value === null ? emptyLabel : value.toLocaleString(COUNT_LOCALE)
}
