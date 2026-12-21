import type { PublicVideoDetail, PublicVideoListResponse } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import type { ReactNode } from 'react'
import type { TabCategory } from '../model/category'
import { toFeedHref } from '../model/feed-page'
import {
  countKeyScenes,
  pickSameCategoryVideos,
  toSummaryScenes,
  toWatchUrl,
} from '../model/video-detail'
import {
  EMPTY_VALUE,
  formatLikeCount,
  formatViewCount,
  NO_TITLE,
  toCalendarDate,
} from '../model/video-display'
import { CategoryBadge } from './CategoryBadge'
import { CategoryStrip } from './CategoryStrip'
import { CountValue } from './CountValue'
import { DetailBody } from './DetailBody'
import { FollowToggle } from './FollowToggle'
import { KeySceneQueueButton } from './KeySceneQueueButton'
import { KeySceneQueueState } from './KeySceneQueueState'
import { PublishedDate } from './PublishedDate'
import { SameCategoryVideos } from './SameCategoryVideos'
import { SectionList } from './SectionList'
import { SectionStepButtons } from './SectionStepButtons'
import { SegmentTimeline } from './SegmentTimeline'
import { ShareMomentButton } from './ShareMomentButton'
import { ShareMomentNotice } from './ShareMomentNotice'
import { VideoDurationText } from './VideoDurationText'
import { WatchEstimateMeter } from './WatchEstimateMeter'
import { WatchPlayer } from './WatchPlayer'
import { WatchProvider } from './WatchProvider'

/** 같은 분류 목록 조회. 탭에 없는 분류(ETC) 영상이면 부르지 않는다(null) */
interface SameCategoryLookup {
  category: TabCategory
  result: ApiResult<PublicVideoListResponse>
}

interface VideoDetailProps {
  video: PublicVideoDetail
  /** 플레이어 시작 시각(?t=). 없으면 처음부터 */
  startSec: number | undefined
  sameCategory: SameCategoryLookup | null
}

interface DetailHeadProps {
  video: PublicVideoDetail
  category: TabCategory | null
  hasSections: boolean
}

interface WatchStageProps {
  video: PublicVideoDetail
  hasSections: boolean
}

interface SectionsAsideProps {
  /** 구간 수. 짧은 상세면 null(빈 값 표시) */
  count: number | null
  /** 제목 오른쪽 조작(재생 따라가기) */
  headerAction?: ReactNode
  children: ReactNode
}

/**
 * 공개 상세: 분류 띠 → 머리 → 재생 무대 → 본문 → 같은 분류 다른 영상. 상세 구간이 없으면 짧은 상세(플레이어만).
 * 정적 내용은 서버에서 그리고, 플레이어·타임라인·지금 구간 강조는 WatchProvider 아래 클라이언트 잎이 맡는다
 */
export function VideoDetail({ video, startSec, sameCategory }: VideoDetailProps) {
  const category = sameCategory?.category ?? null
  const hasSections = video.details.length > 0
  const title = video.title ?? NO_TITLE
  return (
    <>
      <CategoryStrip current={null} videoCategory={category} />
      <WatchProvider
        // 다른 영상으로 옮기면 플레이어·재생 상태를 새로 만든다
        key={video.videoId}
        videoId={video.videoId}
        title={title}
        startSec={startSec}
        details={video.details}
        scenes={toSummaryScenes(video.watchPoints)}
      >
        <DetailHead video={video} category={category} hasSections={hasSections} />
        <WatchStage video={video} hasSections={hasSections} />
        {hasSections && <DetailBody video={video} />}
      </WatchProvider>
      {sameCategory?.result.ok && (
        <SameCategoryVideos
          category={sameCategory.category}
          videos={pickSameCategoryVideos(sameCategory.result.body.items, video.videoId)}
        />
      )}
    </>
  )
}

function DetailHead({ video, category, hasSections }: DetailHeadProps) {
  const summarizedDate = toCalendarDate(video.summarizedAt)
  const extent = hasSections
    ? `상세 ${video.details.length}구간 · 핵심 장면 ${countKeyScenes(video.watchPoints)}개`
    : '한 줄 요약'
  return (
    <section aria-labelledby="detail-title" className="mx-auto max-w-page px-gutter py-10">
      <p className="mt-0 mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 font-extrabold text-[14px] text-mute">
        <b className="bg-accent px-2 py-0.5 font-black text-on-accent">AI 요약</b>
        <CategoryBadge
          category={video.category}
          surface="paper"
          href={category === null ? undefined : toFeedHref(category)}
        />
        <span>
          {video.channelTitle !== null && `${video.channelTitle} · `}
          {extent}
        </span>
      </p>
      <h1
        id="detail-title"
        className="mt-0 mb-6 max-w-[17em] font-black text-[clamp(32px,4.8vw,66px)] leading-[1.05] tracking-[-0.05em] max-sm:text-[32px]"
      >
        {video.title ?? NO_TITLE}
      </h1>
      <p className="mt-0 mb-10 max-w-[38em] font-semibold text-[clamp(18px,1.9vw,24px)] leading-[1.55]">
        {video.oneLine}
      </p>
      <dl className="m-0 grid grid-cols-[1fr_1.6fr_1fr_1fr] border-t-4 border-t-bar border-b border-b-rule max-sm:grid-cols-2 [&_dd]:m-0 [&_dd]:whitespace-nowrap [&_dd]:font-extrabold [&_dd]:font-num [&_dd]:text-[clamp(26px,3vw,40px)] [&_dd]:tabular-nums [&_dd]:leading-[0.95] [&_dd]:tracking-[-0.03em] max-sm:[&_dd]:text-[clamp(22px,6.6vw,30px)] [&_dd_small]:mr-px [&_dd_small]:ml-0.5 [&_dd_small]:font-body [&_dd_small]:font-extrabold [&_dd_small]:text-[0.4em] [&_dd_small]:tracking-normal [&_dt]:font-black [&_dt]:text-[14px] [&_dt]:text-accent-ink max-sm:[&_dt]:text-[11px]">
        <div className="flex min-w-0 flex-col items-start gap-2 py-4 pr-6 max-sm:col-span-full max-sm:gap-1 max-sm:py-2 max-sm:pr-0">
          <dt>채널</dt>
          <dd className="max-w-full whitespace-normal! font-black! font-body! text-[clamp(22px,2.4vw,32px)]! tracking-[-0.04em]! max-sm:text-[clamp(22px,6.6vw,30px)]!">
            {video.channelTitle ?? EMPTY_VALUE}
          </dd>
        </div>
        <div className="flex flex-col items-start gap-2 border-rule border-l px-6 py-4 max-sm:col-span-full max-sm:gap-1 max-sm:border-t max-sm:border-l-0 max-sm:px-0 max-sm:py-2">
          <dt>업로드</dt>
          <dd>
            <PublishedDate publishedAt={video.publishedAt} />
          </dd>
        </div>
        <div className="flex flex-col items-start gap-2 border-rule border-l px-6 py-4 max-sm:gap-1 max-sm:border-t max-sm:border-l-0 max-sm:py-2 max-sm:pr-2.5 max-sm:pl-0">
          <dt>조회수</dt>
          <dd>
            <CountValue count={formatViewCount(video.stats)} />
          </dd>
        </div>
        <div className="flex flex-col items-start gap-2 border-rule border-l py-4 pr-0 pl-6 max-sm:gap-1 max-sm:border-t max-sm:py-2 max-sm:pl-2.5">
          <dt>좋아요</dt>
          <dd>
            <CountValue count={formatLikeCount(video.stats)} />
          </dd>
        </div>
      </dl>
      {summarizedDate !== null && (
        <p className="mt-2 mb-0 text-[13px] text-mute">
          <b className="mr-1 bg-ink px-1.5 py-px text-paper">AI 요약</b>
          <time dateTime={summarizedDate.isoDate}>{summarizedDate.dotDate}</time> 생성
          {hasSections && (
            <>
              {' · 영상 길이 '}
              <VideoDurationText />
            </>
          )}
        </p>
      )}
    </section>
  )
}

/**
 * 숯색 재생 무대. 상세가 있으면 플레이어 | 시간대별 상세, 아래 칸 타임라인·조작 줄(좁은 화면은 플레이어 → 타임라인 → 조작 → 목록).
 * 없으면 플레이어와 짧은 상세 안내·원본 링크
 */
function WatchStage({ video, hasSections }: WatchStageProps) {
  return (
    <section
      aria-label={hasSections ? '영상과 시간대별 상세' : '영상'}
      className="bg-stage text-on-stage theme-dark:shadow-[0_1px_0_#3a3c41,0_-1px_0_#3a3c41] [&_:focus-visible]:outline-accent!"
    >
      <div
        className="mx-auto grid max-w-page grid-cols-[minmax(0,8fr)_minmax(0,4fr)] gap-x-6 px-gutter pt-6 pb-10 data-sections:[grid-template-areas:'frame_side'_'time_time'_'ctrl_ctrl'] not-data-sections:[grid-template-areas:'frame_side'] max-lg:grid-cols-1 max-lg:pt-0 max-lg:data-sections:[grid-template-areas:'frame'_'time'_'ctrl'_'side'] max-lg:not-data-sections:[grid-template-areas:'frame'_'side']"
        data-sections={hasSections ? '' : undefined}
      >
        <WatchPlayer />
        {hasSections ? (
          <>
            <SectionsAside count={video.details.length} headerAction={<FollowToggle />}>
              <SectionList />
            </SectionsAside>
            <SegmentTimeline />
            <WatchControls />
          </>
        ) : (
          <SectionsAside count={null}>
            <p className="my-4 text-[16px] text-on-stage leading-[1.6]">
              이 영상은 <b className="text-accent">한 줄 요약</b>만 있습니다. 시간대별 상세와 핵심
              장면은 아직 정리되지 않았습니다.
            </p>
            <p className="m-0">
              <a
                href={toWatchUrl(video.videoId)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block bg-accent px-4 py-2.5 font-black text-on-accent hover:bg-on-stage hover:text-stage"
              >
                YouTube에서 원본 보기 ↗
              </a>
            </p>
          </SectionsAside>
        )}
      </div>
    </section>
  )
}

/**
 * 조작 줄: 핵심 장면 이어보기 | 예상 시청 시간 | J/K·이 시점 링크, 아래로 이어보기 진행·시점 링크 안내.
 * 중간 폭은 예상 시청이 둘째 줄로, 좁은 화면은 한 열로 쌓이고 J/K만 숨긴다
 */
function WatchControls() {
  return (
    <div className="mt-2 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-6 gap-y-4 border-[#4a4c52] border-t pt-4 [grid-area:ctrl] max-lg:grid-cols-[minmax(0,1fr)_auto] max-sm:grid-cols-1">
      <KeySceneQueueButton />
      <WatchEstimateMeter />
      <div className="col-start-3 row-start-1 flex items-stretch gap-2 justify-self-end max-lg:col-start-2 max-sm:col-start-auto max-sm:row-start-auto max-sm:justify-self-start">
        <SectionStepButtons />
        <ShareMomentButton />
      </div>
      <KeySceneQueueState />
      <ShareMomentNotice />
    </div>
  )
}

/** "시간대별 상세" 칸: 제목·구간 수·제목 옆 조작 + 내용. 상세가 있으면 플레이어 높이 안에서 목록이 스크롤한다 */
function SectionsAside({ count, headerAction, children }: SectionsAsideProps) {
  return (
    <aside
      aria-labelledby="sections-title"
      className="relative min-h-[240px] [grid-area:side] data-short:min-h-0 max-lg:mt-10 max-lg:min-h-0"
      data-short={count === null ? '' : undefined}
    >
      <div className="flex items-baseline justify-between gap-2 border-on-stage border-b-2 pb-2">
        <h2
          id="sections-title"
          className="m-0 font-black text-[22px] leading-[1.6] tracking-[-0.04em]"
        >
          시간대별 상세
          <span className="ml-1.5 font-num text-accent">{count ?? EMPTY_VALUE}</span>
        </h2>
        {headerAction}
      </div>
      {children}
    </aside>
  )
}
