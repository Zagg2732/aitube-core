'use client'

import { formatTimestamp } from '@/lib/format-timestamp'
import { useWatch } from '../hooks/useWatch'

/** 플레이어에서 읽은 영상 길이. 읽기 전에는 "확인 중" */
export function VideoDurationText() {
  const { durationSec } = useWatch()
  return <span>{durationSec === null ? '확인 중' : formatTimestamp(durationSec)}</span>
}
