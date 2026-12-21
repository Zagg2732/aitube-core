'use server'

import type { ApprovedChannelCollectionsResponse } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { saveApprovedChannelCollections } from '@/features/discovery/api/discovery-collection'
import { saveManualChannel } from '@/features/discovery/api/manual-channel'
import { APPROVED_CHANNELS_PATH } from '@/features/discovery/model/approved-channels-nav'
import {
  type ManualChannelFormState,
  readManualChannelForm,
} from '@/features/discovery/model/manual-channel-form'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'

export async function collectApprovedChannelsAction(): Promise<
  ApiResult<ApprovedChannelCollectionsResponse>
> {
  const result = await saveApprovedChannelCollections(await requireAdminToken())
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    return result
  }
  revalidatePath(APPROVED_CHANNELS_PATH)
  return result
}

export async function addManualChannelAction(
  _state: ManualChannelFormState | undefined,
  formData: FormData,
): Promise<ManualChannelFormState> {
  const token = await requireAdminToken()
  const form = readManualChannelForm(formData)
  if (!form) return { ok: false, message: '핸들(@…)이나 채널 ID(UC…)로 입력해 주세요' }

  const result = await saveManualChannel(token, form)
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    if (
      result.failure === 'http' &&
      result.status === HttpStatus.CONFLICT &&
      result.errorBody?.code === 'PREVIOUSLY_REJECTED'
    ) {
      return {
        ok: false,
        message: `${result.errorBody.title}은 이전에 거절한 채널입니다. 승인으로 바꿀까요?`,
        confirmation: { input: form.input, note: form.note },
      }
    }
    return { ok: false, message: result.message }
  }
  revalidatePath('/admin/discovery')
  revalidatePath('/admin/review')
  revalidatePath(APPROVED_CHANNELS_PATH)
  return {
    ok: true,
    message:
      result.body.result === 'approved'
        ? `${result.body.title} 채널을 승인했습니다. 영상 수집이 시작됩니다.`
        : '이미 승인된 채널입니다.',
  }
}
