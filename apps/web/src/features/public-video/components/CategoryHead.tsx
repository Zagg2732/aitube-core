interface CategoryHeadProps {
  /** 꼬리표("분류"·"분류 없음") */
  label: string
  title: string
  description: string
}

export function CategoryHead({ label, title, description }: CategoryHeadProps) {
  return (
    <section
      aria-labelledby="category-title"
      className="bg-stage text-on-stage theme-dark:shadow-[0_1px_0_#3a3c41]"
    >
      <div className="mx-auto max-w-page px-gutter">
        <div className="max-w-[52em] py-10">
          <p className="mt-0 mb-4 inline-block px-2.5 py-[3px] font-black text-[15px] text-accent shadow-[inset_0_0_0_2px_var(--color-accent)]">
            {label}
          </p>
          <h1
            id="category-title"
            className="mt-0 mb-4 font-black text-[clamp(40px,6.4vw,92px)] leading-[1.02] tracking-[-0.055em]"
          >
            {title}
          </h1>
          <p className="m-0 text-[clamp(16px,1.5vw,19px)] leading-[1.6]">{description}</p>
        </div>
      </div>
    </section>
  )
}
