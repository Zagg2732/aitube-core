// 상세 재생 상태(플레이어 시각·영상 길이·지금 구간·핵심 장면 이어보기·시점 링크 안내)를 WatchProvider 아래 클라이언트 잎들이 함께 읽는다.
import { createContext, type RefObject, useContext } from 'react'
import type { DetailTimeline, KeyScene } from '../model/video-detail'

/** 지금 구간이 바뀐 이유. 목록 따라 스크롤 여부를 가른다(play: 따라가기 켜짐일 때만, seek·shared: 항상, quiet: 안 함) */
export type ActiveReason = 'play' | 'seek' | 'shared' | 'quiet'

export interface ActiveSection {
  /** 구간 순번. 첫 구간 앞(도입)이면 null */
  index: number | null
  reason: ActiveReason
}

/** 핵심 장면 이어보기. playing의 index는 keyScenes 순번, finished는 마지막 장면까지 다 본 뒤 */
export type QueueState =
  | { status: 'idle' }
  | { status: 'playing'; index: number }
  | { status: 'finished' }

/** "이 시점 링크" 결과 안내. 복사하지 못하면 fallbackUrl을 읽기 전용 입력칸에 보여 직접 복사하게 한다 */
export interface ShareNotice {
  message: string
  fallbackUrl: string | null
}

export interface WatchState {
  videoId: string
  /** 플레이어 iframe의 접근 이름 */
  playerTitle: string
  /** ?t= 시작 시각(0 이상 정수). 없으면 undefined */
  startSec: number | undefined
  /** ?t=가 가리키는 구간 순번(공유된 시점 표시). 없으면 null */
  sharedIndex: number | null
  timeline: DetailTimeline
  keyScenes: KeyScene[]
  currentSec: number
  /** 플레이어에서 읽은 영상 길이. 읽기 전이면 null */
  durationSec: number | null
  isPlaying: boolean
  active: ActiveSection
  /** 칸에 마우스·포커스를 올려 미리 읽는 구간 순번 */
  peekIndex: number | null
  /** 플레이어를 붙이지 못한 이유. 붙였거나 붙이는 중이면 null */
  failureMessage: string | null
  playerHostRef: RefObject<HTMLDivElement | null>
  /** "재생 따라가기" 체크박스(기본 켬). 끄면 재생 중 목록을 따라 스크롤하지 않는다 */
  isFollowing: boolean
  setIsFollowing: (isFollowing: boolean) => void
  queue: QueueState
  /** 이어보기 중인 장면. 아니면 null */
  queueScene: KeyScene | null
  shareNotice: ShareNotice | null
  setShareNotice: (notice: ShareNotice) => void
  /** 지금 재생 시각. 준비된 플레이어가 있으면 바로 읽고, 없으면 currentSec */
  readPlayerSec: () => number
  /** 그 시각으로 옮긴다(사용자 이동이라 이어보기는 멈춘다) */
  seekTo: (sec: number, shouldPlay: boolean) => void
  startQueue: () => void
  stopQueue: () => void
  showPeek: (index: number) => void
  endPeek: () => void
}

export const WatchContext = createContext<WatchState | null>(null)

export function useWatch(): WatchState {
  const state = useContext(WatchContext)
  if (state === null) throw new Error('useWatch는 WatchProvider 안에서만 쓴다')
  return state
}
