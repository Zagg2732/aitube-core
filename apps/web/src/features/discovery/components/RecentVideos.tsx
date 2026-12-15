'use client'

import type { RecentVideo } from '@aitube/contracts'
import { useState } from 'react'

interface RecentVideosProps {
  videos: RecentVideo[]
}

interface RecentVideoItemProps {
  video: RecentVideo
  isPlaying: boolean
  onPlay: () => void
}

const YOUTUBE_EMBED_URL = 'https://www.youtube-nocookie.com/embed/'
const YOUTUBE_WATCH_URL = 'https://www.youtube.com/watch?v='
/** ISO 시각 앞의 YYYY-MM-DD 길이 */
const ISO_DATE_LENGTH = 10

/**
 * 썸네일을 누른 칸만 YouTube 플레이어(iframe)로 바꾼다(facade, 카드당 1개 재생).
 * 설명은 일반 텍스트로만 보여준다(링크 변환·HTML 삽입 없음).
 */
export function RecentVideos({ videos }: RecentVideosProps) {
  const [playingId, setPlayingId] = useState<string | null>(null)

  return (
    <ul className="flex gap-3 overflow-x-auto pb-2 2xl:grid 2xl:grid-cols-2 2xl:overflow-visible 2xl:@min-[72rem]:grid-cols-3">
      {videos.map((video) => (
        <RecentVideoItem
          key={video.videoId}
          video={video}
          isPlaying={playingId === video.videoId}
          onPlay={() => setPlayingId(video.videoId)}
        />
      ))}
    </ul>
  )
}

function RecentVideoItem({ video, isPlaying, onPlay }: RecentVideoItemProps) {
  const encodedVideoId = encodeURIComponent(video.videoId)
  return (
    // 가로 스크롤 모드에서는 재생 칸을 키워 YouTube 임베드 최소 크기(200x200)를 확보한다
    <li
      className={`flex shrink-0 flex-col gap-1 ${isPlaying ? 'w-96' : 'w-56'} 2xl:w-auto 2xl:wrap-anywhere`}
    >
      <div className="aspect-video overflow-hidden rounded bg-zinc-200 dark:bg-zinc-800">
        {isPlaying ? (
          <iframe
            src={`${YOUTUBE_EMBED_URL}${encodedVideoId}?autoplay=1`}
            title={video.title}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="size-full"
          />
        ) : (
          <button
            type="button"
            onClick={onPlay}
            aria-label={`${video.title} 재생`}
            className="size-full cursor-pointer"
          >
            {video.thumbnailUrl && (
              // biome-ignore lint/performance/noImgElement: 외부 썸네일을 최적화 없이 그대로 보여준다
              <img
                src={video.thumbnailUrl}
                alt=""
                referrerPolicy="no-referrer"
                loading="lazy"
                className="size-full object-cover"
              />
            )}
          </button>
        )}
      </div>
      <p className="line-clamp-2 text-sm font-medium" title={video.title}>
        {video.title}
      </p>
      <p className="text-xs text-zinc-500">
        {video.publishedAt ? `${video.publishedAt.slice(0, ISO_DATE_LENGTH)} · ` : ''}
        <a
          href={`${YOUTUBE_WATCH_URL}${encodedVideoId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          YouTube에서 보기
        </a>
      </p>
      {video.description && (
        <details className="text-xs text-zinc-600 dark:text-zinc-400">
          <summary className="cursor-pointer text-zinc-500">설명</summary>
          <p className="mt-1 max-h-48 overflow-y-auto break-words whitespace-pre-line">
            {video.description}
          </p>
        </details>
      )}
    </li>
  )
}
