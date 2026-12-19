'use client'

import { useWatch } from '../hooks/useWatch'
import { toPlayerSrc, toWatchUrl } from '../model/video-detail'

/**
 * 플레이어 자리(16:9, 최소 200×200). JS가 있으면 IFrame API 플레이어가 빈 상자 안에 붙고, 없으면 noscript 임베드를 쓴다.
 * 위를 덮는 요소는 두지 않는다. 좁은 화면에서는 화면 위에 붙어 아래 목록을 보는 동안 남는다
 */
export function WatchPlayer() {
  const { videoId, playerTitle, startSec, currentSec, failureMessage, playerHostRef } = useWatch()
  return (
    <div
      data-sticky-top=""
      className="relative aspect-video min-h-[200px] min-w-[200px] bg-black [grid-area:frame] max-lg:sticky max-lg:top-0 max-lg:z-5 max-lg:-mx-gutter"
    >
      {failureMessage === null ? (
        <div
          ref={playerHostRef}
          className="absolute inset-0 [&>iframe]:block [&>iframe]:size-full"
        />
      ) : (
        <div className="absolute inset-0 flex flex-col justify-center gap-2 bg-stage-2 p-6">
          <p role="alert" className="m-0 font-extrabold">
            {failureMessage}
          </p>
          <a
            href={toWatchUrl(videoId, currentSec)}
            target="_blank"
            rel="noopener noreferrer"
            className="self-start bg-accent px-3 py-1.5 font-black text-on-accent"
          >
            YouTube에서 보기 ↗
          </a>
        </div>
      )}
      <noscript>
        <iframe
          src={toPlayerSrc(videoId, startSec)}
          title={playerTitle}
          allow="encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          className="absolute inset-0 size-full border-0"
        />
      </noscript>
    </div>
  )
}
