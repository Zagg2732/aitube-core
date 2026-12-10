import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import type { AdminAuthConfig } from '../../common/config/api-config.js'
import { ADMIN_AUTH_CONFIG } from '../../common/config/api-config.module.js'
import type { AdminSessionVerifier } from './guard/admin-auth.guard.js'

export interface AdminLoginResult {
  /** 세션 토큰(서버 간 전달용). 로그·오류에 싣지 않는다 */
  token: string
  expiresAt: string
}

export interface AdminSessionResult {
  expiresAt: string
}

interface AdminSession {
  /** 만료 시각(ms) */
  expiresAt: number
  /** 로그인 때 확인한 관리자 아이디(서버 설정 값) */
  adminId: string
}

/** 동시에 유지하는 세션 수 상한. 넘으면 가장 오래된 세션부터 폐기한다 */
export const MAX_ADMIN_SESSIONS = 20
/** 자격증명 실패 제한: 창(15분) 안에서 이 횟수를 넘으면 검증 없이 429 */
export const LOGIN_FAILURE_LIMIT = 10
// biome-ignore lint/style/noMagicNumbers: 이름 상수의 단위 계산(code-style 3.7 준수)
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000

const SESSION_TOKEN_BYTES = 32
const MS_PER_SECOND = 1000

const LOGIN_DISABLED_MESSAGE = '관리자 로그인이 설정되지 않았습니다.'
const LOGIN_FAILED_MESSAGE = '아이디 또는 비밀번호가 올바르지 않습니다.'
const LOGIN_LIMITED_MESSAGE = '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.'

/**
 * 단일 관리자 로그인과 세션. 세션은 이 프로세스 메모리에만 있다(재시작하면 다시 로그인, 다중 인스턴스 미지원).
 * 서버가 무작위 토큰을 발급하고, 매 검증에서 만료를 확인하며, 로그아웃하면 즉시 폐기한다.
 */
@Injectable()
export class AdminAuthService implements AdminSessionVerifier {
  /** 토큰 해시 → 세션. Map 삽입 순서 = 발급 순서 */
  readonly #sessions = new Map<string, AdminSession>()
  /** 최근 자격증명 실패 시각(ms) */
  #failures: number[] = []

  constructor(@Inject(ADMIN_AUTH_CONFIG) private readonly config: AdminAuthConfig) {}

  /**
   * 자격증명을 확인하고 새 세션을 발급한다.
   * 설정이 없으면 503, 실패 제한 중이면 검증 없이 429, 틀리면 401(어느 값이 틀렸는지 구분하지 않음).
   */
  login(username: string, password: string): AdminLoginResult {
    const { credentials } = this.config
    if (credentials === null) throw new ServiceUnavailableException(LOGIN_DISABLED_MESSAGE)

    const now = Date.now()
    this.#failures = this.#failures.filter((at) => now - at < LOGIN_FAILURE_WINDOW_MS)
    if (this.#failures.length >= LOGIN_FAILURE_LIMIT) {
      throw new HttpException(LOGIN_LIMITED_MESSAGE, HttpStatus.TOO_MANY_REQUESTS)
    }

    // 둘 다 비교한 뒤 판정한다(어느 값이 틀렸는지 시간으로 드러나지 않게)
    const isUsernameMatched = isSameSecret(username, credentials.username)
    const isPasswordMatched = isSameSecret(password, credentials.password)
    if (!(isUsernameMatched && isPasswordMatched)) {
      this.#failures.push(now)
      throw new UnauthorizedException(LOGIN_FAILED_MESSAGE)
    }
    this.#failures = []

    this.#deleteExpiredSessions(now)
    while (this.#sessions.size >= MAX_ADMIN_SESSIONS) {
      const oldest = this.#sessions.keys().next().value
      if (oldest === undefined) break
      this.#sessions.delete(oldest)
    }
    const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url')
    const expiresAt = now + this.config.sessionTtlSeconds * MS_PER_SECOND
    this.#sessions.set(toSessionKey(token), { expiresAt, adminId: credentials.username })
    return { token, expiresAt: new Date(expiresAt).toISOString() }
  }

  /** 세션을 즉시 폐기한다. 없거나 이미 만료된 토큰이어도 조용히 끝난다 */
  logout(token: string | null): void {
    if (token !== null) this.#sessions.delete(toSessionKey(token))
  }

  /** 유효한 세션이면 로그인 때 확인한 관리자 아이디(서버 설정 값), 아니면 null */
  getSessionAdmin(token: string): string | null {
    return this.#findSession(token)?.adminId ?? null
  }

  /** 가드를 통과한 요청의 세션 만료 시각. 가드 뒤에 만료됐으면 401 */
  getSession(token: string | null): AdminSessionResult {
    const session = token === null ? null : this.#findSession(token)
    if (session === null) throw new UnauthorizedException()
    return { expiresAt: new Date(session.expiresAt).toISOString() }
  }

  /** 유효하면 세션, 없거나 만료됐으면 null(만료된 세션은 지운다) */
  #findSession(token: string): AdminSession | null {
    const key = toSessionKey(token)
    const session = this.#sessions.get(key)
    if (session === undefined) return null
    if (session.expiresAt <= Date.now()) {
      this.#sessions.delete(key)
      return null
    }
    return session
  }

  #deleteExpiredSessions(now: number): void {
    for (const [key, { expiresAt }] of this.#sessions) {
      if (expiresAt <= now) this.#sessions.delete(key)
    }
  }
}

/** 저장 키는 토큰의 SHA-256: 저장소에는 토큰 원문을 두지 않는다 */
function toSessionKey(token: string): string {
  return hashSha256(token).toString('hex')
}

/** 길이와 무관하게 같은 시간에 비교한다(해시 후 timingSafeEqual) */
function isSameSecret(a: string, b: string): boolean {
  return timingSafeEqual(hashSha256(a), hashSha256(b))
}

function hashSha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}
