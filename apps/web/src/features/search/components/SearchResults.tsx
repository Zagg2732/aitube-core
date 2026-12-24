import type { SearchResponse, SearchResultItem } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'
import Link from 'next/link'
import { toVideoHref } from '@/lib/video-href'
import { toHighlightTerms } from '../model/highlight'
import {
  formatSegmentTime,
  isRateLimited,
  toSegmentHref,
  toThumbnailSrc,
} from '../model/search-page'
import { HighlightedText } from './HighlightedText'

interface SearchResultsProps {
  /** 다듬은 검색어(api에 보낸 값) */
  query: string
  result: ApiResult<SearchResponse>
}

interface SearchResultBodyProps {
  result: ApiResult<SearchResponse>
  /** 제목·발췌에서 강조할 검색어 낱말 */
  terms: string[]
}

interface SearchResultRowProps {
  item: SearchResultItem
  terms: string[]
}

interface SearchThumbnailProps {
  thumbnailUrl: string | null
}

const NO_TITLE = '제목 없음'

/** 검색 결과 화면: 검색어 머리와 결과(구간 링크·제목·요약 일치)·0건·요청 제한·실패 안내. 제목·발췌의 검색어 낱말은 강조하고, 검색 방식(hybrid·keyword)은 보이지 않는다 */
export function SearchResults({ query, result }: SearchResultsProps) {
  return (
    <section
      aria-labelledby="search-title"
      className="mx-auto max-w-page px-gutter pt-16 max-sm:pt-10"
    >
      <div className="border-bar border-b-6 pb-2">
        <p className="m-0 mb-2 font-bold text-[14px] text-mute">검색 결과</p>
        <h1
          id="search-title"
          className="m-0 font-black text-[clamp(30px,3.6vw,50px)] leading-[1.1] tracking-[-0.05em]"
        >
          {query}
        </h1>
      </div>
      <SearchResultBody result={result} terms={toHighlightTerms(query)} />
    </section>
  )
}

function SearchResultBody({ result, terms }: SearchResultBodyProps) {
  if (!result.ok) {
    if (isRateLimited(result)) {
      return (
        <p
          role="status"
          className="mt-6 mb-0 font-black text-[clamp(20px,2.2vw,28px)] leading-[1.3]"
        >
          {result.message}
        </p>
      )
    }
    return (
      <div className="mt-6">
        <FailureAlert failure={result.failure} message={result.message} />
      </div>
    )
  }
  if (result.body.results.length === 0) {
    return (
      <div className="mt-6">
        <p
          role="status"
          className="mt-0 mb-2 font-black text-[clamp(20px,2.2vw,28px)] leading-[1.3]"
        >
          맞는 영상 구간을 찾지 못했습니다
        </p>
        <p className="m-0 text-ink-2">다른 낱말이나 더 짧은 질문으로 검색해 보세요.</p>
      </div>
    )
  }
  return (
    <ol className="m-0 mt-2 list-none p-0">
      {result.body.results.map((item) => (
        <SearchResultRow key={item.videoId} item={item} terms={terms} />
      ))}
    </ol>
  )
}

function SearchResultRow({ item, terms }: SearchResultRowProps) {
  return (
    <li className="grid grid-cols-[184px_minmax(0,1fr)] gap-6 border-rule border-b py-5 max-sm:grid-cols-[112px_minmax(0,1fr)] max-sm:gap-4">
      <SearchThumbnail thumbnailUrl={item.thumbnailUrl} />
      <div className="min-w-0">
        <h2 className="mt-0 mb-1 font-black text-[clamp(18px,1.6vw,22px)] leading-[1.28] tracking-[-0.03em]">
          <Link href={toVideoHref(item.videoId)} className="hover:text-accent-ink">
            {item.title === null ? NO_TITLE : <HighlightedText text={item.title} terms={terms} />}
          </Link>
        </h2>
        {item.channelTitle !== null && (
          <p className="mt-0 mb-2 font-bold text-[13px] text-mute">{item.channelTitle}</p>
        )}
        {item.segments.length > 0 ? (
          <ul className="m-0 list-none space-y-1.5 p-0">
            {item.segments.map((segment) => (
              <li key={segment.startMs}>
                <Link
                  href={toSegmentHref(item.videoId, segment.startMs)}
                  className="text-[15px] text-ink-2 leading-[1.55] hover:text-accent-ink"
                >
                  <span className="font-extrabold font-num text-ink tabular-nums">
                    {formatSegmentTime(segment.startMs)}
                  </span>
                  {' · '}
                  <HighlightedText text={segment.excerpt} terms={terms} />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          item.matchedMeta && (
            <p className="m-0 inline-block px-2 py-0.5 font-black text-[13px] shadow-[inset_0_0_0_2px_var(--color-ink)]">
              제목·요약 일치
            </p>
          )
        )}
      </div>
    </li>
  )
}

/** 썸네일. 제목 링크가 같은 영상을 가리키므로 대체 텍스트는 비운다 */
function SearchThumbnail({ thumbnailUrl }: SearchThumbnailProps) {
  const src = toThumbnailSrc(thumbnailUrl)
  return (
    <div className="relative aspect-video self-start overflow-hidden bg-stage-2">
      {src !== null && (
        // biome-ignore lint/performance/noImgElement: 외부 썸네일을 최적화 없이 그대로 보여준다
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          width={480}
          height={360}
          className="block size-full object-cover"
        />
      )}
    </div>
  )
}
