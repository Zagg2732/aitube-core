// Next onRequestError가 넘긴 서버 오류(렌더링·라우트·액션)를 error 한 줄로 남긴다.
// 허용 목록 필드만 싣는다: 요청 헤더·쿠키·쿼리·본문은 싣지 않는다.
import 'server-only'
import type { Instrumentation } from 'next'
import type { Logger } from 'pino'
import { toUrlPath } from './server-logger'

type RequestErrorArgs = Parameters<Instrumentation.onRequestError>
type ErrorRequest = RequestErrorArgs[1]
type ErrorContext = RequestErrorArgs[2]

const STACK_FRAME_PREFIX = 'at '

/** 서버 오류 한 줄을 앱 로거에 남긴다. digest가 있으면 함께 싣는다 */
export function logRequestError(
  logger: Logger,
  error: unknown,
  request: ErrorRequest,
  context: ErrorContext,
): void {
  logger.error(
    {
      'http.request.method': request.method,
      'url.path': toUrlPath(request.path),
      'next.route.path': context.routePath,
      'next.router.kind': context.routerKind,
      'next.route.type': context.routeType,
      ...toExceptionFields(error),
    },
    'web 요청 오류',
  )
}

function toExceptionFields(error: unknown): Record<string, string> {
  // Server Action 본문 등 요청 파생 값이 메시지에 섞일 수 있어 원문(메시지·비-Error 값)은 싣지 않는다
  if (!(error instanceof Error)) return { 'exception.type': typeof error }
  const fields: Record<string, string> = { 'exception.type': error.name }
  if (error.stack !== undefined) fields['exception.stacktrace'] = toStackFrames(error.stack)
  // digest는 화면 오류 경계에도 보이는 값이라 사용자가 본 오류와 이 줄을 잇는다
  if ('digest' in error && typeof error.digest === 'string')
    fields['next.error.digest'] = error.digest
  return fields
}

/** 스택에서 `at …` 프레임 줄만 남긴다(첫 줄 `이름: 메시지`와 여러 줄 메시지는 버린다) */
function toStackFrames(stack: string): string {
  return stack
    .split('\n')
    .filter((line) => line.trimStart().startsWith(STACK_FRAME_PREFIX))
    .join('\n')
}
