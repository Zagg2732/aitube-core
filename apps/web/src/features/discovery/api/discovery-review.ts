import 'server-only'
import type {
  HumanReviewHistoryResponse,
  HumanReviewRequest,
  HumanReviewResult,
} from '@aitube/contracts'
import type { ApiMessages, ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { requestAdminApi } from '../../../lib/admin-api-client'

const CHANNEL_NOT_FOUND_MESSAGE = '발굴 후보 채널을 찾을 수 없습니다.'
const SAVE_REVIEW_MESSAGES: ApiMessages = {
  byStatus: {
    [HttpStatus.BAD_REQUEST]: '판정 또는 사유가 올바르지 않습니다.',
    [HttpStatus.NOT_FOUND]: CHANNEL_NOT_FOUND_MESSAGE,
    // 같은 키를 다른 입력에 쓴 409: 호출 측이 새 키로 다시 저장하게 한다
    [HttpStatus.CONFLICT]: '이미 다른 판정에 쓰인 요청입니다. 다시 저장하세요.',
  },
  unreachable: 'API에 연결할 수 없습니다. 같은 내용으로 다시 저장할 수 있습니다.',
}
const REVIEW_HISTORY_MESSAGES: ApiMessages = {
  byStatus: {
    [HttpStatus.BAD_REQUEST]: CHANNEL_NOT_FOUND_MESSAGE,
    [HttpStatus.NOT_FOUND]: CHANNEL_NOT_FOUND_MESSAGE,
  },
}

/** POST /admin/discovery/channels/:channelId/review */
export function saveChannelReview(
  token: string,
  channelId: string,
  review: HumanReviewRequest,
): Promise<ApiResult<HumanReviewResult>> {
  return requestAdminApi(
    token,
    {
      path: `/admin/discovery/channels/${encodeURIComponent(channelId)}/review`,
      method: 'POST',
      body: review,
    },
    SAVE_REVIEW_MESSAGES,
  )
}

/** GET /admin/discovery/channels/:channelId/reviews */
export function fetchReviewHistory(
  token: string,
  channelId: string,
): Promise<ApiResult<HumanReviewHistoryResponse>> {
  return requestAdminApi(
    token,
    { path: `/admin/discovery/channels/${encodeURIComponent(channelId)}/reviews` },
    REVIEW_HISTORY_MESSAGES,
  )
}
