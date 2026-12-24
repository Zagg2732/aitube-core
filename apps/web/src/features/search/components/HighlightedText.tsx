import { splitHighlight } from '../model/highlight'

interface HighlightedTextProps {
  text: string
  /** toHighlightTerms로 만든 강조 낱말 */
  terms: string[]
}

/** 검색어와 글자로 일치한 부분만 <mark>로 감싼다. 강조 글자는 링크 hover와 관계없이 ink, 바탕은 tint로 고정해 라이트·다크 모두 대비 4.5:1 이상을 지킨다(hover accent-ink는 라이트 tint 위 4.31:1이라 쓰지 않는다) */
export function HighlightedText({ text, terms }: HighlightedTextProps) {
  return splitHighlight(text, terms).map((part) =>
    part.highlighted ? (
      <mark key={part.start} className="bg-tint text-ink">
        {part.text}
      </mark>
    ) : (
      <span key={part.start}>{part.text}</span>
    ),
  )
}
