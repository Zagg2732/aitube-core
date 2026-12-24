// 공개 영상 상세 화면(app/(public)/videos/[videoId])으로 가는 링크. 피드·상세·검색 화면이 함께 쓴다.

export function toVideoHref(videoId: string): string {
  return `/videos/${encodeURIComponent(videoId)}`
}

/** 같은 상세 화면을 그 시각(초)부터 여는 링크 */
export function toVideoTimeHref(videoId: string, startSec: number): string {
  return `${toVideoHref(videoId)}?t=${startSec}`
}
