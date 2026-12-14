import { JOBS_PATH } from './jobs-nav'

/** 상세 화면 쿼리(?transcriptGeneration=·?summaryGeneration=)로 고른 세대. 없으면 그쪽은 최신 세대다 */
export interface GenerationSelection {
  transcriptGeneration?: number
  summaryGeneration?: number
}

/** 상세 화면 쿼리 중 세대 선택에 쓰는 값(Next searchParams 모양) */
export interface GenerationQuery {
  transcriptGeneration?: string | string[]
  summaryGeneration?: string | string[]
}

/** 세대 링크 탭 하나(FilterTabs 항목 모양) */
export interface GenerationTab {
  key: string
  href: string
  label: string
  isCurrent: boolean
}

type GenerationSide = keyof GenerationSelection

/** 1 이상의 10진 정수(앞자리 0 없음). 그 밖의 값은 최신 세대로 본다 */
const POSITIVE_INTEGER_PATTERN = /^[1-9][0-9]*$/

/** 상세 화면 경로. 영상 ID를 경로 조각으로 한 번 인코딩한다 */
export function toVideoResultHref(videoId: string): string {
  return `${JOBS_PATH}/${encodeURIComponent(videoId)}`
}

/** URL 쿼리 → 세대 선택. 없거나 잘못된 값(배열 포함)은 최신 세대(undefined) */
export function parseGenerationSelection(query: GenerationQuery): GenerationSelection {
  return {
    transcriptGeneration: parseGeneration(query.transcriptGeneration),
    summaryGeneration: parseGeneration(query.summaryGeneration),
  }
}

/** 세대 선택 → 쿼리 문자열(`?…`). 상세 화면 링크와 API 조회가 같이 쓴다. 고르지 않은 쪽은 빼고, 둘 다 없으면 빈 문자열 */
export function toGenerationQuery(selection: GenerationSelection): string {
  const query = new URLSearchParams()
  if (selection.transcriptGeneration !== undefined) {
    query.set('transcriptGeneration', String(selection.transcriptGeneration))
  }
  if (selection.summaryGeneration !== undefined) {
    query.set('summaryGeneration', String(selection.summaryGeneration))
  }
  return query.size === 0 ? '' : `?${query}`
}

/**
 * 한쪽(전사·요약)의 세대 링크 탭. 링크는 그쪽 세대만 바꾸고 다른 쪽 선택은 그대로 둔다.
 * 현재 표시 중인 세대(응답의 generation)를 현재 탭으로 표시한다
 */
export function toGenerationTabs(
  selection: GenerationSelection,
  side: GenerationSide,
  generations: readonly number[],
  current: number,
): GenerationTab[] {
  return generations.map((generation) => ({
    key: String(generation),
    href: toGenerationQuery({ ...selection, [side]: generation }),
    label: `${generation}차`,
    isCurrent: generation === current,
  }))
}

function parseGeneration(value: string | string[] | undefined): number | undefined {
  // 범위(너무 큰 값 포함)는 API가 판정한다(400)
  return typeof value === 'string' && POSITIVE_INTEGER_PATTERN.test(value)
    ? Number(value)
    : undefined
}
