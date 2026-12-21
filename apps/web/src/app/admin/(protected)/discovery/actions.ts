'use server'

import type { DiscoverySearchResponse } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { saveDiscoverySearch } from '@/features/discovery/api/discovery-collection'
import {
  parseDiscoverySearchRequest,
  SEARCH_COPY,
} from '@/features/discovery/model/discovery-search'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'

export async function collectDiscoverySearchAction(
  input: unknown,
): Promise<ApiResult<DiscoverySearchResponse>> {
  const token = await requireAdminToken()
  const search = parseDiscoverySearchRequest(input)
  if (!search) {
    return {
      ok: false,
      failure: 'http',
      status: HttpStatus.BAD_REQUEST,
      message: SEARCH_COPY.invalid,
    }
  }

  const result = await saveDiscoverySearch(token, search)
  if (!result.ok) {
    if (result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
    return result
  }
  revalidatePath('/admin/discovery')
  revalidatePath('/admin/review')
  return result
}
