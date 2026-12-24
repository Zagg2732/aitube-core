import 'server-only'
import type {
  AdminJobListResponse,
  AdminJobRerunResponse,
  AdminJobRetryResponse,
  SubmitJobRequest,
  SubmitJobResponse,
} from '@aitube/contracts'
import type { ApiMessages, ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { requestAdminApi } from '../../../lib/admin-api-client'
import { type JobListQuery, toJobListSearch } from '../model/job-list-query'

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
const RERUN_JOB_MESSAGES: ApiMessages = {
  // 없는 키, 끝나지 않은 전사, 진행 중인 요약: 호출 측이 목록을 갱신해 현재 상태를 보여준다
  byStatus: {
    [HttpStatus.CONFLICT]:
      '완료·실패한 전사가 아니거나 요약이 진행 중이라 재전사하지 않았습니다. 목록을 갱신했습니다.',
  },
}

/** GET /admin/pipeline/jobs?status=&sort=&size=&page= (화면 쿼리를 정규화한 값 그대로) */
export function fetchJobList(
  token: string,
  query: JobListQuery,
): Promise<ApiResult<AdminJobListResponse>> {
  return requestAdminApi(token, { path: `${JOBS_API_PATH}${toJobListSearch(query)}` })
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

/** POST /admin/pipeline/jobs/:jobKey/rerun. 재시도와 같은 이유로 jobKey를 경로 조각으로 한 번 인코딩한다 */
export function saveJobRerun(
  token: string,
  jobKey: string,
): Promise<ApiResult<AdminJobRerunResponse>> {
  return requestAdminApi(
    token,
    { path: `${JOBS_API_PATH}/${encodeURIComponent(jobKey)}/rerun`, method: 'POST' },
    RERUN_JOB_MESSAGES,
  )
}
