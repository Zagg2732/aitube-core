import type { PublicVideoListResponse } from '@aitube/contracts'
import Link from 'next/link'
import { FailureAlert } from '@/components/FailureAlert'
import { HttpStatus } from '@/lib/http-status'
import type { ApiResult } from '@/lib/public-api-client'
import {
  CATEGORY_DESCRIPTIONS,
  CATEGORY_NAMES,
  MAIN_CATEGORY,
  type TabCategory,
} from '../model/category'
import { toNextPageHref } from '../model/feed-page'
import { CategoryHead } from './CategoryHead'
import { CategoryStrip } from './CategoryStrip'
import { EmptyCategory } from './EmptyCategory'
import { FeaturedStage } from './FeaturedStage'
import { FirstPageLink } from './FirstPageLink'
import { VideoBoard } from './VideoBoard'

interface PublicFeedProps {
  category: TabCategory
  result: ApiResult<PublicVideoListResponse>
  isFirstPage: boolean
}

interface FeedListProps {
  category: TabCategory
  feed: PublicVideoListResponse
  isFirstPage: boolean
}

interface BoardTitleProps {
  category: TabCategory
}

export function PublicFeed({ category, result, isFirstPage }: PublicFeedProps) {
  return (
    <>
      <CategoryStrip current={category} />
      <FeedResult category={category} result={result} isFirstPage={isFirstPage} />
    </>
  )
}

function FeedResult({ category, result, isFirstPage }: PublicFeedProps) {
  if (result.ok)
    return <FeedList category={category} feed={result.body} isFirstPage={isFirstPage} />
  if (result.failure === 'http' && result.status === HttpStatus.BAD_REQUEST) {
    return (
      <section role="alert" className="mx-auto max-w-page px-gutter pt-16">
        <h1 className="mb-4 font-black text-[clamp(24px,2.8vw,38px)] leading-[1.2] tracking-[-0.04em]">
          {result.message}
        </h1>
        <FirstPageLink category={category}>첫 쪽으로</FirstPageLink>
      </section>
    )
  }
  return (
    <div className="mx-auto max-w-page px-gutter pt-16">
      <FailureAlert failure={result.failure} message={result.message} />
    </div>
  )
}

function FeedList({ category, feed, isFirstPage }: FeedListProps) {
  const nextPageHref = toNextPageHref(category, feed.nextCursor)
  const firstPageLink = !isFirstPage && (
    <p className="mt-0 mb-6">
      <FirstPageLink category={category}>처음으로</FirstPageLink>
    </p>
  )
  return (
    <>
      {category !== MAIN_CATEGORY && (
        <CategoryHead
          label="분류"
          title={CATEGORY_NAMES[category]}
          description={CATEGORY_DESCRIPTIONS[category]}
        />
      )}
      {category === MAIN_CATEGORY && feed.featured === null && (
        <h1 className="sr-only">{CATEGORY_NAMES[category]} 영상 요약</h1>
      )}
      {feed.featured !== null && <FeaturedStage video={feed.featured.video} />}
      {feed.items.length === 0 ? (
        <EmptyCategory
          heading="이 분류에는 아직 요약된 영상이 없습니다"
          guide="영상이 이 분류로 들어와 요약이 끝나면 여기에 모입니다. 그동안 다른 분류를 둘러보세요."
          current={category}
        >
          {firstPageLink}
        </EmptyCategory>
      ) : (
        <section
          aria-labelledby="feed-title"
          className="mx-auto max-w-page px-gutter pt-16 max-sm:pt-10"
        >
          {firstPageLink}
          <BoardTitle category={category} />
          <VideoBoard videos={feed.items} />
          {nextPageHref !== null && (
            <Link
              href={nextPageHref}
              className="mt-10 flex items-baseline justify-between bg-stage px-6 py-4 font-black text-[clamp(24px,2.6vw,36px)] text-on-stage tracking-[-0.04em] hover:bg-more-hover"
            >
              <span>다음 쪽</span>
              <span aria-hidden="true" className="font-num text-[20px] text-accent">
                →
              </span>
            </Link>
          )}
        </section>
      )}
    </>
  )
}

/** 메인 아닌 분류는 무대의 분류 머리가 이름·설명을 이미 보여 주므로 목록 머리에 되풀이하지 않는다 */
function BoardTitle({ category }: BoardTitleProps) {
  const isMain = category === MAIN_CATEGORY
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-bar border-b-6 pb-2">
        <h2
          id="feed-title"
          className="m-0 font-black text-[clamp(34px,4vw,56px)] leading-none tracking-[-0.05em]"
        >
          {isMain ? (
            <>
              {CATEGORY_NAMES[category]}
              <span className="ml-3.5 font-black text-[0.42em] text-mute tracking-[-0.02em] max-sm:mt-1.5 max-sm:ml-0 max-sm:block max-sm:text-[15px]">
                최신 요약
              </span>
            </>
          ) : (
            '최신 요약'
          )}
        </h2>
        <p className="m-0 font-bold text-[14px] text-mute">업로드 최신순</p>
      </div>
      {isMain && (
        <p className="mt-4 mb-0 font-bold text-base text-ink-2">
          {CATEGORY_DESCRIPTIONS[category]}
        </p>
      )}
    </>
  )
}
