'use client'

import type { PublicSummaryDetail } from '@aitube/contracts'
import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  type ActiveReason,
  type ActiveSection,
  WatchContext,
  type WatchState,
} from '../hooks/useWatch'
import { useYouTubePlayer, type YouTubePlayer } from '../hooks/useYouTubePlayer'
import {
  findSectionIndexAt,
  toDetailTimeline,
  toKeyScenes,
  toPlayerTitle,
} from '../model/video-detail'

interface WatchProviderProps {
  videoId: string
  title: string
  startSec: number | undefined
  details: PublicSummaryDetail[]
  sceneStartSecs: number[]
  children: ReactNode
}

interface PendingSeek {
  sec: number
  shouldPlay: boolean
}

type SetActive = Dispatch<SetStateAction<ActiveSection>>

/** 플레이어 시각을 읽는 간격 */
const TICK_MS = 250
/** 끝으로 옮길 때 영상이 끝나 버리지 않게 남기는 시간 */
const SEEK_END_MARGIN_SEC = 0.5

/**
 * 상세 재생 상태의 주인: 플레이어를 붙이고, 시각·영상 길이를 읽고, 지금 구간과 이동(seek)을 아래 잎들에 준다.
 * 플레이어 준비 전에 누른 이동은 준비 뒤 적용한다
 */
export function WatchProvider({
  videoId,
  title,
  startSec,
  details,
  sceneStartSecs,
  children,
}: WatchProviderProps) {
  const playerTitle = toPlayerTitle(title)
  const { hostRef, player, isPlaying, failureMessage } = useYouTubePlayer(
    videoId,
    startSec,
    playerTitle,
  )
  const hasSharedStart = startSec !== undefined && startSec > 0
  const [durationSec, setDurationSec] = useState<number | null>(null)
  const [currentSec, setCurrentSec] = useState(startSec ?? 0)
  const [peekIndex, setPeekIndex] = useState<number | null>(null)
  const [isFollowing, setIsFollowing] = useState(true)
  const timeline = useMemo(() => toDetailTimeline(details, durationSec), [details, durationSec])
  const keyScenes = useMemo(() => toKeyScenes(sceneStartSecs, timeline), [sceneStartSecs, timeline])
  const sharedIndex = hasSharedStart ? findSectionIndexAt(timeline, startSec) : null
  const [active, setActive] = useState<ActiveSection>(() => ({
    index: findSectionIndexAt(timeline, startSec ?? 0),
    reason: hasSharedStart ? 'shared' : 'quiet',
  }))
  // 공유 시점으로 열면 재생 전 플레이어는 0초를 돌려주므로, 사용자가 움직이기 전까지 시작 시각을 지킨다
  const hasStartedRef = useRef(false)
  const pendingSeekRef = useRef<PendingSeek | null>(null)

  useEffect(() => {
    if (isPlaying) hasStartedRef.current = true
  }, [isPlaying])

  useEffect(() => {
    if (player === null) return
    const pending = pendingSeekRef.current
    pendingSeekRef.current = null
    if (pending !== null) applySeek(player, pending)
    function readPlayer() {
      if (player === null) return
      const readDuration = player.getDuration()
      if (readDuration > 0) setDurationSec((known) => known ?? readDuration)
      const readTime = player.getCurrentTime()
      if (Number.isFinite(readTime) && (hasStartedRef.current || !hasSharedStart)) {
        setCurrentSec(readTime)
      }
    }
    readPlayer()
    const intervalId = window.setInterval(readPlayer, TICK_MS)
    return () => window.clearInterval(intervalId)
  }, [player, hasSharedStart])

  useEffect(() => {
    markActive(setActive, findSectionIndexAt(timeline, currentSec), isPlaying ? 'play' : 'quiet')
  }, [timeline, currentSec, isPlaying])

  const seekTo = useCallback(
    (sec: number, shouldPlay: boolean) => {
      const upperSec = durationSec === null ? sec : Math.min(sec, durationSec - SEEK_END_MARGIN_SEC)
      const target = Math.max(0, upperSec)
      hasStartedRef.current = true
      setCurrentSec(target)
      markActive(setActive, findSectionIndexAt(timeline, target), 'seek')
      if (player === null) pendingSeekRef.current = { sec: target, shouldPlay }
      else applySeek(player, { sec: target, shouldPlay })
    },
    [durationSec, player, timeline],
  )
  const endPeek = useCallback(() => setPeekIndex(null), [])

  const state: WatchState = {
    videoId,
    playerTitle,
    startSec,
    sharedIndex,
    timeline,
    keyScenes,
    currentSec,
    durationSec,
    isPlaying,
    active,
    peekIndex,
    failureMessage,
    playerHostRef: hostRef,
    isFollowing,
    setIsFollowing,
    seekTo,
    showPeek: setPeekIndex,
    endPeek,
  }
  return <WatchContext value={state}>{children}</WatchContext>
}

function applySeek(player: YouTubePlayer, seek: PendingSeek) {
  player.seekTo(seek.sec, true)
  if (seek.shouldPlay) player.playVideo()
}

/** 구간이 바뀔 때만 이유와 함께 바꾼다(같은 구간이면 이전 이유를 둔다) */
function markActive(setActive: SetActive, index: number | null, reason: ActiveReason) {
  setActive((previous) => (previous.index === index ? previous : { index, reason }))
}
