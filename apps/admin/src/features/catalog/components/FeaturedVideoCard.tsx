import type { AdminFeaturedVideo } from '@aitube/contracts'
import { ThumbnailLink } from '@/components/ThumbnailLink'
import { formatDateTime } from '@/lib/format-date-time'
import type { FeaturedVideoFormAction } from '../model/featured-video-form'
import { ClearFeaturedVideoForm } from './ClearFeaturedVideoForm'

interface FeaturedVideoCardProps {
  /** 지정 정보와 영상 표시 정보(추천 API가 준다: 목록의 쪽·정렬과 무관하다) */
  featured:
    | (Pick<
        AdminFeaturedVideo,
        'videoId' | 'featuredAt' | 'reasonText' | 'title' | 'channelTitle' | 'thumbnailUrl'
      > & { href: string })
    | null
  clearAction: FeaturedVideoFormAction
}

export function FeaturedVideoCard({ featured, clearAction }: FeaturedVideoCardProps) {
  return (
    <section className="flex max-w-5xl flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <h2 className="font-medium">현재 추천</h2>
      {featured ? (
        <div className="flex flex-col gap-2 text-sm">
          <ThumbnailLink
            href={featured.href}
            label={featured.title || featured.videoId}
            thumbnailUrl={featured.thumbnailUrl}
          />
          {featured.channelTitle && <p>{featured.channelTitle}</p>}
          {featured.reasonText && <p className="whitespace-pre-wrap">{featured.reasonText}</p>}
          <p className="text-zinc-500">
            지정 시각{' '}
            <time dateTime={featured.featuredAt}>{formatDateTime(featured.featuredAt)}</time>
          </p>
        </div>
      ) : (
        <p className="text-sm text-zinc-500">
          지정된 추천 없음 · 공개 피드는 최신 영상을 보여줍니다
        </p>
      )}
      {/* 해제 후에도 폼을 같은 위치에 두어 성공 메시지를 표시한다. */}
      <ClearFeaturedVideoForm action={clearAction} hasFeaturedVideo={featured !== null} />
    </section>
  )
}
