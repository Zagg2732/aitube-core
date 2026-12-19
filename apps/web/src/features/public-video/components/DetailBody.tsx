import type { PublicSummaryWatchPoint, PublicVideoDetail } from '@aitube/contracts'
import Link from 'next/link'
import { formatTimestamp, sortScenes, toVideoTimeHref, toWatchUrl } from '../model/video-detail'

interface DetailBodyProps {
  video: PublicVideoDetail
}

interface BlockHeadingProps {
  id: string
  title: string
  count: number
}

interface TechBlockProps {
  aiTech: string[]
  generalTech: string[]
}

interface WatchPointCardProps {
  videoId: string
  watchPoint: PublicSummaryWatchPoint
  order: number
}

/** 상세 본문: 왼쪽 레일(핵심 내용·다룬 기술), 오른쪽 흐름(이런 분께 추천·용어·원본 링크). 빈 블록은 그리지 않는다 */
export function DetailBody({ video }: DetailBodyProps) {
  const techCount = video.aiTech.length + video.generalTech.length
  return (
    <div className="mx-auto grid max-w-page grid-cols-[360px_minmax(0,1fr)] items-start gap-16 px-gutter pt-16 max-lg:grid-cols-1">
      <aside className="sticky top-6 grid gap-16 max-lg:static">
        {video.keyPoints.length > 0 && (
          <section aria-labelledby="key-points-title">
            <BlockHeading id="key-points-title" title="핵심 내용" count={video.keyPoints.length} />
            <ol className="m-0 list-none p-0">
              {video.keyPoints.map((keyPoint, index) => (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: 핵심 내용은 순서가 정해진 고정 목록이고 같은 문장이 겹칠 수 있다
                  key={index}
                  className="grid grid-cols-[46px_minmax(0,1fr)] gap-2 border-rule border-b py-3 font-bold text-[16px] leading-normal"
                >
                  <span
                    aria-hidden="true"
                    className="font-extrabold font-num text-[28px] text-accent-ink leading-[0.95]"
                  >
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span>{keyPoint}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {techCount > 0 && <TechBlock aiTech={video.aiTech} generalTech={video.generalTech} />}
      </aside>
      <div className="grid min-w-0 gap-16">
        {video.watchPoints.length > 0 && (
          <section aria-labelledby="watch-points-title">
            <BlockHeading
              id="watch-points-title"
              title="이런 분께 추천"
              count={video.watchPoints.length}
            />
            <div className="grid gap-6">
              {video.watchPoints.map((watchPoint, index) => (
                <WatchPointCard
                  // biome-ignore lint/suspicious/noArrayIndexKey: 추천 대상은 순서가 정해진 고정 목록이다
                  key={index}
                  videoId={video.videoId}
                  watchPoint={watchPoint}
                  order={index + 1}
                />
              ))}
            </div>
          </section>
        )}
        {video.terms.length > 0 && (
          <section aria-labelledby="terms-title">
            <BlockHeading id="terms-title" title="용어" count={video.terms.length} />
            <dl className="m-0 grid grid-cols-2 gap-x-10 max-sm:grid-cols-1">
              {video.terms.map((term) => (
                <div key={term.term} className="border-rule border-b-2 py-4">
                  <dt className="mb-1 font-black text-[20px] tracking-[-0.03em]">{term.term}</dt>
                  <dd className="m-0 text-[15px] text-ink-2 leading-[1.55]">{term.description}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        <p className="m-0">
          <a
            href={toWatchUrl(video.videoId)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block bg-ink px-4 py-2.5 font-black text-paper hover:bg-accent-ink"
          >
            YouTube에서 원본 보기 ↗
          </a>
        </p>
      </div>
    </div>
  )
}

function BlockHeading({ id, title, count }: BlockHeadingProps) {
  return (
    <h2
      id={id}
      className="mt-0 mb-4 flex items-baseline gap-4 border-bar border-b-4 pb-2 font-black text-[clamp(26px,3vw,40px)] leading-none tracking-[-0.05em]"
    >
      {title}
      <span className="font-extrabold font-num text-[0.56em] text-accent-ink tabular-nums tracking-normal">
        {count}
      </span>
    </h2>
  )
}

function TechBlock({ aiTech, generalTech }: TechBlockProps) {
  return (
    <section aria-labelledby="tech-title">
      <BlockHeading id="tech-title" title="다룬 기술" count={aiTech.length + generalTech.length} />
      {aiTech.length > 0 && (
        <>
          <p className="mt-0 mb-2 font-bold font-code text-[11px] text-mute tracking-[.05em]">
            AI 기술 {aiTech.length}
          </p>
          <ul className="mt-0 mb-6 list-none p-0 font-black text-[clamp(22px,2.2vw,28px)] leading-[1.2] tracking-[-0.035em] [&>li+li]:before:font-bold [&>li+li]:before:text-accent [&>li+li]:before:content-['_/_'] [&>li]:inline">
            {aiTech.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </>
      )}
      {generalTech.length > 0 && (
        <>
          <p className="mt-0 mb-2 font-bold font-code text-[11px] text-mute tracking-[.05em]">
            일반 기술 {generalTech.length}
          </p>
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
            {generalTech.map((name) => (
              <li
                key={name}
                className="border-2 border-ink px-[9px] py-[3px] font-bold font-code text-[12px]"
              >
                {name}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/** 추천 대상 하나: 대상·이유·장면(시각순, 누르면 그 시각부터 여는 링크) */
function WatchPointCard({ videoId, watchPoint, order }: WatchPointCardProps) {
  return (
    <article className="border-2 border-ink bg-card p-6 max-sm:p-4">
      <div className="mb-2 flex items-baseline justify-between gap-4">
        <h3 className="m-0 font-black text-[clamp(20px,2vw,26px)] leading-[1.25] tracking-[-0.035em]">
          {watchPoint.audience}
        </h3>
        <span aria-hidden="true" className="font-extrabold font-num text-[22px] text-accent-ink">
          {String(order).padStart(2, '0')}
        </span>
      </div>
      <p className="mt-0 mb-4 text-[15px] text-ink-2 leading-[1.58]">{watchPoint.reason}</p>
      {watchPoint.scenes.length > 0 && (
        <ul className="m-0 grid list-none gap-2 p-0">
          {sortScenes(watchPoint.scenes).map((scene) => (
            <li key={`${scene.startSec}-${scene.description}`}>
              <Link
                href={toVideoTimeHref(videoId, scene.startSec)}
                className="group grid grid-cols-[84px_minmax(0,1fr)] items-baseline gap-2 border-2 border-ink px-3 py-2 hover:bg-ink hover:text-paper max-sm:grid-cols-[64px_minmax(0,1fr)]"
              >
                <span className="font-extrabold font-num text-[20px] text-accent-ink tabular-nums leading-none group-hover:text-accent">
                  {formatTimestamp(scene.startSec)}
                </span>
                <span className="font-bold text-[14px] leading-[1.45]">{scene.description}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}
