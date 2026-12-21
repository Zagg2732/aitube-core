'use server'

// 관리자 판정 서버 액션(1차·2차 판정·승인 채널 화면이 함께 쓴다). 서버 액션은 POST만 받고, Next가 Origin과 Host가 다르면 거부한다.
// 관리자 식별자는 API가 세션에서 정한다.
import 'server-only'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '../../../lib/admin-session'
import { APPROVED_CHANNELS_PATH } from '../model/approved-channels-nav'
import {
  type ReviewFormState,
  type ReviewHistoryState,
  readReviewForm,
} from '../model/human-review'
import { fetchReviewHistory, saveChannelReview } from './discovery-review'

/** 관리자 판정 저장: 세션 쿠키로 API에 저장하고 1차·2차 판정·승인 채널 화면을 다시 그린다. 세션이 없으면 로그인으로 보낸다 */
export async function reviewChannelAction(
  _state: ReviewFormState,
  formData: FormData,
): Promise<ReviewFormState> {
  const token = await requireAdminToken()
  const form = readReviewForm(formData)
  if (!form.ok) return { ok: false, message: form.message }

  const result = await saveChannelReview(token, form.channelId, form.review)
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    // 409만 제출한 키를 폐기한다(자동 재시도 없음). 결과 미확인 실패는 같은 키로 다시 저장할 수 있다
    const isKeyConflict = result.failure === 'http' && result.status === HttpStatus.CONFLICT
    return isKeyConflict
      ? { ok: false, message: result.message, retiredKey: form.review.requestKey }
      : { ok: false, message: result.message }
  }
  revalidatePath('/admin/discovery')
  revalidatePath('/admin/review')
  // 승인하면 승인 채널 목록에 들어가고, 승인 취소(거절·보류·심사 초기화)하면 빠진다
  revalidatePath(APPROVED_CHANNELS_PATH)
  return { ok: true, message: '저장했습니다.', retiredKey: form.review.requestKey }
}

/**
 * 판정 이력 조회 액션(읽기 전용). 카드에서 펼칠 때만 필요한 한 채널의 이력이라 페이지 렌더에서 미리 받지 않는다.
 * 세션 토큰은 서버에서만 Bearer로 보내고 이력 행만 돌려준다.
 */
export async function loadReviewHistoryAction(channelId: string): Promise<ReviewHistoryState> {
  const token = await requireAdminToken()
  const result = await fetchReviewHistory(token, channelId)
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    return { ok: false, message: result.message }
  }
  return { ok: true, items: result.body.items }
}
