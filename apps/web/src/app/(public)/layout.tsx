import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { Suspense } from 'react'
import { SearchQueryField } from '@/features/search/components/SearchQueryField'
import { SearchQueryInput } from '@/features/search/components/SearchQueryInput'
import { SEARCH_PAGE_PATH } from '@/features/search/model/search-page'
import { ThemeScript } from '@/features/theme/components/ThemeScript'
import { ThemeToggle } from '@/features/theme/components/ThemeToggle'

// 연락처 이메일
const CONTACT = { href: 'mailto:zagg2732@gmail.com', label: 'zagg2732@gmail.com' }

export const metadata: Metadata = {
  title: 'aitube — AI 개발 영상 요약 전광판',
  description: 'AI·개발 유튜브 영상을 한국어로 요약한 전광판',
}

/** 공개 화면 공통 틀: 머리줄(검색 폼은 JS 없이 /search로 GET 제출)·본문·하단 고지 */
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
          {/* 워드마크는 사이트 테마(data-theme)를 따라 하나만 보인다. 접근 이름은 링크의 aria-label 하나다 */}
          <Link href="/" aria-label="aitube 홈" className="block w-fit">
            <Image
              src="/brand/aitube-light.svg"
              alt=""
              width={135}
              height={40}
              className="block h-10 w-auto max-sm:h-8 theme-dark:hidden"
            />
            <Image
              src="/brand/aitube-dark.svg"
              alt=""
              width={135}
              height={40}
              className="hidden h-10 w-auto max-sm:h-8 theme-dark:block"
            />
          </Link>
          <p className="m-0 whitespace-nowrap font-extrabold text-[13px] text-mute leading-[1.3] max-lg:hidden">
            AI·개발 영상 요약
          </p>
          <search className="max-lg:w-full max-lg:max-w-[380px] max-lg:justify-self-end max-sm:col-span-full max-sm:row-start-2 max-sm:max-w-none">
            <form
              method="get"
              action={SEARCH_PAGE_PATH}
              className="flex border-2 border-ink bg-field"
            >
              <label className="sr-only" htmlFor="q">
                영상 검색
              </label>
              {/* 빌드 때 미리 그리는 화면은 검색어(useSearchParams)를 모르므로 빈 칸을 그리고 브라우저에서 채운다 */}
              <Suspense fallback={<SearchQueryField defaultValue="" />}>
                <SearchQueryInput />
              </Suspense>
              <button
                type="submit"
                className="rounded-none border-0 bg-ink px-5 font-black text-paper"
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
      <footer className="mt-24 border-bar border-t-6">
        <div aria-hidden="true" className="h-1.5 bg-accent" />
        <div className="mx-auto max-w-page px-gutter py-10 font-bold text-[15px] leading-[1.65]">
          <p className="m-0">요약은 AI가 생성했으며, 원본 영상의 권리는 각 채널에 있습니다.</p>
          <p className="m-0">권리자 요청 시 추천에서 제외합니다.</p>
          <p className="m-0">
            {/* "연락:"과 이메일이 줄바꿈으로 갈라지지 않게 묶는다 */}
            <span className="whitespace-nowrap">
              연락:{' '}
              <a href={CONTACT.href} className="underline underline-offset-4 hover:text-accent-ink">
                {CONTACT.label}
              </a>
            </span>
          </p>
        </div>
      </footer>
    </div>
  )
}
