// Next 서버 계측 진입점: 기동 한 줄과 서버 오류(onRequestError) 한 줄을 남긴다.
// pino는 Node 전용이라 NEXT_RUNTIME을 확인한 뒤에만 동적 import한다(Next instrumentation 문서 방식).
// 비교 값은 리터럴로 둔다: 빌드가 NEXT_RUNTIME을 상수로 바꿔 런타임별 번들에서 분기째 지우려면 상수 식이어야 한다.
import type { Instrumentation } from 'next'

type RequestErrorArgs = Parameters<Instrumentation.onRequestError>

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { serverLogger } = await import('./lib/server-logger')
  serverLogger.info('admin 기동')
}

export async function onRequestError(...args: RequestErrorArgs): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const [{ serverLogger }, { logRequestError }] = await Promise.all([
    import('./lib/server-logger'),
    import('@aitube/web-shared/request-error-log'),
  ])
  logRequestError(serverLogger, ...args)
}
