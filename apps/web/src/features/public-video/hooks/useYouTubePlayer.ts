// YouTube IFrame Player API로 플레이어를 만든다. 패키지 없이 공식 스크립트를 한 번만 불러 여러 상세 화면이 함께 쓴다.
// 플레이어는 React가 자식을 그리지 않는 빈 상자(hostRef) 안에 직접 만든 div를 iframe으로 바꿔 넣는다.
import { type RefObject, useEffect, useRef, useState } from 'react'

/** 이 화면이 쓰는 YouTube 플레이어 메서드만 */
export interface YouTubePlayer {
  seekTo(seconds: number, allowSeekAhead: boolean): void
  playVideo(): void
  pauseVideo(): void
  getCurrentTime(): number
  getDuration(): number
  getIframe(): HTMLIFrameElement
  destroy(): void
}

export interface YouTubePlayerHandle {
  hostRef: RefObject<HTMLDivElement | null>
  /** 준비된(onReady) 플레이어. 준비 전·실패면 null */
  player: YouTubePlayer | null
  isPlaying: boolean
  failureMessage: string | null
}

interface YouTubePlayerEvent {
  data: number
}

interface YouTubePlayerOptions {
  host: string
  videoId: string
  width: string
  height: string
  playerVars: Record<string, string | number>
  events: {
    onReady: () => void
    onStateChange: (event: YouTubePlayerEvent) => void
    onError: (event: YouTubePlayerEvent) => void
  }
}

interface YouTubeApi {
  Player: new (element: HTMLElement, options: YouTubePlayerOptions) => YouTubePlayer
}

/** 한 번의 플레이어 붙이기(effect 한 번)의 수명 */
interface PlayerSession {
  player: YouTubePlayer | null
  timeoutId: number
  isDisposed: boolean
  hasFailed: boolean
}

interface PlayerVideo {
  videoId: string
  startSec: number | undefined
}

interface PlayerListeners {
  onReady: (player: YouTubePlayer) => void
  onPlayingChange: (isPlaying: boolean) => void
  onFailure: (message: string) => void
}

type ResolveApi = (api: YouTubeApi) => void
type RejectApi = (reason: Error) => void

declare global {
  interface Window {
    YT?: YouTubeApi
    onYouTubeIframeAPIReady?: () => void
  }
}

const PLAYER_REFERRER_POLICY = 'strict-origin-when-cross-origin'
const API_SCRIPT_SRC = 'https://www.youtube.com/iframe_api'
const PLAYER_HOST = 'https://www.youtube-nocookie.com'
const API_TIMEOUT_MS = 12_000
const PLAYING_STATE = 1
/** 소유자가 다른 사이트 재생을 막은 영상(150은 101과 같은 뜻) */
const EMBED_NOT_ALLOWED_ERROR = 101
const EMBED_NOT_ALLOWED_ALIAS_ERROR = 150
const EMBED_BLOCKED_ERRORS = [EMBED_NOT_ALLOWED_ERROR, EMBED_NOT_ALLOWED_ALIAS_ERROR]
const LOAD_FAILED_MESSAGE = 'YouTube 플레이어를 불러오지 못했습니다(네트워크 확인).'
const NO_RESPONSE_MESSAGE = 'YouTube 플레이어 응답이 없습니다.'
const EMBED_BLOCKED_MESSAGE = '이 영상은 다른 사이트에서 재생할 수 없게 설정되어 있습니다.'

let youTubeApiPromise: Promise<YouTubeApi> | null = null

/** 자동재생 없이 startSec부터 여는 플레이어. API 로드 실패·12초 무응답·플레이어 오류는 failureMessage로 알린다 */
export function useYouTubePlayer(
  videoId: string,
  startSec: number | undefined,
  playerTitle: string,
): YouTubePlayerHandle {
  const hostRef = useRef<HTMLDivElement>(null)
  const [player, setPlayer] = useState<YouTubePlayer | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [failureMessage, setFailureMessage] = useState<string | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (host === null) return
    const session: PlayerSession = {
      player: null,
      timeoutId: 0,
      isDisposed: false,
      hasFailed: false,
    }
    // 실패 원인(스크립트 오류·무응답·플레이어 오류)은 처음 것 하나만 보인다. 실패하면 플레이어를 치우고 시각도 더 읽지 않는다
    function failOnce(message: string) {
      if (session.isDisposed || session.hasFailed) return
      session.hasFailed = true
      window.clearTimeout(session.timeoutId)
      session.player?.destroy()
      session.player = null
      setPlayer(null)
      setFailureMessage(message)
    }
    const listeners: PlayerListeners = {
      onReady: (ready) => {
        window.clearTimeout(session.timeoutId)
        if (session.isDisposed || session.hasFailed) return
        labelIframe(ready.getIframe(), playerTitle)
        setPlayer(ready)
      },
      onPlayingChange: setIsPlaying,
      onFailure: failOnce,
    }
    // 무응답은 플레이어 생성이 아니라 준비(onReady) 도착 기준이다
    session.timeoutId = window.setTimeout(() => failOnce(NO_RESPONSE_MESSAGE), API_TIMEOUT_MS)
    loadYouTubeApi().then(
      (api) => {
        if (session.isDisposed || session.hasFailed || !host.isConnected) return
        session.player = createPlayer(api, host, { videoId, startSec }, listeners)
      },
      () => failOnce(LOAD_FAILED_MESSAGE),
    )
    return () => {
      session.isDisposed = true
      window.clearTimeout(session.timeoutId)
      session.player?.destroy()
      setPlayer(null)
      setIsPlaying(false)
    }
  }, [videoId, startSec, playerTitle])

  return { hostRef, player, isPlaying, failureMessage }
}

function loadYouTubeApi(): Promise<YouTubeApi> {
  youTubeApiPromise ??= new Promise(injectApiScript)
  return youTubeApiPromise
}

function injectApiScript(resolve: ResolveApi, reject: RejectApi): void {
  if (window.YT?.Player !== undefined) {
    resolve(window.YT)
    return
  }
  const previousReady = window.onYouTubeIframeAPIReady
  window.onYouTubeIframeAPIReady = () => {
    previousReady?.()
    if (window.YT !== undefined) resolve(window.YT)
  }
  const script = document.createElement('script')
  script.src = API_SCRIPT_SRC
  script.async = true
  script.onerror = () => {
    // 다음 상세 화면에서 다시 시도할 수 있게 실패한 로드를 잊는다
    youTubeApiPromise = null
    script.remove()
    reject(new Error(LOAD_FAILED_MESSAGE))
  }
  document.head.appendChild(script)
}

function createPlayer(
  api: YouTubeApi,
  host: HTMLDivElement,
  video: PlayerVideo,
  listeners: PlayerListeners,
): YouTubePlayer {
  const target = host.appendChild(document.createElement('div'))
  const player: YouTubePlayer = new api.Player(target, {
    host: PLAYER_HOST,
    videoId: video.videoId,
    width: '100%',
    height: '100%',
    playerVars: {
      autoplay: 0,
      start: video.startSec ?? 0,
      playsinline: 1,
      rel: 0,
      origin: window.location.origin,
    },
    events: {
      onReady: () => listeners.onReady(player),
      onStateChange: (event) => listeners.onPlayingChange(event.data === PLAYING_STATE),
      onError: (event) => listeners.onFailure(toPlayerErrorMessage(event.data)),
    },
  })
  return player
}

/** API가 만든 iframe에도 noscript 임베드와 같은 접근 이름과 referrer 정책을 단다(W15) */
function labelIframe(iframe: HTMLIFrameElement, playerTitle: string) {
  iframe.title = playerTitle
  iframe.referrerPolicy = PLAYER_REFERRER_POLICY
}

function toPlayerErrorMessage(code: number): string {
  if (EMBED_BLOCKED_ERRORS.includes(code)) return EMBED_BLOCKED_MESSAGE
  return `플레이어 오류(${code})가 났습니다.`
}
