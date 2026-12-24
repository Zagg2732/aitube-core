/** 관리자 추천 영상 지정 정보 */
export interface AdminFeaturedVideo {
  videoId: string
  /** 지정 시각(ISO 8601) */
  featuredAt: string
  featuredBy: string
  reasonText: string | null
  /** 수집한 영상(discovery)의 제목. 수집하지 않은 영상이면 null */
  title: string | null
  /** 수집한 영상의 채널 이름. 수집하지 않은 영상이면 null */
  channelTitle: string | null
  /** 수집한 영상의 썸네일 URL. 없으면 null */
  thumbnailUrl: string | null
}

/** PUT /admin/catalog/featured 요청 */
export interface UpdateAdminFeaturedVideoRequest {
  videoId: string
  /** 선택 입력, 최대 1,000자 */
  reasonText?: string
}

/** 관리자 GET·PUT /admin/catalog/featured의 200 응답. GET은 지정이 없으면 null, PUT 성공 시 새 지정이 들어간다. DELETE는 지정 유무에 관계없이 204다. */
export interface AdminFeaturedVideoResponse {
  featured: AdminFeaturedVideo | null
}
