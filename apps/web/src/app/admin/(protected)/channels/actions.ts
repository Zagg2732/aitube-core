'use server'

import type { ApprovedChannelCollectionsResponse } from '@aitube/contracts'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { saveApprovedChannelCollections } from '@/features/discovery/api/discovery-collection'
import { APPROVED_CHANNELS_PATH } from '@/features/discovery/model/approved-channels-nav'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'
import type { ApiResult } from '@/lib/public-api-client'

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
