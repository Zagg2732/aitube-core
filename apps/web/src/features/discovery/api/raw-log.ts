import type { RawLogDetail, RawLogListResponse } from '@aitube/contracts'

export type RawLogResult<T> = { ok: true; data: T } | { ok: false; message: string }

interface RawLogOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
}

const listPath = '/admin/discovery/raw'
const invalidDetail = '원본 응답 식별자는 24자리 16진수여야 합니다.'

async function fetchRawLog<T>(
  path: string,
  badRequest: string,
  options: RawLogOptions,
): Promise<RawLogResult<T>> {
  const baseUrl = options.baseUrl ?? (process.env.API_BASE_URL?.trim() || 'http://127.0.0.1:3001')
  const fetchImpl = options.fetchImpl ?? fetch

  try {
    const response = await fetchImpl(new URL(path, baseUrl), { cache: 'no-store' })
    if (response.ok) return { ok: true, data: (await response.json()) as T }
    switch (response.status) {
      case 400:
        return { ok: false, message: badRequest }
      case 404:
        return { ok: false, message: '보관 중인 원본 응답을 찾을 수 없습니다.' }
      case 503:
        return { ok: false, message: '원본 응답 저장소에 연결할 수 없습니다.' }
      default:
        return { ok: false, message: `API가 오류 상태코드(${response.status})를 반환했습니다.` }
    }
  } catch {
    return { ok: false, message: '원본 응답 API에 연결할 수 없습니다.' }
  }
}

export function fetchRawLogList(
  entityId: string,
  options: RawLogOptions = {},
): Promise<RawLogResult<RawLogListResponse>> {
  const query = new URLSearchParams({ entityId })
  return fetchRawLog(
    `${listPath}?${query}`,
    '올바른 채널 또는 영상 식별자를 입력해 주세요.',
    options,
  )
}

export async function fetchRawLogDetail(
  id: string | string[],
  options: RawLogOptions = {},
): Promise<RawLogResult<RawLogDetail>> {
  if (typeof id !== 'string' || !/^[a-fA-F0-9]{24}$/.test(id)) {
    return { ok: false, message: invalidDetail }
  }
  return fetchRawLog(`${listPath}/${id}`, invalidDetail, options)
}
