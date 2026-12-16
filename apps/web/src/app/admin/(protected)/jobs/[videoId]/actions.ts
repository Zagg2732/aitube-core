'use server'

import 'server-only'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { saveFeaturedVideo } from '@/features/catalog/api/admin-featured-video'
import {
  type FeaturedVideoFormState,
  readFeaturedVideoReason,
} from '@/features/catalog/model/featured-video-form'
import { JOBS_PATH } from '@/features/pipeline/model/jobs-nav'
import { isVideoId } from '@/features/pipeline/model/video-id'
import { toVideoResultHref } from '@/features/pipeline/model/video-result-query'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'

export async function setFeaturedVideoAction(
  videoId: string,
  _state: FeaturedVideoFormState,
  formData: FormData,
): Promise<FeaturedVideoFormState> {
  const token = await requireAdminToken()
  if (typeof videoId !== 'string' || !isVideoId(videoId)) {
    return { ok: false, message: '추천할 영상 ID가 올바르지 않습니다.' }
  }
  const reason = readFeaturedVideoReason(formData)
  if (!reason.ok) return { ok: false, message: reason.message }

  const result = await saveFeaturedVideo(token, { videoId, reasonText: reason.reasonText })
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    return { ok: false, message: result.message }
  }

  revalidatePath(JOBS_PATH)
  revalidatePath(toVideoResultHref(videoId))
  return { ok: true, message: '추천을 지정했습니다.' }
}
