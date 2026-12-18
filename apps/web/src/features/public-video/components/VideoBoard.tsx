import type { PublicVideoListItem } from '@aitube/contracts'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { toVideoHref } from '../model/feed-page'
import {
  EMPTY_VALUE,
  formatLikeCount,
  formatViewCount,
  toCalendarDate,
} from '../model/video-display'
import { CountValue } from './CountValue'
import { VideoThumbnail } from './VideoThumbnail'

interface VideoBoardProps {
  videos: PublicVideoListItem[]
}

interface VideoBoardRowProps {
  video: PublicVideoListItem
}

interface NumberCellProps {
  label: string
  children: ReactNode
}

const NO_TITLE = '제목 없음'

/** 영상 표: 머리(영상·업로드·조회수·좋아요)와 행. 메인 피드는 한 분류라 행에 분류 배지를 넣지 않는다 */
export function VideoBoard({ videos }: VideoBoardProps) {
  return (
    <ol className="m-0 mt-2 list-none p-0">
      <li
        aria-hidden="true"
        className="grid grid-cols-[184px_minmax(0,1fr)_92px_96px_88px] gap-6 border-ink border-b-2 py-2 font-black text-[12px] max-lg:hidden [&>span:nth-child(n+3)]:text-right"
      >
        <span>영상</span>
        <span />
        <span>업로드</span>
        <span>조회수</span>
        <span>좋아요</span>
      </li>
      {videos.map((video) => (
        <VideoBoardRow key={video.videoId} video={video} />
      ))}
    </ol>
  )
}

function VideoBoardRow({ video }: VideoBoardRowProps) {
  const date = toCalendarDate(video.publishedAt)
  return (
    <li className="grid grid-cols-[184px_minmax(0,1fr)_92px_96px_88px] gap-6 group relative border-rule border-b py-4 hover:bg-grey hover:shadow-[-14px_0_0_var(--color-grey),-18px_0_0_var(--color-accent),14px_0_0_var(--color-grey)] max-lg:grid-cols-[168px_minmax(0,1fr)_auto_auto_auto] max-lg:gap-y-2 max-sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_112px] max-sm:gap-x-4 max-sm:gap-y-1.5 max-lg:[&>p:nth-of-type(1)]:col-start-3 max-lg:[&>p:nth-of-type(2)]:col-start-4 max-lg:[&>p:nth-of-type(3)]:col-start-5 max-sm:[&>p:nth-of-type(n)]:col-start-auto">
      <div className="self-start max-lg:col-start-1 max-lg:row-[1/3] max-sm:col-start-3 max-sm:row-[1]">
        <VideoThumbnail videoId={video.videoId} loading="lazy" />
      </div>
      <div className="max-lg:col-[2/-1] max-lg:row-start-1 max-sm:contents">
        <h3 className="mb-1.5 font-black text-[clamp(19px,1.7vw,23px)] leading-[1.28] tracking-[-0.03em] max-sm:col-[1/3] max-sm:row-start-1 max-sm:m-0 max-sm:text-[17px]">
          <Link
            href={toVideoHref(video.videoId)}
            className="after:absolute after:inset-0 after:content-[''] group-hover:text-accent-ink"
          >
            {video.title ?? NO_TITLE}
          </Link>
        </h3>
        <p className="m-0 text-[15px] text-ink-2 leading-[1.55] max-sm:col-[1/-1] max-sm:row-start-2 max-sm:line-clamp-2 max-sm:text-[14px]">
          {video.oneLine}
        </p>
        {video.channelTitle !== null && (
          <p className="mt-1.5 mb-0 font-bold text-[13px] text-mute max-sm:col-[1/-1] max-sm:row-start-4 max-sm:m-0">
            {video.channelTitle}
          </p>
        )}
      </div>
      <NumberCell label="업로드">
        {date === null ? (
          EMPTY_VALUE
        ) : (
          <>
            <time dateTime={date.isoDate}>{date.shortDate}</time>
            <small>{date.year}</small>
          </>
        )}
      </NumberCell>
      <NumberCell label="조회수">
        <CountValue count={formatViewCount(video.stats)} />
      </NumberCell>
      <NumberCell label="좋아요">
        <CountValue count={formatLikeCount(video.stats)} />
      </NumberCell>
    </li>
  )
}

/** 행의 숫자 칸: 값은 크게, 단위·연도는 작게. 태블릿 칸 위치는 행(li)이 정한다 */
function NumberCell({ label, children }: NumberCellProps) {
  return (
    <p className="m-0 text-right font-extrabold font-num text-[26px] tabular-nums leading-none max-lg:row-start-2 max-sm:row-start-5 max-sm:text-left max-sm:text-[17px] [&_small]:mt-1 [&_small]:block [&_small]:font-body [&_small]:font-bold [&_small]:text-[11px] [&_small]:text-mute max-sm:[&_small]:ml-[3px] max-sm:[&_small]:inline">
      <span className="sr-only">{label} </span>
      {children}
    </p>
  )
}
