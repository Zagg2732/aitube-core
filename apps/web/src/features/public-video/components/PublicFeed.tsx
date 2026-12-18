import type { PublicVideoListResponse } from '@aitube/contracts'
import Link from 'next/link'
import { FailureAlert } from '@/components/FailureAlert'
import { HttpStatus } from '@/lib/http-status'
import type { ApiResult } from '@/lib/public-api-client'
import { MAIN_FEED, toNextPageHref } from '../model/feed-page'
import { FeaturedStage } from './FeaturedStage'
import { FirstPageLink } from './FirstPageLink'
import { VideoBoard } from './VideoBoard'

interface PublicFeedProps {
  result: ApiResult<PublicVideoListResponse>
  isFirstPage: boolean
}

interface FeedListProps {
  feed: PublicVideoListResponse
  isFirstPage: boolean
}

/** 메인(AI 개발) 피드 한 쪽: 첫 쪽은 추천 영상 무대 + 표, 다음 쪽은 표만. 실패·잘못된 커서는 그 자리 안내 */
export function PublicFeed({ result, isFirstPage }: PublicFeedProps) {
  if (result.ok) return <FeedList feed={result.body} isFirstPage={isFirstPage} />
  if (result.failure === 'http' && result.status === HttpStatus.BAD_REQUEST) {
    return (
      <section role="alert" className="mx-auto max-w-page px-gutter pt-16">
        <h1 className="mb-4 font-black text-[clamp(24px,2.8vw,38px)] leading-[1.2] tracking-[-0.04em]">
          {result.message}
        </h1>
        <FirstPageLink>첫 쪽으로</FirstPageLink>
      </section>
    )
  }
  return (
    <div className="mx-auto max-w-page px-gutter pt-16">
      <FailureAlert failure={result.failure} message={result.message} />
    </div>
  )
}

function FeedList({ feed, isFirstPage }: FeedListProps) {
  const nextPageHref = toNextPageHref(feed.nextCursor)
  return (
    <>
      {feed.featured === null ? (
        <h1 className="sr-only">{MAIN_FEED.name} 영상 요약</h1>
      ) : (
        <FeaturedStage video={feed.featured.video} />
      )}
      <section
        aria-labelledby="feed-title"
        className="mx-auto max-w-page px-gutter pt-16 max-sm:pt-10"
      >
        {!isFirstPage && (
          <p className="mt-0 mb-6">
            <FirstPageLink>처음으로</FirstPageLink>
          </p>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-bar border-b-6 pb-2">
          <h2
            id="feed-title"
            className="m-0 font-black text-[clamp(34px,4vw,56px)] leading-none tracking-[-0.05em]"
          >
            {MAIN_FEED.name}
            <span className="ml-3.5 font-black text-[0.42em] text-mute tracking-[-0.02em] max-sm:mt-1.5 max-sm:ml-0 max-sm:block max-sm:text-[15px]">
              최신 요약
            </span>
          </h2>
          <p className="m-0 font-bold text-[14px] text-mute">업로드 최신순</p>
        </div>
        <p className="mt-4 mb-0 font-bold text-base text-ink-2">{MAIN_FEED.description}</p>
        {feed.items.length > 0 ? (
          <VideoBoard videos={feed.items} />
        ) : (
          <p role="status" className="mt-6 mb-0 font-bold text-mute">
            아직 요약된 영상이 없습니다.
          </p>
        )}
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
    </>
  )
}
