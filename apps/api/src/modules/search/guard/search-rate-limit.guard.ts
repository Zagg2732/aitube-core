// 공개 검색 요청 속도 제한: 클라이언트 IP당 고정 창(SEARCH_RATE_WINDOW_MS)에 SEARCH_RATE_LIMIT회. 넘으면 429 + Retry-After.
// 상태는 이 프로세스 메모리에만 둔다(api 인스턴스가 하나라 충분하다. 재시작하면 창이 비워진다).
import type { IncomingMessage } from 'node:http'
import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common'

/** 창 하나에 허용하는 요청 수와 창 길이 */
const SEARCH_RATE_LIMIT = 30
const SEARCH_RATE_WINDOW_MS = 60_000
const MS_PER_SECOND = 1000
/**
 * 공개 웹(apps/web)이 넣는 원래 클라이언트 IP 헤더. api는 외부에 노출되지 않고(Caddy는 web만 프록시) web만 부르므로 이 헤더를
 * 믿는다. 없으면 소켓 IP(직접 부른 내부 호출)
 */
const CLIENT_IP_HEADER = 'x-aitube-client-ip'

interface HeaderResponse {
  setHeader(name: string, value: string): unknown
}

interface RateWindow {
  startedAt: number
  count: number
}

@Injectable()
export class SearchRateLimitGuard implements CanActivate {
  readonly #windows = new Map<string, RateWindow>()
  #sweptAt = 0

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp()
    const request = http.getRequest<IncomingMessage>()
    const now = Date.now()
    this.#sweepExpired(now)

    const key = readClientKey(request)
    const current = this.#windows.get(key)
    const window =
      current === undefined || now - current.startedAt >= SEARCH_RATE_WINDOW_MS
        ? { startedAt: now, count: 0 }
        : current
    window.count += 1
    this.#windows.set(key, window)
    if (window.count <= SEARCH_RATE_LIMIT) return true

    const retryAfterSeconds = Math.ceil(
      (window.startedAt + SEARCH_RATE_WINDOW_MS - now) / MS_PER_SECOND,
    )
    http.getResponse<HeaderResponse>().setHeader('Retry-After', String(retryAfterSeconds))
    throw new HttpException(
      '검색 요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
      HttpStatus.TOO_MANY_REQUESTS,
    )
  }

  /** 끝난 창을 창 길이마다 한 번 지운다(한 번 왔다 간 IP가 쌓이지 않게) */
  #sweepExpired(now: number): void {
    if (now - this.#sweptAt < SEARCH_RATE_WINDOW_MS) return
    this.#sweptAt = now
    for (const [key, window] of this.#windows) {
      if (now - window.startedAt >= SEARCH_RATE_WINDOW_MS) this.#windows.delete(key)
    }
  }
}

function readClientKey(request: IncomingMessage): string {
  const header = request.headers[CLIENT_IP_HEADER]
  const value = typeof header === 'string' ? header.trim() : ''
  return value === '' ? (request.socket.remoteAddress ?? '') : value
}
