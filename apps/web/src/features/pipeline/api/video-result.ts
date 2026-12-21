import 'server-only'
import type { AdminVideoResultResponse } from '@aitube/contracts'
import type { ApiMessages, ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { requestAdminApi } from '../../../lib/admin-api-client'
import { type GenerationSelection, toGenerationQuery } from '../model/video-result-query'

const VIDEOS_API_PATH = '/admin/pipeline/videos'
const VIDEO_RESULT_MESSAGES: ApiMessages = {
  byStatus: {
    [HttpStatus.BAD_REQUEST]: '영상 ID 또는 세대 형식이 올바르지 않습니다.',
    // 호출 측(상세 page)은 404를 notFound()로 처리한다
    [HttpStatus.NOT_FOUND]: '이 영상의 전사 잡이 없거나 요청한 세대가 없습니다.',
  },
  unreachable: '영상 결과 API에 연결할 수 없습니다.',
}

/** GET /admin/pipeline/videos/:videoId/result?transcriptGeneration=&summaryGeneration=. 고르지 않은 세대는 최신 */
export function fetchVideoResult(
  token: string,
  videoId: string,
  selection: GenerationSelection,
): Promise<ApiResult<AdminVideoResultResponse>> {
  return requestAdminApi(
    token,
    {
      path: `${VIDEOS_API_PATH}/${encodeURIComponent(videoId)}/result${toGenerationQuery(selection)}`,
    },
    VIDEO_RESULT_MESSAGES,
  )
}
