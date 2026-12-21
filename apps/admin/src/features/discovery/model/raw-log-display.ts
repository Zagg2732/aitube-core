import type { RawLogDetail } from '@aitube/contracts'

export function toRawLogChannelHref(channelId: string): string {
  return `/admin/discovery/raw/${encodeURIComponent(channelId)}`
}

export function toRawLogDetailHref(id: string): string {
  return `?${new URLSearchParams({ id })}`
}

export function formatRawLogDetail(detail: RawLogDetail): string {
  return JSON.stringify(detail, null, 2)
}
