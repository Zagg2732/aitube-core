export type ChannelReference = { id: string } | { forHandle: string }

export const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/
export const CHANNEL_REFERENCE_MESSAGE = '핸들(@…)이나 채널 ID(UC…)로 입력해 주세요'

const HANDLE_PATTERN = /^@[\p{L}\p{M}\p{N}_.·-]+$/u
const HTTPS_PREFIX = 'https://'
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com'])
const QUERY_OR_FRAGMENT = /[?#]/

export function parseChannelReference(input: string): ChannelReference | null {
  const value = input.trim()
  if (!value.startsWith(HTTPS_PREFIX)) {
    if (CHANNEL_ID_PATTERN.test(value)) return { id: value }
    return HANDLE_PATTERN.test(value) ? { forHandle: value } : null
  }

  // 원래 경로를 읽어 URL 정규화가 /c/나 /user/를 건너뛰지 않게 한다.
  const [location] = value.slice(HTTPS_PREFIX.length).split(QUERY_OR_FRAGMENT, 1)
  const [host, firstSegment, secondSegment] = location.split('/')
  if (!YOUTUBE_HOSTS.has(host.toLowerCase())) return null
  if (firstSegment === 'channel' && secondSegment !== undefined) {
    return CHANNEL_ID_PATTERN.test(secondSegment) ? { id: secondSegment } : null
  }
  if (!firstSegment?.startsWith('@')) return null
  try {
    const handle = decodeURIComponent(firstSegment)
    return HANDLE_PATTERN.test(handle) ? { forHandle: handle } : null
  } catch {
    return null
  }
}
