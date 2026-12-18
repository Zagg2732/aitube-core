import 'server-only'
import type { PublicVideoListResponse } from '@aitube/contracts'
import { HttpStatus } from '@/lib/http-status'
import { type ApiResult, requestPublicApi } from '@/lib/public-api-client'
import { type FeedQuery, toPublicVideosQuery } from '../model/feed-page'

const PUBLIC_VIDEOS_PATH = '/public/videos'
// 공개 목록은 Next 데이터 캐시에 60초 동안 새 응답으로 둔다. 60초가 지나면 다음 요청은 이전 응답을 받으면서
// 백그라운드로 다시 읽고, 그 뒤 요청부터 새 응답이 보인다(stale-while-revalidate)
const PUBLIC_VIDEOS_REVALIDATE_SECONDS = 60
const LOAD_FAILED_MESSAGE = '요약 목록을 불러오지 못했습니다. 잠시 뒤 다시 시도하세요.'
const INVALID_CURSOR_MESSAGE = '쪽 주소가 올바르지 않습니다. 첫 쪽부터 다시 보세요.'

/** 한 분류의 공개 목록 한 쪽. 400은 잘못된 커서다(분류는 탭에 있는 값만 보낸다) */
export function fetchPublicVideos(query: FeedQuery): Promise<ApiResult<PublicVideoListResponse>> {
  return requestPublicApi(
    {
      path: `${PUBLIC_VIDEOS_PATH}${toPublicVideosQuery(query)}`,
      revalidate: PUBLIC_VIDEOS_REVALIDATE_SECONDS,
    },
    {
      byStatus: { [HttpStatus.BAD_REQUEST]: INVALID_CURSOR_MESSAGE },
      unreachable: LOAD_FAILED_MESSAGE,
      otherStatus: () => LOAD_FAILED_MESSAGE,
    },
  )
}
