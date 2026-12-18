import type { Metadata } from 'next'
import Link from 'next/link'
import { ThemeScript } from '@/features/theme/components/ThemeScript'
import { ThemeToggle } from '@/features/theme/components/ThemeToggle'

// 도메인 구매 전까지 GitHub 주소로 받는다(D5에서 이메일로 교체)
const CONTACT = { href: 'https://github.com/zagg2732', label: 'github.com/zagg2732' }

export const metadata: Metadata = {
  title: 'aitube — AI 개발 영상 요약 전광판',
  description: 'AI·개발 유튜브 영상을 한국어로 요약한 전광판',
}

/** 공개 화면 공통 틀: 머리줄·본문·하단 고지. 검색 폼은 자리만 보이고 아직 동작하지 않는다 */
export default function PublicLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="flex flex-1 flex-col break-keep wrap-anywhere bg-paper font-body text-base/[1.6] text-ink max-sm:text-[15px] [&_:focus-visible]:outline-3 [&_:focus-visible]:outline-accent-ink [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-solid">
      <ThemeScript />
      <a
        href="#main"
        className="absolute top-0 -left-[999px] z-30 bg-ink px-3 py-2 text-paper focus:left-3"
      >
        본문으로 건너뛰기
      </a>
      <header className="border-bar border-b-6">
        <div className="mx-auto grid max-w-page grid-cols-[auto_minmax(0,1fr)_380px_auto] items-center gap-6 px-gutter py-4 max-lg:grid-cols-[auto_minmax(0,1fr)_auto] max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-2 max-sm:py-3">
          <Link
            href="/"
            aria-label="aitube 홈"
            className="font-black text-[40px] leading-none tracking-[-0.065em] max-sm:text-[32px]"
          >
            aitube
          </Link>
          <p className="m-0 font-extrabold text-[13px] text-mute leading-[1.3] max-lg:hidden">
            AI·개발 유튜브 영상
            <br />
            한국어 요약 전광판
          </p>
          <search className="max-lg:w-full max-lg:max-w-[380px] max-lg:justify-self-end max-sm:col-span-full max-sm:row-start-2 max-sm:max-w-none">
            <form className="flex border-2 border-ink bg-field">
              <label className="sr-only" htmlFor="q">
                요약 검색
              </label>
              <input
                id="q"
                name="q"
                type="search"
                placeholder="제목·요약·용어 검색"
                autoComplete="off"
                disabled
                className="min-w-0 flex-1 appearance-none rounded-none border-0 bg-transparent px-3 py-[9px] font-semibold text-base placeholder:font-medium placeholder:text-mute focus:bg-tint focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
              />
              <button
                type="submit"
                disabled
                className="rounded-none border-0 bg-ink px-5 font-black text-paper disabled:cursor-not-allowed disabled:opacity-60"
              >
                검색
              </button>
            </form>
          </search>
          <ThemeToggle />
        </div>
      </header>
      <main id="main" className="flex-1">
        {children}
      </main>
      <footer className="mt-24 overflow-hidden border-bar border-t-6">
        <div aria-hidden="true" className="h-1.5 bg-accent" />
        <div className="mx-auto max-w-page px-gutter pt-10">
          <p className="m-0 max-w-[46em] font-bold text-[15px] leading-[1.65]">
            요약은 AI가 생성했으며, 원본 영상의 권리는 각 채널에 있습니다. 권리자 요청 시 추천에서
            제외합니다. 연락:{' '}
            <a href={CONTACT.href} className="underline underline-offset-4 hover:text-accent-ink">
              {CONTACT.label}
            </a>
          </p>
          <span
            aria-hidden="true"
            className="-mb-[0.18em] mt-10 block font-black text-[clamp(96px,20vw,270px)] leading-[0.9] tracking-[-0.07em]"
          >
            aitube
          </span>
        </div>
      </footer>
    </div>
  )
}
