import type { DiscoveryPreviewChannel, HumanReview } from '@aitube/contracts'
import Link from 'next/link'
import { REVIEW_REASON_LABELS, REVIEW_STATUS_LABELS } from '../api/discovery-review'
import { ChannelReviewForm, type ReviewAction } from './ChannelReviewForm'
import { RecentVideos } from './RecentVideos'
import { rawLogChannelHref } from './raw-log-view'

const count = (value: number | null, empty: string) =>
  value === null ? empty : value.toLocaleString('ko-KR')

// 서버 컴포넌트에서 렌더링하므로 시간대를 고정해 서버 환경과 무관하게 같은 값을 보여준다
const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('ko-KR', {
    timeZone: 'Asia/Seoul',
    dateStyle: 'short',
    timeStyle: 'short',
  })

function Badge({ children }: { children: string }) {
  return (
    <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
      {children}
    </span>
  )
}

/** 최신 관리자 판정(없으면 미검토). 자동 1차 필터 판정과 별개다 */
function HumanReviewSummary({ review }: { review: HumanReview | null }) {
  if (review === null) return <p className="text-sm">관리자 판정: 미검토</p>
  const reasons = [
    review.reasonCode ? REVIEW_REASON_LABELS[review.reasonCode] : null,
    review.reasonText,
  ].filter((value) => value !== null)
  return (
    <p className="text-sm">
      관리자 판정: <strong>{REVIEW_STATUS_LABELS[review.status]}</strong> · {reasons.join(' / ')}
      <span className="text-xs text-zinc-500">
        {' '}
        ({review.reviewedBy}, {dateTime(review.reviewedAt)})
      </span>
    </p>
  )
}

/**
 * 채널 1개의 판정 카드 + 최근 영상 줄.
 * 채널 description은 제3자 연락처가 섞일 수 있어 표시하지 않는다(영상 설명은 RecentVideos에서 접어서 표시).
 */
export function ChannelCard({
  channel,
  reviewAction,
}: {
  channel: DiscoveryPreviewChannel
  /** 있으면 관리자 판정 입력 폼을 보여준다 */
  reviewAction?: ReviewAction
}) {
  const { signals } = channel
  return (
    <li className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex gap-4">
        {channel.thumbnailUrl ? (
          // biome-ignore lint/performance/noImgElement: 외부 썸네일을 최적화 없이 그대로 보여준다
          <img
            src={channel.thumbnailUrl}
            alt=""
            width={64}
            height={64}
            referrerPolicy="no-referrer"
            className="size-16 shrink-0 rounded-full"
          />
        ) : (
          <div className="size-16 shrink-0 rounded-full bg-zinc-200 dark:bg-zinc-800" />
        )}
        <div className="flex min-w-0 flex-col gap-2">
          <div>
            <h3 className="truncate font-medium">{channel.title}</h3>
            <p className="text-sm text-zinc-500">
              구독자 {count(channel.subscriberCount, '비공개')} · 영상{' '}
              {count(channel.videoCount, '정보 없음')}
              {channel.customUrl ? ` · ${channel.customUrl}` : ''}
            </p>
            <p className="text-xs text-zinc-500">
              판정 {dateTime(channel.evaluatedAt)} ({channel.ruleVersion}) · 최근 수집{' '}
              {dateTime(channel.lastFetchedAt)}
            </p>
          </div>
          <div className="flex flex-wrap gap-1">
            {channel.reasons.map((reason) => (
              <Badge key={reason}>{reason}</Badge>
            ))}
          </div>
          <div className="flex flex-wrap gap-1 text-zinc-500">
            <Badge>{`tier:${signals.subscriberTier}`}</Badge>
            {[...signals.categoryHints, ...signals.flags, ...signals.matchedKeywords].map(
              (value) => (
                <Badge key={value}>{value}</Badge>
              ),
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
        <HumanReviewSummary review={channel.humanReview} />
        {reviewAction && <ChannelReviewForm channelId={channel.channelId} action={reviewAction} />}
      </div>
      <Link
        href={rawLogChannelHref(channel.channelId)}
        prefetch={false}
        className="self-start text-sm underline"
      >
        원본 응답 보기
      </Link>
      {channel.recentVideos.length > 0 && <RecentVideos videos={channel.recentVideos} />}
    </li>
  )
}
