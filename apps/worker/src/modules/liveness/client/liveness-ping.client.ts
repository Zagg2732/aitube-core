// 외부 감시(Better Stack) heartbeat 호출. 주소는 비밀이라 로그·결과에 싣지 않고, 예외를 던지지 않는다.
import { Injectable } from '@nestjs/common'

/** 호출 결과. 실패 원인만 담고 주소·원본 예외(주소가 섞일 수 있다)는 담지 않는다 */
export type LivenessPingResult =
  | { ok: true }
  | { ok: false; cause: 'timeout' | 'network' }
  | { ok: false; cause: 'status'; status: number }

@Injectable()
export class LivenessPingClient {
  /** GET 한 번. 2xx만 성공이고 리다이렉트는 따라가지 않는다(3xx는 실패). stop이 끊으면 network로 끝난다 */
  async ping(url: string, timeoutMs: number, stop: AbortSignal): Promise<LivenessPingResult> {
    const timeout = AbortSignal.timeout(timeoutMs)
    let response: Response
    try {
      response = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.any([timeout, stop]),
      })
    } catch {
      return { ok: false, cause: timeout.aborted ? 'timeout' : 'network' }
    }
    await response.body?.cancel().catch(() => {})
    return response.ok ? { ok: true } : { ok: false, cause: 'status', status: response.status }
  }
}
