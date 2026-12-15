interface ChannelThumbnailProps {
  url: string | null
}

/** 채널 썸네일(원형 64px). 없으면 같은 크기의 빈 자리 */
export function ChannelThumbnail({ url }: ChannelThumbnailProps) {
  if (!url) return <div className="size-16 shrink-0 rounded-full bg-zinc-200 dark:bg-zinc-800" />
  return (
    // biome-ignore lint/performance/noImgElement: 외부 썸네일을 최적화 없이 그대로 보여준다
    <img
      src={url}
      alt=""
      width={64}
      height={64}
      referrerPolicy="no-referrer"
      className="size-16 shrink-0 rounded-full"
    />
  )
}
