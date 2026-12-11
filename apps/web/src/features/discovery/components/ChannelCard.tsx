import type { DiscoveryPreviewChannel, HumanReview } from '@aitube/contracts'
import Link from 'next/link'
import { formatDateTime } from '../model/format-date-time'
import { REVIEW_REASON_LABELS, REVIEW_STATUS_LABELS } from '../model/human-review'
import { toRawLogChannelHref } from '../model/raw-log-display'
import { ChannelReviewForm, type ReviewAction } from './ChannelReviewForm'
import { type HistoryAction, HumanReviewHistory } from './HumanReviewHistory'
import { RecentVideos } from './RecentVideos'

interface ChannelCardProps {
  channel: DiscoveryPreviewChannel
  /** 있으면 관리자 판정 입력 폼을 보여준다(1차 reject 채널 제외) */
  reviewAction?: ReviewAction
  /** 있으면 판정 이력 접힘 영역을 보여준다(이력 0건이면 숨김) */
  historyAction?: HistoryAction
}

const COUNT_LOCALE = 'ko-KR'

/**
 * 채널 1개의 판정 카드 + 최근 영상 줄.
 * 채널 description은 제3자 연락처가 섞일 수 있어 표시하지 않는다(영상 설명은 RecentVideos에서 접어서 표시).
 */
export function ChannelCard({ channel, reviewAction, historyAction }: ChannelCardProps) {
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
              구독자 {formatCount(channel.subscriberCount, '비공개')} · 영상{' '}
              {formatCount(channel.videoCount, '정보 없음')}
              {channel.customUrl ? ` · ${channel.customUrl}` : ''}
            </p>
            <p className="text-xs text-zinc-500">
              판정 {formatDateTime(channel.evaluatedAt)} ({channel.ruleVersion}) · 최근 수집{' '}
              {formatDateTime(channel.lastFetchedAt)}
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
        {historyAction && (
          // 건수가 바뀌면(새 판정 저장) 펼침 상태·이전 조회 결과를 버리고 다시 조회한다
          <HumanReviewHistory
            key={channel.humanReviewCount}
            channelId={channel.channelId}
            count={channel.humanReviewCount}
            action={historyAction}
          />
        )}
        {/* 1차 거절(reject) 채널은 2차 판정 대상이 아니라 보기만 한다(이력·원본 링크는 유지) */}
        {reviewAction && channel.decision !== 'reject' && (
          <ChannelReviewForm channelId={channel.channelId} action={reviewAction} />
        )}
      </div>
      <Link
        href={toRawLogChannelHref(channel.channelId)}
        prefetch={false}
        className="self-start text-sm underline"
      >
        원본 응답 보기
      </Link>
      {channel.recentVideos.length > 0 && <RecentVideos videos={channel.recentVideos} />}
    </li>
  )
}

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
        ({review.reviewedBy}, {formatDateTime(review.reviewedAt)})
      </span>
    </p>
  )
}

/** 비공개·미수집(null)이면 대체 문구를 보여준다 */
function formatCount(value: number | null, emptyLabel: string): string {
  return value === null ? emptyLabel : value.toLocaleString(COUNT_LOCALE)
}
