'use client'

import type { PublicSummaryDetail, PublicSummaryScene } from '@aitube/contracts'
import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  type ActiveReason,
  type ActiveSection,
  type QueueState,
  type ShareNotice,
  WatchContext,
  type WatchState,
} from '../hooks/useWatch'
import { useYouTubePlayer, type YouTubePlayer } from '../hooks/useYouTubePlayer'
import {
  findSectionIndexAt,
  toDetailTimeline,
  toKeyScenes,
  toPlayerTitle,
  toQueueStep,
} from '../model/video-detail'

interface WatchProviderProps {
  videoId: string
  title: string
  startSec: number | undefined
  details: PublicSummaryDetail[]
  scenes: PublicSummaryScene[]
  children: ReactNode
}

interface PendingSeek {
  sec: number
  shouldPlay: boolean
  /** 이어보기가 넣은 이동이면 true. 준비 전에 이어보기를 멈추면 이 이동은 버린다 */
  isQueueMove: boolean
}

type SetActive = Dispatch<SetStateAction<ActiveSection>>

/** 플레이어 시각을 읽는 간격 */
const TICK_MS = 250
/** 끝으로 옮길 때 영상이 끝나 버리지 않게 남기는 시간 */
const SEEK_END_MARGIN_SEC = 0.5
const IDLE_QUEUE: QueueState = { status: 'idle' }
const FINISHED_QUEUE: QueueState = { status: 'finished' }

/**
 * 상세 재생 상태의 주인: 플레이어를 붙이고, 시각·영상 길이를 읽고, 지금 구간과 이동(seek)·핵심 장면 이어보기를
 * 아래 잎들에 준다. 플레이어 준비 전에 누른 이동은 준비 뒤 적용한다
 */
export function WatchProvider({
  videoId,
  title,
  startSec,
  details,
  scenes,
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
  const keyScenes = useMemo(
    () => toKeyScenes(scenes, timeline, durationSec),
    [scenes, timeline, durationSec],
  )
  const sharedIndex = hasSharedStart ? findSectionIndexAt(timeline, startSec) : null
  const [active, setActive] = useState<ActiveSection>(() => ({
    index: findSectionIndexAt(timeline, startSec ?? 0),
    reason: hasSharedStart ? 'shared' : 'quiet',
  }))
  // 공유 시점으로 열면 재생 전 플레이어는 0초를 돌려주므로, 사용자가 움직이기 전까지 시작 시각을 지킨다
  const hasStartedRef = useRef(false)
  const pendingSeekRef = useRef<PendingSeek | null>(null)
  const [queue, setQueue] = useState<QueueState>(IDLE_QUEUE)
  // 이어보기가 마지막으로 옮긴(또는 준비 뒤 적용한) 때. 직후 플레이어가 옛 시각을 돌려줘도 이탈로 보지 않는다
  const ownSeekAtRef = useRef(0)
  const [shareNotice, setShareNotice] = useState<ShareNotice | null>(null)

  useEffect(() => {
    if (isPlaying) hasStartedRef.current = true
  }, [isPlaying])

  useEffect(() => {
    if (player === null) return
    const pending = pendingSeekRef.current
    pendingSeekRef.current = null
    if (pending !== null) {
      ownSeekAtRef.current = Date.now()
      applySeek(player, pending)
    }
    function readPlayer() {
      if (player === null) return
      const readDuration = player.getDuration()
      if (readDuration > 0) setDurationSec((known) => known ?? readDuration)
      const readTime = player.getCurrentTime()
      if (Number.isFinite(readTime) && (hasStartedRef.current || !hasSharedStart)) {
        setCurrentSec(readTime)
        // 시각이 그대로여도 읽을 때마다 판정한다(유예가 끝난 뒤 멈춰 있는 이탈도 잡는다)
        checkQueue(readTime)
      }
    }
    readPlayer()
    const intervalId = window.setInterval(readPlayer, TICK_MS)
    return () => window.clearInterval(intervalId)
  }, [player, hasSharedStart])

  useEffect(() => {
    markActive(setActive, findSectionIndexAt(timeline, currentSec), isPlaying ? 'play' : 'quiet')
  }, [timeline, currentSec, isPlaying])

  const moveTo = useCallback(
    (seek: PendingSeek) => {
      const upperSec =
        durationSec === null ? seek.sec : Math.min(seek.sec, durationSec - SEEK_END_MARGIN_SEC)
      const target = { ...seek, sec: Math.max(0, upperSec) }
      hasStartedRef.current = true
      ownSeekAtRef.current = Date.now()
      setCurrentSec(target.sec)
      markActive(setActive, findSectionIndexAt(timeline, target.sec), 'seek')
      if (player === null) pendingSeekRef.current = target
      else applySeek(player, target)
    },
    [durationSec, player, timeline],
  )
  const seekTo = useCallback(
    (sec: number, shouldPlay: boolean) => {
      setQueue(stopPlayingQueue)
      moveTo({ sec, shouldPlay, isQueueMove: false })
    },
    [moveTo],
  )
  const startQueue = useCallback(() => {
    const first = keyScenes[0]
    if (first === undefined) return
    setQueue({ status: 'playing', index: 0 })
    moveTo({ sec: first.startSec, shouldPlay: true, isQueueMove: true })
  }, [keyScenes, moveTo])
  const stopQueue = useCallback(() => {
    setQueue(IDLE_QUEUE)
    // 준비 전에 멈추면 이어보기가 예약한 첫 장면 재생을 취소한다(사용자가 직접 누른 예약은 둔다)
    if (pendingSeekRef.current?.isQueueMove) pendingSeekRef.current = null
  }, [])
  const readPlayerSec = useCallback(() => {
    const readTime = player?.getCurrentTime()
    return readTime !== undefined && Number.isFinite(readTime) ? readTime : currentSec
  }, [player, currentSec])
  const endPeek = useCallback(() => setPeekIndex(null), [])

  // 이어보기 판정(플레이어 시각을 읽을 때마다): 다음 장면으로 옮기거나, 다 봤으면 멈추거나, 벗어났으면 그만둔다.
  // 다음 장면으로 옮기면 유예가 다시 시작돼 다음 읽기는 stay라 두 번 넘어가지 않는다
  const checkQueue = useEffectEvent((atSec: number) => {
    if (queue.status !== 'playing') return
    const step = toQueueStep(keyScenes, queue.index, atSec, Date.now() - ownSeekAtRef.current)
    if (step.kind === 'stay') return
    if (step.kind === 'stop') {
      setQueue(IDLE_QUEUE)
      return
    }
    if (step.kind === 'finish') {
      setQueue(FINISHED_QUEUE)
      player?.pauseVideo()
      return
    }
    setQueue({ status: 'playing', index: step.index })
    moveTo({ sec: keyScenes[step.index].startSec, shouldPlay: true, isQueueMove: true })
  })

  // 플레이어를 붙이지 못하면 시각을 더 읽지 못하므로 이어보기를 그만둔다
  useEffect(() => {
    if (failureMessage !== null) setQueue(stopPlayingQueue)
  }, [failureMessage])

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
    queue,
    queueScene: queue.status === 'playing' ? (keyScenes[queue.index] ?? null) : null,
    shareNotice,
    setShareNotice,
    readPlayerSec,
    seekTo,
    startQueue,
    stopQueue,
    showPeek: setPeekIndex,
    endPeek,
  }
  return <WatchContext value={state}>{children}</WatchContext>
}

function applySeek(player: YouTubePlayer, seek: PendingSeek) {
  player.seekTo(seek.sec, true)
  if (seek.shouldPlay) player.playVideo()
}

/** 사용자가 직접 옮기면 진행 중인 이어보기만 멈춘다(다 봤다는 안내는 둔다) */
function stopPlayingQueue(previous: QueueState): QueueState {
  return previous.status === 'playing' ? IDLE_QUEUE : previous
}

/** 구간이 바뀔 때만 이유와 함께 바꾼다(같은 구간이면 이전 이유를 둔다) */
function markActive(setActive: SetActive, index: number | null, reason: ActiveReason) {
  setActive((previous) => (previous.index === index ? previous : { index, reason }))
}
