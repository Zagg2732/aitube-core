// 공개(무인증) 영상 피드·상세 계약: GET /public/videos(목록)·GET /public/videos/:videoId(상세).
// apps/api가 만들고 apps/web 공개 화면이 소비한다. 관리자 계약을 재사용하지 않는다(운영 필드가 공개 응답으로 새지 않게 따로 둔다).
import type { PublicVideoCategory } from '@aitube/job-contracts'

export type { PublicVideoCategory } from '@aitube/job-contracts'

export interface PublicVideoStats {
  viewCount: number
  likeCount: number | null
  /** YouTube에서 마지막으로 수치를 받은 시각(ISO 8601) */
  fetchedAt: string
}

/** 공개 목록의 영상 하나 */
export interface PublicVideoListItem {
  videoId: string
  category: PublicVideoCategory
  /** 수집한 영상(discovery)의 제목. 수집하지 않은 영상이면 null */
  title: string | null
  /** 수집한 영상의 채널 이름. 수집하지 않은 영상이면 null */
  channelTitle: string | null
  /** 영상 게시 시각(ISO 8601). 수집하지 않았거나 알 수 없으면 null */
  publishedAt: string | null
  oneLine: string
  /** 보여 주는 요약이 만들어진 시각(ISO 8601) */
  summarizedAt: string
  stats: PublicVideoStats | null
}

/**
 * 공개 목록(200, GET /public/videos?category=&cursor=). 요청 분류(기본 DEV)의 공개 영상을 서울 기준
 * 게시 날짜, 조회수, videoId 내림차순으로 20건씩 준다. 게시일이나 조회수가 없으면 해당 키에서 맨 뒤에 온다.
 * 마지막 쪽의 nextCursor는 null이다. 400 = 잘못된 분류·cursor·쿼리
 */
export interface PublicVideoListResponse {
  items: PublicVideoListItem[]
  nextCursor: string | null
  /** DEV 첫 쪽의 공개 가능한 관리자 추천 또는 목록 첫 영상. 그 외에는 null */
  featured: { video: PublicVideoListItem; source: 'manual' | 'latest' } | null
}

/** 요약 본문의 시각 있는 설명 한 줄(시각은 영상 시작부터 정수 초) */
export interface PublicSummaryDetail {
  startSec: number
  content: string
}

/** 요약 본문의 용어 설명 */
export interface PublicSummaryTerm {
  term: string
  description: string
}

/** 시청 포인트의 장면(시각은 정수 초) */
export interface PublicSummaryScene {
  startSec: number
  description: string
}

/** 시청 포인트: 누구에게 왜 볼 만한지와 해당 장면 */
export interface PublicSummaryWatchPoint {
  audience: string
  reason: string
  scenes: PublicSummaryScene[]
}

/**
 * 공개 상세(200, GET /public/videos/:videoId). 요약은 목록과 같은 대표 요약(관리자 화면과 같은 대표 잡의 최신 세대 리비전)이다.
 * 404 = 공개할 수 없는 영상(승인 채널·대표 요약·공개 분류 필요), 400 = videoId 형식 오류
 */
export interface PublicVideoDetail {
  videoId: string
  category: PublicVideoCategory
  title: string | null
  channelTitle: string | null
  publishedAt: string | null
  summarizedAt: string
  stats: PublicVideoStats | null
  oneLine: string
  keyPoints: string[]
  details: PublicSummaryDetail[]
  terms: PublicSummaryTerm[]
  watchPoints: PublicSummaryWatchPoint[]
  aiTech: string[]
  generalTech: string[]
}
