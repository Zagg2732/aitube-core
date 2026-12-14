/** api SubmitJobBody가 검증하는 영상 ID 형식(@aitube/job-contracts VIDEO_ID_PATTERN)과 같다 */
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/
/** 주소에 scheme이 없을 때(youtube.com/… 붙여넣기) 붙인다 */
const DEFAULT_URL_SCHEME = 'https://'
const YOUTUBE_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com']
const SHORT_LINK_HOST = 'youtu.be'
const WATCH_PATH = '/watch'
const WATCH_VIDEO_PARAM = 'v'
const SHORTS_PATH_PREFIX = '/shorts/'

/** 값이 영상 ID(11자) 형식인지. 경로 세그먼트(상세 화면의 [videoId])를 API 경로에 넣기 전에 확인한다 */
export function isVideoId(value: string): boolean {
  return VIDEO_ID_PATTERN.test(value)
}

/**
 * 입력(영상 링크 또는 ID)에서 영상 ID를 뽑는다. 못 뽑으면 null.
 * 받는 형태: 11자 ID, youtube.com/watch?v=ID, youtube.com/shorts/ID, youtu.be/ID (scheme 생략 가능)
 */
export function parseVideoId(input: string): string | null {
  const trimmed = input.trim()
  if (isVideoId(trimmed)) return trimmed

  const url = parseUrl(trimmed)
  if (!url) return null
  const candidate = findVideoIdCandidate(url)
  return candidate !== null && isVideoId(candidate) ? candidate : null
}

function parseUrl(input: string): URL | null {
  const hasScheme = input.startsWith('http://') || input.startsWith('https://')
  try {
    return new URL(hasScheme ? input : `${DEFAULT_URL_SCHEME}${input}`)
  } catch {
    return null
  }
}

function findVideoIdCandidate(url: URL): string | null {
  if (url.hostname === SHORT_LINK_HOST) return findFirstPathSegment(url.pathname)
  if (!YOUTUBE_HOSTS.includes(url.hostname)) return null
  if (url.pathname === WATCH_PATH) return url.searchParams.get(WATCH_VIDEO_PARAM)
  if (url.pathname.startsWith(SHORTS_PATH_PREFIX)) {
    return findFirstPathSegment(url.pathname.slice(SHORTS_PATH_PREFIX.length - 1))
  }
  return null
}

/** '/ID' 또는 '/ID/…'의 첫 경로 조각 */
function findFirstPathSegment(pathname: string): string | null {
  return pathname.split('/')[1] || null
}
