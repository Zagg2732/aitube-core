import { SEARCH_QUERY_MAX_LENGTH } from '../model/search-page'

interface SearchQueryFieldProps {
  defaultValue: string
}

/** 머리줄 검색 입력 칸(제출 이름 q, api와 같은 최대 길이). 검색어를 읽기 전 대체 화면과 실제 입력이 같은 칸을 쓴다 */
export function SearchQueryField({ defaultValue }: SearchQueryFieldProps) {
  return (
    <input
      id="q"
      name="q"
      type="search"
      defaultValue={defaultValue}
      maxLength={SEARCH_QUERY_MAX_LENGTH}
      placeholder="질문·용어로 영상 속 구간 검색"
      autoComplete="off"
      className="min-w-0 flex-1 appearance-none rounded-none border-0 bg-transparent px-3 py-[9px] font-semibold text-base placeholder:font-medium placeholder:text-mute focus:bg-tint focus:outline-none"
    />
  )
}
