export interface PublicFeedCursor {
  uploadDate: string | null
  viewCount: bigint | null
  videoId: string
}

interface AdminCategoryCursor {
  summarizedAt: Date
  videoId: string
}

const UPLOAD_DATE_PATTERN = /^(?!0000)\d{4}-\d{2}-\d{2}$/
const VIEW_COUNT_PATTERN = /^(0|[1-9][0-9]{0,18})$/
const MAX_VIEW_COUNT = 9_223_372_036_854_775_807n
const PUBLIC_FEED_CURSOR_LENGTH = 3

export function encodePublicFeedCursor({
  uploadDate,
  viewCount,
  videoId,
}: PublicFeedCursor): string {
  return encodeCursor([uploadDate, viewCount?.toString() ?? null, videoId])
}

export function parsePublicFeedCursor(
  text: string,
  videoIdPattern: RegExp,
): PublicFeedCursor | null {
  const decoded = decodeCursor(text)
  if (!Array.isArray(decoded) || decoded.length !== PUBLIC_FEED_CURSOR_LENGTH) return null
  const [uploadDate, viewCountText, videoId]: unknown[] = decoded
  if (typeof videoId !== 'string' || !videoIdPattern.test(videoId)) return null
  if (uploadDate !== null && !isUploadDate(uploadDate)) return null
  if (
    viewCountText !== null &&
    (typeof viewCountText !== 'string' || !VIEW_COUNT_PATTERN.test(viewCountText))
  )
    return null

  const viewCount = viewCountText === null ? null : BigInt(viewCountText)
  if (viewCount !== null && viewCount > MAX_VIEW_COUNT) return null
  return { uploadDate, viewCount, videoId }
}

export function encodeAdminCategoryCursor({ summarizedAt, videoId }: AdminCategoryCursor): string {
  return encodeCursor([summarizedAt.toISOString(), videoId])
}

export function parseAdminCategoryCursor(
  text: string,
  videoIdPattern: RegExp,
): AdminCategoryCursor | null {
  const decoded = decodeCursor(text)
  if (!Array.isArray(decoded) || decoded.length !== 2) return null
  const [iso, videoId]: unknown[] = decoded
  if (typeof iso !== 'string' || typeof videoId !== 'string') return null
  if (!videoIdPattern.test(videoId)) return null
  const summarizedAt = new Date(iso)
  if (Number.isNaN(summarizedAt.getTime()) || summarizedAt.toISOString() !== iso) return null
  return { summarizedAt, videoId }
}

function isUploadDate(value: unknown): value is string {
  if (typeof value !== 'string' || !UPLOAD_DATE_PATTERN.test(value)) return false
  const date = new Date(value)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(`${value}T`)
}

function encodeCursor(parts: readonly (string | null)[]): string {
  return Buffer.from(JSON.stringify(parts), 'utf8').toString('base64url')
}

function decodeCursor(text: string): unknown {
  const bytes = Buffer.from(text, 'base64url')
  // Buffer는 base64url 밖의 문자를 조용히 버린다.
  if (bytes.toString('base64url') !== text) return null
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch {
    return null
  }
}
