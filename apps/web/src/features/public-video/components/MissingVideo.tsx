import Link from 'next/link'
import { CategoryStrip } from './CategoryStrip'

/** 공개할 수 없거나 형식이 틀린 영상 주소의 화면. 주소의 id는 화면에 찍지 않는다 */
export function MissingVideo() {
  return (
    <>
      <CategoryStrip current={null} />
      <section className="mx-auto max-w-page px-gutter pt-16 max-sm:pt-10">
        <div className="mt-10 grid grid-cols-[auto_minmax(0,1fr)] gap-10 border-bar border-t-6 py-10 max-sm:grid-cols-1 max-sm:gap-2">
          <p
            aria-hidden="true"
            className="m-0 font-extrabold font-num text-[clamp(120px,14vw,200px)] text-accent leading-[0.8]"
          >
            ?
          </p>
          <div>
            <h1 className="mt-0 mb-2 font-black text-[clamp(24px,2.8vw,38px)] leading-[1.2] tracking-[-0.04em]">
              이 주소의 영상을 찾지 못했습니다
            </h1>
            <p className="mt-0 mb-4">주소가 잘못되었거나 더 이상 공개하지 않는 영상입니다.</p>
            <p className="m-0">
              <Link
                href="/"
                className="inline-block border-2 border-ink px-3.5 py-1.5 font-black hover:bg-ink hover:text-paper"
              >
                최신 요약 보기
              </Link>
            </p>
          </div>
        </div>
      </section>
    </>
  )
}
