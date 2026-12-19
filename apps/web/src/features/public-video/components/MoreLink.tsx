import Link from 'next/link'

interface MoreLinkProps {
  href: string
  children: string
}

/** 목록 아래 숯색 띠 링크("다음 쪽 →"·"<분류> 모두 보기 →") */
export function MoreLink({ href, children }: MoreLinkProps) {
  return (
    <Link
      href={href}
      className="flex items-baseline justify-between bg-stage px-6 py-4 font-black text-[clamp(24px,2.6vw,36px)] text-on-stage tracking-[-0.04em] hover:bg-more-hover"
    >
      <span>{children}</span>
      <span aria-hidden="true" className="font-num text-[20px] text-accent">
        →
      </span>
    </Link>
  )
}
