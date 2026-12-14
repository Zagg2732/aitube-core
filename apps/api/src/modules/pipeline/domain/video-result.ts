// 관리자 영상 결과 상세의 세대 선택 규칙. 응답 계약은 @aitube/contracts pipeline.ts AdminVideoResultResponse다.

/**
 * 보여 줄 리비전 세대. selected = 그 세대를 싣는다, none = 리비전이 아직 없어 결과를 null로 둔다,
 * missing = 요청한 세대의 리비전이 없다(404)
 */
export type RevisionGenerationChoice =
  | { outcome: 'selected'; generation: number }
  | { outcome: 'none' }
  | { outcome: 'missing' }

/**
 * 리비전이 있는 세대(오름차순) 중 보여 줄 세대를 고른다. 요청 세대가 있으면 그 세대, 없으면 최신 세대다.
 * 세대를 요청했는데 리비전이 하나도 없어도 missing이다(요청을 조용히 무시하지 않는다)
 */
export function chooseRevisionGeneration(
  generations: readonly number[],
  requested: number | undefined,
): RevisionGenerationChoice {
  if (requested !== undefined) {
    return generations.includes(requested)
      ? { outcome: 'selected', generation: requested }
      : { outcome: 'missing' }
  }
  const latest = generations.at(-1)
  return latest === undefined ? { outcome: 'none' } : { outcome: 'selected', generation: latest }
}
