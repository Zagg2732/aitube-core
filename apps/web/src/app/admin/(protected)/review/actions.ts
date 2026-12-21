'use server'

import type { DiscoveryUploadsResponse } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { saveDiscoveryUploads } from '@/features/discovery/api/discovery-collection'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'

export async function collectDiscoveryUploadsAction(): Promise<
  ApiResult<DiscoveryUploadsResponse>
> {
  const result = await saveDiscoveryUploads(await requireAdminToken())
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    return result
  }
  revalidatePath('/admin/review')
  revalidatePath('/admin/discovery')
  return result
}
