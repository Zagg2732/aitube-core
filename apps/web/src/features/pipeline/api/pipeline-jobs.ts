import 'server-only'
import type {
  AdminJobFilter,
  AdminJobListResponse,
  AdminJobRetryResponse,
  SubmitJobRequest,
  SubmitJobResponse,
} from '@aitube/contracts'
import { requestAdminApi } from '../../../lib/admin-api-client'
import { HttpStatus } from '../../../lib/http-status'
import type { ApiMessages, ApiResult } from '../../../lib/public-api-client'

/** 관리자 화면은 모델을 고르지 않고 항상 이 Whisper 모델로 제출한다 */
const WHISPER_MODEL = 'large-v3'
const JOBS_API_PATH = '/admin/pipeline/jobs'
const SUBMIT_JOB_MESSAGES: ApiMessages = {
  byStatus: { [HttpStatus.BAD_REQUEST]: '영상 ID 형식이 올바르지 않습니다.' },
  unreachable: 'API에 연결할 수 없습니다. 같은 영상을 다시 요청해도 중복되지 않습니다.',
}
const RETRY_JOB_MESSAGES: ApiMessages = {
  // 이미 다시 대기했거나 없는 잡: 호출 측이 목록을 갱신해 현재 상태를 보여준다
  byStatus: {
    [HttpStatus.CONFLICT]: '이미 실패 상태가 아니라 재시도하지 않았습니다. 목록을 갱신했습니다.',
  },
}

/** GET /admin/pipeline/jobs?status= */
export function fetchJobList(
  token: string,
  filter: AdminJobFilter,
): Promise<ApiResult<AdminJobListResponse>> {
  return requestAdminApi(token, { path: `${JOBS_API_PATH}?status=${filter}` })
}

/** POST /admin/pipeline/jobs. 응답 상태는 @aitube/contracts SubmitJobResponse 참고 */
export function saveTranscribeJob(
  token: string,
  videoId: string,
): Promise<ApiResult<SubmitJobResponse>> {
  const body: SubmitJobRequest = { videoId, whisperModel: WHISPER_MODEL }
  return requestAdminApi(token, { path: JOBS_API_PATH, method: 'POST', body }, SUBMIT_JOB_MESSAGES)
}

/** POST /admin/pipeline/jobs/:jobKey/retry. 요약 jobKey에는 ':'·'%'가 있어 경로 조각으로 한 번 인코딩한다 */
export function saveJobRetry(
  token: string,
  jobKey: string,
): Promise<ApiResult<AdminJobRetryResponse>> {
  return requestAdminApi(
    token,
    { path: `${JOBS_API_PATH}/${encodeURIComponent(jobKey)}/retry`, method: 'POST' },
    RETRY_JOB_MESSAGES,
  )
}
