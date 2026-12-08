import type { RawLogDetail } from '@aitube/contracts'

export const rawLogChannelHref = (channelId: string) =>
  `/admin/discovery/raw/${encodeURIComponent(channelId)}`

export const rawLogDetailHref = (id: string) => `?${new URLSearchParams({ id })}`

export const formatRawLogDetail = (detail: RawLogDetail) => JSON.stringify(detail, null, 2)
