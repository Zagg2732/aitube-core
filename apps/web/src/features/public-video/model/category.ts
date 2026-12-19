// 공개 분류의 탭 순서·이름·설명. 관리자 화면(features/catalog)의 이름표와 따로 둔다(feature 간 import 금지).
import type { PublicVideoCategory } from '@aitube/contracts'

/** 분류 띠에 보이는 분류 */
export type TabCategory = (typeof CATEGORY_TABS)[number]

/** 분류 띠 순서. 첫 칸이 메인이다. ETC(기타)는 웹 탭에서 숨긴다(API·DB에는 있다) */
export const CATEGORY_TABS = [
  'DEV',
  'NEWS',
  'WORK',
  'CREATE',
  'TALK',
] as const satisfies readonly PublicVideoCategory[]

/** 메인 피드(`/`)의 분류. 주소와 API 쿼리에서 분류를 생략하면 이 분류다 */
export const MAIN_CATEGORY = 'DEV' satisfies TabCategory

/** 공개 이름(분류표). ETC는 탭에 없지만 영상 배지에 쓸 수 있어 이름을 둔다 */
export const CATEGORY_NAMES: Record<PublicVideoCategory, string> = {
  DEV: 'AI 개발',
  NEWS: 'AI 소식',
  WORK: '업무 활용',
  CREATE: '콘텐츠 제작',
  TALK: '인사이트',
  ETC: '기타',
}

export const CATEGORY_DESCRIPTIONS: Record<TabCategory, string> = {
  DEV: 'AI로 코드를 짜고, LLM 앱과 에이전트를 만드는 실무 영상',
  NEWS: '새 모델·제품 발표, 그리고 모델끼리 직접 견준 비교',
  WORK: '문서·회의·일상 업무에 AI를 붙여 쓰는 법',
  CREATE: 'AI로 영상·이미지·게임 같은 콘텐츠를 만드는 과정',
  TALK: 'AI 시대의 커리어·산업 흐름·사회 이야기',
}

/** 탭에 있는 분류만 돌려준다. 탭에 없는 값(ETC·모르는 값·여러 값)은 null */
export function findTabCategory(value: string | string[]): TabCategory | null {
  return CATEGORY_TABS.find((tab) => tab === value) ?? null
}
