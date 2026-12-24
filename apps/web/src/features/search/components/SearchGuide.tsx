/** 검색어 없이 연 검색 화면(q 없음·공백뿐). api를 부르지 않고 쓰는 법만 안내한다 */
export function SearchGuide() {
  return (
    <section className="mx-auto max-w-page px-gutter pt-16 max-sm:pt-10">
      <h1 className="m-0 border-bar border-b-6 pb-2 font-black text-[clamp(34px,4vw,56px)] leading-none tracking-[-0.05em]">
        검색
      </h1>
      <p role="status" className="mt-6 mb-2 font-black text-[clamp(20px,2.2vw,28px)] leading-[1.3]">
        검색어를 입력하세요
      </p>
      <p className="m-0 text-ink-2">
        위 검색창에 궁금한 질문이나 용어를 넣으면, 요약된 영상에서 그 이야기가 나오는 구간을 찾아
        줍니다.
      </p>
    </section>
  )
}
