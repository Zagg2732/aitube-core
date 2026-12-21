'use server'

import 'server-only'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { saveVideoCategory } from '@/features/catalog/api/admin-video-category'
import { CATEGORIES_PATH, parseVideoCategory } from '@/features/catalog/model/video-category'
import type { VideoCategoryFormState } from '@/features/catalog/model/video-category-form'
import { isVideoId } from '@/features/pipeline/model/video-id'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'

export async function saveVideoCategoryAction(
  videoId: string,
  _state: VideoCategoryFormState | undefined,
  formData: FormData,
): Promise<VideoCategoryFormState> {
  const token = await requireAdminToken()
  if (typeof videoId !== 'string' || !isVideoId(videoId)) {
    return { ok: false, message: '분류할 영상 ID가 올바르지 않습니다.' }
  }
  const category = parseVideoCategory(formData.get('category'))
  if (category === undefined) return { ok: false, message: '저장할 분류를 선택해 주세요.' }

  const result = await saveVideoCategory(token, videoId, { category })
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    return { ok: false, message: result.message }
  }

  revalidatePath(CATEGORIES_PATH)
  return { ok: true, message: '분류를 저장했습니다.' }
}
