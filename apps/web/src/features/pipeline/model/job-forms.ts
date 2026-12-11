import { parseVideoId } from './video-id'

/** 제출·재시도·재전사 폼 상태. 처음(아직 제출 전)은 undefined */
export type JobFormState = { ok: boolean; message: string } | undefined

/** 제출·재시도·재전사 서버 액션(app에서 주입) */
export type JobFormAction = (state: JobFormState, formData: FormData) => Promise<JobFormState>

type SubmitJobForm = { ok: true; videoId: string } | { ok: false; message: string }
type JobKeyForm = { ok: true; jobKey: string } | { ok: false; message: string }

/** 목록 수준 재시도 폼의 id. 행의 재시도 버튼이 form 속성으로 이 폼에 제출한다 */
export const JOB_RETRY_FORM_ID = 'job-retry'
/** 목록 수준 재전사 폼의 id. 행의 재전사 버튼이 form 속성으로 이 폼에 제출한다 */
export const JOB_RERUN_FORM_ID = 'job-rerun'
const INVALID_VIDEO_MESSAGE = '영상 링크(watch·shorts·youtu.be) 또는 11자 영상 ID를 입력하세요.'
const MISSING_RETRY_KEY_MESSAGE = '재시도할 항목을 알 수 없습니다.'
const MISSING_RERUN_KEY_MESSAGE = '재전사할 항목을 알 수 없습니다.'

/** 제출 폼(video)에서 영상 ID를 뽑는다. 못 뽑으면 API를 부르지 않도록 안내를 돌려준다 */
export function readSubmitJobForm(formData: FormData): SubmitJobForm {
  const video = formData.get('video')
  const videoId = typeof video === 'string' ? parseVideoId(video) : null
  if (videoId === null) return { ok: false, message: INVALID_VIDEO_MESSAGE }
  return { ok: true, videoId }
}

/** 재시도 폼(jobKey). 형식 판정은 API가 한다(없는 키·FAILED 아님은 409) */
export function readRetryJobForm(formData: FormData): JobKeyForm {
  return readJobKeyForm(formData, MISSING_RETRY_KEY_MESSAGE)
}

/** 재전사 폼(jobKey). 형식 판정은 API가 한다(없는 키·끝나지 않은 전사·진행 중인 요약은 409) */
export function readRerunJobForm(formData: FormData): JobKeyForm {
  return readJobKeyForm(formData, MISSING_RERUN_KEY_MESSAGE)
}

function readJobKeyForm(formData: FormData, missingMessage: string): JobKeyForm {
  const jobKey = formData.get('jobKey')
  if (typeof jobKey !== 'string' || jobKey === '') return { ok: false, message: missingMessage }
  return { ok: true, jobKey }
}
