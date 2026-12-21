import type { ApprovedChannel } from '@aitube/contracts'
import { formatDateTime } from '@/lib/format-date-time'
import { APPROVAL_REVOKE_NOTICE, APPROVAL_REVOKE_OPTIONS } from '../model/approval-revoke'
import { formatCollectionStatus, PROGRESS_ITEMS } from '../model/channel-collection'
import { compareChannelProfiles } from '../model/channel-profile'
import { ChannelReviewForm, type ReviewAction } from './ChannelReviewForm'
import { ChannelThumbnail } from './ChannelThumbnail'

interface ApprovedChannelCardProps {
  channel: ApprovedChannel
  reviewAction: ReviewAction
}

/**
 * 승인 채널 1개: 현재 채널 정보·승인일·승인자, 승인 당시 사본과 현재 값 비교(달라진 값 강조),
 * 수집 상태·잡 진행 집계, 접힌 승인 취소 폼(거절·보류·심사 초기화, 확인 1회)
 */
export function ApprovedChannelCard({ channel, reviewAction }: ApprovedChannelCardProps) {
  const { current } = channel
  const rows = compareChannelProfiles(channel.snapshot, current)
  return (
    <li className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex gap-4">
        <ChannelThumbnail url={current.thumbnailUrl} />
        <div className="min-w-0">
          <h3 className="truncate font-medium">{current.title}</h3>
          {current.customUrl && <p className="text-sm text-zinc-500">{current.customUrl}</p>}
          <p className="text-xs text-zinc-500">
            승인 {formatDateTime(channel.approvedAt)} · {channel.approvedBy}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-1">
        {channel.snapshot === null && <p className="text-sm text-zinc-500">승인 당시 기록 없음</p>}
        <table className="w-full text-left text-sm">
          <caption className="sr-only">승인 당시와 현재 채널 정보</caption>
          <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
            <tr>
              <th scope="col" className="py-1 pr-3 font-medium">
                항목
              </th>
              <th scope="col" className="py-1 pr-3 font-medium">
                승인 당시
              </th>
              <th scope="col" className="py-1 font-medium">
                현재
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-b border-zinc-100 dark:border-zinc-900">
                <th scope="row" className="py-1 pr-3 font-normal text-zinc-500">
                  {row.label}
                </th>
                <td className="py-1 pr-3">{row.snapshot ?? '기록 없음'}</td>
                <td className="py-1">
                  {row.isChanged ? (
                    <mark className="rounded bg-amber-100 px-1 font-medium text-amber-900 dark:bg-amber-900 dark:text-amber-100">
                      {row.current} (변경)
                    </mark>
                  ) : (
                    row.current
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm">수집: {formatCollectionStatus(channel.collection)}</p>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {PROGRESS_ITEMS.map((item) => (
          <div key={item.key} className="flex gap-1">
            <dt className="text-zinc-500">{item.label}</dt>
            <dd>{channel.progress[item.key]}</dd>
          </div>
        ))}
      </dl>
      <details className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
        <summary className="cursor-pointer text-sm">승인 취소</summary>
        <div className="pt-2">
          <ChannelReviewForm
            channelId={channel.channelId}
            action={reviewAction}
            options={APPROVAL_REVOKE_OPTIONS}
            confirmNotice={APPROVAL_REVOKE_NOTICE}
          />
        </div>
      </details>
    </li>
  )
}
