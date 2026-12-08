'use server'

import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { ADMIN_LOGIN_PATH, ADMIN_SESSION_COOKIE } from '@/features/admin-auth/api/admin-auth'
import {
  fetchReviewHistory,
  type ReviewFormState,
  type ReviewHistoryState,
  readReviewForm,
  saveChannelReview,
} from '@/features/discovery/api/discovery-review'

// 서버 액션은 POST만 받고, Next가 Origin과 Host가 다르면 거부한다. 관리자 식별자는 API가 세션에서 정한다.

/** 관리자 판정 저장: 세션 쿠키로 API에 저장하고 프리뷰를 다시 그린다. 세션이 없으면 로그인으로 보낸다 */
export async function reviewChannelAction(
  _state: ReviewFormState,
  formData: FormData,
): Promise<ReviewFormState> {
  const token = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value
  if (!token) redirect(ADMIN_LOGIN_PATH)

  const form = readReviewForm(formData)
  if (!form.ok) return { ok: false, message: form.message }

  const result = await saveChannelReview(form.channelId, form.review, { token })
  if (!result.ok) {
    if (result.unauthorized) redirect(ADMIN_LOGIN_PATH)
    // 409만 제출한 키를 폐기한다(자동 재시도 없음). 결과 미확인 실패는 같은 키로 다시 저장할 수 있다
    return result.renewKey
      ? { ok: false, message: result.message, retiredKey: form.review.requestKey }
      : { ok: false, message: result.message }
  }
  // 1차·2차 판정 화면 모두 최신 판정·건수를 다시 그린다
  revalidatePath('/admin/discovery')
  revalidatePath('/admin/review')
  return { ok: true, message: '저장했습니다.', retiredKey: form.review.requestKey }
}

/** 판정 이력 조회(카드에서 펼칠 때): 세션 토큰은 서버에서만 Bearer로 보내고 이력 행만 돌려준다 */
export async function loadReviewHistoryAction(channelId: string): Promise<ReviewHistoryState> {
  const token = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value
  if (!token) redirect(ADMIN_LOGIN_PATH)
  const result = await fetchReviewHistory(channelId, { token })
  if (!result.ok) {
    if (result.unauthorized) redirect(ADMIN_LOGIN_PATH)
    return { ok: false, message: result.message }
  }
  return { ok: true, items: result.data.items }
}
