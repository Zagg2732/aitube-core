'use client'

import type { ComponentProps, MouseEvent } from 'react'
import { useWatch } from '../hooks/useWatch'
import { toVideoTimeHref } from '../model/video-detail'

type SeekLinkProps = Omit<ComponentProps<'a'>, 'href' | 'onClick'> & {
  startSec: number
}

/**
 * 그 시각부터 재생하는 링크. JS가 있으면 페이지를 옮기지 않고 플레이어를 옮겨 재생하고,
 * JS가 없거나 새 탭으로 열면(보조 키·가운데 단추) ?t= 주소로 연다
 */
export function SeekLink({ startSec, children, ...anchorProps }: SeekLinkProps) {
  const { videoId, seekTo } = useWatch()
  function seekInPlace(event: MouseEvent<HTMLAnchorElement>) {
    if (isNewTabClick(event)) return
    event.preventDefault()
    seekTo(startSec, true)
  }
  return (
    <a {...anchorProps} href={toVideoTimeHref(videoId, startSec)} onClick={seekInPlace}>
      {children}
    </a>
  )
}

function isNewTabClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
}
