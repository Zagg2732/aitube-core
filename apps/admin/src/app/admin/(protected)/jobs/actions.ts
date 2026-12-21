'use server'

// 관리자 영상 처리 화면 전용 서버 액션. 서버 액션은 POST만 받고, Next가 Origin과 Host가 다르면 거부한다.
import 'server-only'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { deleteFeaturedVideo } from '@/features/catalog/api/admin-featured-video'
import type { FeaturedVideoFormState } from '@/features/catalog/model/featured-video-form'
import {
  saveJobRerun,
  saveJobRetry,
  saveTranscribeJob,
} from '@/features/pipeline/api/pipeline-jobs'
import {
  type JobFormState,
  readRerunJobForm,
  readRetryJobForm,
  readSubmitJobForm,
} from '@/features/pipeline/model/job-forms'
import { JOBS_PATH } from '@/features/pipeline/model/jobs-nav'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'

export async function clearFeaturedVideoAction(): Promise<FeaturedVideoFormState> {
  const token = await requireAdminToken()
  const result = await deleteFeaturedVideo(token)
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    return { ok: false, message: result.message }
  }

  revalidatePath(JOBS_PATH)
  // DELETE는 해제한 영상 ID를 반환하지 않아 상세 라우트 패턴을 갱신한다.
  revalidatePath('/admin/(protected)/jobs/[videoId]', 'page')
  return { ok: true, message: '추천을 해제했습니다.' }
}

export async function submitJobAction(
  _state: JobFormState,
  formData: FormData,
): Promise<JobFormState> {
  const token = await requireAdminToken()
  const form = readSubmitJobForm(formData)
  if (!form.ok) return { ok: false, message: form.message }

  const result = await saveTranscribeJob(token, form.videoId)
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    return { ok: false, message: result.message }
  }
  revalidatePath(JOBS_PATH)
  return result.body.created
    ? { ok: true, message: `${form.videoId} 전사를 요청했습니다.` }
    : { ok: true, message: `${form.videoId}은 이미 요청된 영상입니다. 목록에서 상태를 확인하세요.` }
}

export async function retryJobAction(
  _state: JobFormState,
  formData: FormData,
): Promise<JobFormState> {
  const token = await requireAdminToken()
  const form = readRetryJobForm(formData)
  if (!form.ok) return { ok: false, message: form.message }

  const result = await saveJobRetry(token, form.jobKey)
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    // 409(이미 FAILED가 아님)는 다른 곳에서 상태가 바뀐 것이라 목록을 현재 상태로 다시 그린다
    const isNotFailed = result.failure === 'http' && result.status === HttpStatus.CONFLICT
    if (isNotFailed) revalidatePath(JOBS_PATH)
    // 결과 문구는 목록 위에 남고 행은 갱신으로 빠질 수 있어, 어느 잡의 결과인지 문구에 적는다
    return { ok: false, message: `${form.jobKey}: ${result.message}` }
  }
  revalidatePath(JOBS_PATH)
  return { ok: true, message: `${form.jobKey}: 다시 대기열에 넣었습니다.` }
}

export async function rerunJobAction(
  _state: JobFormState,
  formData: FormData,
): Promise<JobFormState> {
  const token = await requireAdminToken()
  const form = readRerunJobForm(formData)
  if (!form.ok) return { ok: false, message: form.message }

  const result = await saveJobRerun(token, form.jobKey)
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    // 409(끝나지 않은 전사·진행 중인 요약)는 다른 곳에서 상태가 바뀐 것이라 목록을 현재 상태로 다시 그린다
    const isNotRerunnable = result.failure === 'http' && result.status === HttpStatus.CONFLICT
    if (isNotRerunnable) revalidatePath(JOBS_PATH)
    return { ok: false, message: `${form.jobKey}: ${result.message}` }
  }
  revalidatePath(JOBS_PATH)
  return {
    ok: true,
    message: `${form.jobKey}: 재전사를 대기열에 넣었습니다(${result.body.generation}차).`,
  }
}
