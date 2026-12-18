import { toThumbnailUrl } from '../model/feed-page'

interface VideoThumbnailProps {
  videoId: string
  loading: 'eager' | 'lazy'
}

/** YouTube 썸네일(4:3 원본을 16:9로 자름). 제목 링크가 같은 영상을 가리키므로 대체 텍스트는 비운다 */
export function VideoThumbnail({ videoId, loading }: VideoThumbnailProps) {
  return (
    <div className="relative aspect-video overflow-hidden bg-stage-2">
      {/* biome-ignore lint/performance/noImgElement: 외부 썸네일을 최적화 없이 그대로 보여준다 */}
      <img
        src={toThumbnailUrl(videoId)}
        alt=""
        referrerPolicy="no-referrer"
        loading={loading}
        width={480}
        height={360}
        className="block size-full object-cover"
      />
    </div>
  )
}
