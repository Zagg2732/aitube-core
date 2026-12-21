import Link from 'next/link'

interface ThumbnailLinkProps {
  href: string
  label: string
  thumbnailUrl: string | null
}

export function ThumbnailLink({ href, label, thumbnailUrl }: ThumbnailLinkProps) {
  const thumbnail = URL.parse(thumbnailUrl ?? '')
  const hasThumbnail = thumbnail?.protocol === 'https:' || thumbnail?.protocol === 'http:'

  return (
    <Link href={href} prefetch={false} className="flex w-fit items-start gap-3 underline">
      {hasThumbnail && (
        // biome-ignore lint/performance/noImgElement: 외부 썸네일을 최적화 없이 그대로 보여준다
        <img
          src={thumbnail.href}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          width={120}
          height={68}
          className="h-[68px] w-[120px] shrink-0 rounded object-cover"
        />
      )}
      {label}
    </Link>
  )
}
