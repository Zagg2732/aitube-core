import type { PublicVideoCategory, PublicVideoListItem } from '@aitube/contracts'
import Link from 'next/link'
import { CATEGORY_NAMES, MAIN_CATEGORY } from '../model/category'
import { toVideoHref } from '../model/feed-page'
import {
  EMPTY_VALUE,
  formatLikeCount,
  formatViewCount,
  toCalendarDate,
} from '../model/video-display'
import { CountValue } from './CountValue'
import { VideoThumbnail } from './VideoThumbnail'

interface FeaturedStageProps {
  video: PublicVideoListItem
}

interface CategoryBadgeProps {
  category: PublicVideoCategory
}

interface PublishedDateProps {
  publishedAt: string | null
}

const NO_TITLE = '제목 없음'

/** 첫 쪽 무대: 추천 영상 하나와 업로드·조회수·좋아요 숫자 띠 */
export function FeaturedStage({ video }: FeaturedStageProps) {
  const href = toVideoHref(video.videoId)
  return (
    <section
      aria-labelledby="featured-title"
      className="bg-stage text-on-stage theme-dark:shadow-[0_1px_0_#3a3c41] [&_:focus-visible]:outline-accent!"
    >
      <div className="mx-auto max-w-page px-gutter">
        <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-start gap-10 py-10 max-lg:grid-cols-1 max-lg:gap-6 max-sm:py-6">
          <Link href={href} tabIndex={-1} aria-hidden="true" className="block hover:opacity-85">
            <VideoThumbnail videoId={video.videoId} loading="eager" />
          </Link>
          <div>
            <p className="mb-4 inline-block bg-accent px-2.5 py-[3px] font-black text-[15px] text-on-accent">
              추천 영상
            </p>
            <h1
              id="featured-title"
              className="mb-4 font-black text-[clamp(30px,4.2vw,58px)] leading-[1.06] tracking-[-0.045em]"
            >
              <Link href={href} className="hover:text-accent">
                {video.title ?? NO_TITLE}
              </Link>
            </h1>
            <p className="mb-4 text-[clamp(16px,1.5vw,19px)] leading-[1.6]">{video.oneLine}</p>
            <p className="m-0">
              <CategoryBadge category={video.category} />
            </p>
          </div>
        </div>
        <dl className="m-0 grid grid-cols-[1.5fr_1fr_1fr] border-on-stage border-t-2 max-sm:grid-cols-2 [&_dd]:m-0 [&_dd]:whitespace-nowrap [&_dd]:font-extrabold [&_dd]:font-num [&_dd]:text-[clamp(30px,3.6vw,52px)] [&_dd]:tabular-nums [&_dd]:leading-[0.95] [&_dd]:tracking-[-0.03em] max-sm:[&_dd]:text-[clamp(24px,7.4vw,34px)] [&_dd_small]:mr-px [&_dd_small]:ml-0.5 [&_dd_small]:font-body [&_dd_small]:font-extrabold [&_dd_small]:text-[0.4em] [&_dd_small]:tracking-normal [&_dt]:font-black [&_dt]:text-[14px] [&_dt]:text-accent max-sm:[&_dt]:text-[11px]">
          <div className="flex flex-col items-start gap-2 py-4 pr-6 max-sm:col-span-full max-sm:gap-1 max-sm:py-2 max-sm:pr-0">
            <dt>업로드</dt>
            <dd>
              <PublishedDate publishedAt={video.publishedAt} />
            </dd>
          </div>
          <div className="flex flex-col items-start gap-2 border-[#4a4c52] border-l px-6 py-4 max-sm:gap-1 max-sm:border-t max-sm:border-l-0 max-sm:py-2 max-sm:pr-2.5 max-sm:pl-0">
            <dt>조회수</dt>
            <dd>
              <CountValue count={formatViewCount(video.stats)} />
            </dd>
          </div>
          <div className="flex flex-col items-start gap-2 border-[#4a4c52] border-l py-4 pr-0 pl-6 max-sm:gap-1 max-sm:border-t max-sm:py-2 max-sm:pl-2.5">
            <dt>좋아요</dt>
            <dd>
              <CountValue count={formatLikeCount(video.stats)} />
            </dd>
          </div>
        </dl>
      </div>
    </section>
  )
}

function CategoryBadge({ category }: CategoryBadgeProps) {
  if (category === MAIN_CATEGORY) {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-black text-[12px] text-accent leading-[1.45] before:size-[7px] before:bg-accent before:content-['']">
        {CATEGORY_NAMES[category]}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center whitespace-nowrap border-2 border-on-stage-mute px-[7px] font-black text-[12px] text-on-stage leading-[1.45]">
      {CATEGORY_NAMES[category]}
    </span>
  )
}

/** "2026년 11월 25일 (수)": 숫자는 크게, 년·월·일·요일은 작게 */
function PublishedDate({ publishedAt }: PublishedDateProps) {
  const date = toCalendarDate(publishedAt)
  if (date === null) return EMPTY_VALUE
  return (
    <time dateTime={date.isoDate}>
      {date.year}
      <small>년</small> {date.month}
      <small>월</small> {date.day}
      <small>일</small> <small className="ml-1">({date.weekday})</small>
    </time>
  )
}
