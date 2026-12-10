import type { RawLogDetail, RawLogListResponse } from '@aitube/contracts'
import { resolveApiBaseUrl } from '../../../lib/api-base-url'
import { HttpStatus } from '../../../lib/http-status'

export type RawLogResult<T> =
  | { ok: true; data: T }
  /** unauthorized: 세션이 없거나 API가 401(호출 측이 로그인으로 보낸다) */
  | { ok: false; message: string; unauthorized?: true }

interface RawLogOptions {
  /** 관리자 세션 토큰(app이 쿠키에서 읽어 넘긴다). 없으면 요청하지 않는다 */
  token?: string
  baseUrl?: string
  fetchImpl?: typeof fetch
}

const RAW_LOG_LIST_PATH = '/admin/discovery/raw'
/** Mongo ObjectId 16진 표기. 경로 세그먼트에 넣기 전에 점 세그먼트·경로 조작을 막는다 */
const RAW_LOG_ID_PATTERN = /^[a-fA-F0-9]{24}$/
const INVALID_DETAIL_MESSAGE = '원본 응답 식별자는 24자리 16진수여야 합니다.'
const UNAUTHORIZED_RESULT = {
  ok: false,
  message: '관리자 로그인이 필요합니다.',
  unauthorized: true,
} as const

export function fetchRawLogList(
  entityId: string,
  options: RawLogOptions = {},
): Promise<RawLogResult<RawLogListResponse>> {
  const query = new URLSearchParams({ entityId })
  return fetchRawLog(
    `${RAW_LOG_LIST_PATH}?${query}`,
    '올바른 채널 또는 영상 식별자를 입력해 주세요.',
    options,
  )
}

export async function fetchRawLogDetail(
  id: string | string[],
  options: RawLogOptions = {},
): Promise<RawLogResult<RawLogDetail>> {
  if (typeof id !== 'string' || !RAW_LOG_ID_PATTERN.test(id)) {
    return { ok: false, message: INVALID_DETAIL_MESSAGE }
  }
  return fetchRawLog(`${RAW_LOG_LIST_PATH}/${id}`, INVALID_DETAIL_MESSAGE, options)
}

async function fetchRawLog<T>(
  path: string,
  badRequestMessage: string,
  options: RawLogOptions,
): Promise<RawLogResult<T>> {
  if (!options.token) return UNAUTHORIZED_RESULT
  const baseUrl = options.baseUrl ?? resolveApiBaseUrl()
  const fetchImpl = options.fetchImpl ?? fetch
  try {
    const response = await fetchImpl(new URL(path, baseUrl), {
      headers: { authorization: `Bearer ${options.token}` },
      cache: 'no-store',
    })
    if (response.ok) return { ok: true, data: (await response.json()) as T }
    switch (response.status) {
      case HttpStatus.UNAUTHORIZED:
        return UNAUTHORIZED_RESULT
      case HttpStatus.BAD_REQUEST:
        return { ok: false, message: badRequestMessage }
      case HttpStatus.NOT_FOUND:
        return { ok: false, message: '보관 중인 원본 응답을 찾을 수 없습니다.' }
      case HttpStatus.SERVICE_UNAVAILABLE:
        return { ok: false, message: '원본 응답 저장소에 연결할 수 없습니다.' }
      default:
        return { ok: false, message: `API가 오류 상태코드(${response.status})를 반환했습니다.` }
    }
  } catch {
    return { ok: false, message: '원본 응답 API에 연결할 수 없습니다.' }
  }
}
