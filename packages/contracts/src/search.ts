// 공개(무인증) 검색 계약: GET /search?q=. apps/api가 만들고 apps/web 공개 화면이 소비한다.
// 전사 전문·청크 전체 글은 싣지 않는다(구간마다 짧은 발췌와 시각만).

/** hybrid: 의미(벡터)·글자(trigram) 검색을 합침. keyword: 임베딩 서비스 장애·시간 초과로 글자 검색만 */
export type SearchMode = 'hybrid' | 'keyword'

/** 영상 안에서 찾은 전사 구간 하나 */
export interface SearchSegment {
  /** 구간 시작 시각(ms). 상세 화면 재생 위치 */
  startMs: number
  /** 구간 글 발췌(약 150자). 잘린 쪽에는 …을 붙인다 */
  excerpt: string
}

/** 검색 결과 영상 하나 */
export interface SearchResultItem {
  videoId: string
  /** 수집한 영상(discovery)의 제목. 수집하지 않은 영상이면 null */
  title: string | null
  /** 수집한 영상의 채널 이름. 수집하지 않은 영상이면 null */
  channelTitle: string | null
  /** 수집한 영상의 썸네일 URL. 없으면 null */
  thumbnailUrl: string | null
  /** 점수순 전사 구간(최대 2개, 서로 이웃하지 않음). 제목·요약만 일치하면 빈 배열 */
  segments: SearchSegment[]
  /** 영상 제목·요약이 일치했는지(시각 없는 결과) */
  matchedMeta: boolean
}

/** GET /search 200 응답. 결과는 점수순 최대 20편이고 다음 쪽은 없다 */
export interface SearchResponse {
  /** 앞뒤 공백을 지운 질의 */
  query: string
  mode: SearchMode
  results: SearchResultItem[]
}
