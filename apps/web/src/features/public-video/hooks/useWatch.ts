// 상세 재생 상태(플레이어 시각·영상 길이·지금 구간)를 WatchProvider 아래 클라이언트 잎들이 함께 읽는다.
import { createContext, type RefObject, useContext } from 'react'
import type { DetailTimeline, KeyScene } from '../model/video-detail'

/** 지금 구간이 바뀐 이유. 목록 따라 스크롤 여부를 가른다(play: 따라가기 켜짐일 때만, seek·shared: 항상, quiet: 안 함) */
export type ActiveReason = 'play' | 'seek' | 'shared' | 'quiet'

export interface ActiveSection {
  /** 구간 순번. 첫 구간 앞(도입)이면 null */
  index: number | null
  reason: ActiveReason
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
  seekTo: (sec: number, shouldPlay: boolean) => void
  showPeek: (index: number) => void
  endPeek: () => void
}

export const WatchContext = createContext<WatchState | null>(null)

export function useWatch(): WatchState {
  const state = useContext(WatchContext)
  if (state === null) throw new Error('useWatch는 WatchProvider 안에서만 쓴다')
  return state
}
