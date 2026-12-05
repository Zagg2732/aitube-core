'use client'

import type { RecentVideo } from '@aitube/contracts'
import { useState } from 'react'

/**
 * 채널의 최근 영상 줄. 썸네일을 누른 칸만 YouTube 플레이어(iframe)로 바꾼다(facade, 카드당 1개 재생).
 * 설명은 일반 텍스트로만 보여준다(링크 변환·HTML 삽입 없음).
 */
export function RecentVideos({ videos }: { videos: RecentVideo[] }) {
  const [playingId, setPlayingId] = useState<string | null>(null)

  return (
    <ul className="flex gap-3 overflow-x-auto pb-2">
      {videos.map((video) => {
        const id = encodeURIComponent(video.videoId)
        return (
          // 재생 중인 칸만 키운다(YouTube 임베드 최소 뷰포트 200x200 이상)
          <li
            key={video.videoId}
            className={`flex shrink-0 flex-col gap-1 ${playingId === video.videoId ? 'w-96' : 'w-56'}`}
          >
            <div className="aspect-video overflow-hidden rounded bg-zinc-200 dark:bg-zinc-800">
              {playingId === video.videoId ? (
                <iframe
                  src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1`}
                  title={video.title}
                  allow="autoplay; encrypted-media; picture-in-picture"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  className="size-full"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setPlayingId(video.videoId)}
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
              {video.publishedAt ? `${video.publishedAt.slice(0, 10)} · ` : ''}
              <a
                href={`https://www.youtube.com/watch?v=${id}`}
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
      })}
    </ul>
  )
}
