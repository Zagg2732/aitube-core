import type { PublicVideoListItem } from '@aitube/contracts'
import { CATEGORY_NAMES, type TabCategory } from '../model/category'
import { toFeedHref } from '../model/feed-page'
import { CategoryBadge } from './CategoryBadge'
import { MoreLink } from './MoreLink'
import { VideoBoard } from './VideoBoard'

interface SameCategoryVideosProps {
  category: TabCategory
  /** 지금 영상을 뺀 최신 영상(최대 4편) */
  videos: PublicVideoListItem[]
}

/** 상세 맨 아래 "같은 분류 다른 영상": 피드와 같은 표와 그 분류 화면으로 가는 띠 */
export function SameCategoryVideos({ category, videos }: SameCategoryVideosProps) {
  const categoryHref = toFeedHref(category)
  return (
    <section aria-labelledby="same-category-title" className="mx-auto max-w-page px-gutter pt-24">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-bar border-b-6 pb-2">
        <h2
          id="same-category-title"
          className="m-0 font-black text-[clamp(34px,4vw,56px)] leading-none tracking-[-0.05em]"
        >
          같은 분류 다른 영상
        </h2>
        <p className="m-0">
          <CategoryBadge category={category} surface="paper" href={categoryHref} />
        </p>
      </div>
      {videos.length > 0 ? (
        <VideoBoard videos={videos} />
      ) : (
        <p role="status" className="mt-6 mb-0 font-bold text-mute">
          이 분류에는 아직 이 영상뿐입니다.
        </p>
      )}
      <div className="mt-6">
        <MoreLink href={categoryHref}>{`${CATEGORY_NAMES[category]} 모두 보기`}</MoreLink>
      </div>
    </section>
  )
}
