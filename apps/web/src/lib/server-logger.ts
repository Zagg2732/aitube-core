// web 서버 로그 형식의 유일한 위치: stdout 한 줄 JSON(사건 하나 = 한 줄), 필드 이름은 OpenTelemetry semantic conventions.
// api·worker의 log-format.ts와 같은 형식이다(공용 패키지 없음). Node 런타임 전용이다(instrumentation은 NEXT_RUNTIME 확인 뒤 동적 import).
import 'server-only'
import { type DestinationStream, type Logger, type LoggerOptions, pino } from 'pino'

const SERVICE_NAME = 'aitube-web'
const LOG_LEVEL = 'info'
/** 동기 쓰기: pino 기본 stdout 대상은 비동기라 종료 직전 줄이 사라질 수 있다(api·worker와 같은 선택) */
const STDOUT_FD = 1
/**
 * 2차 방어: 로그는 허용 목록 필드만 싣지만, 누가 요청·응답·오류 객체를 통째로 넘겨도 자격 증명 헤더는 지운다
 */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'err.headers.authorization',
  'err.headers.cookie',
  'err.headers["set-cookie"]',
  'err.*.headers.authorization',
  'err.*.headers.cookie',
  'err.*.headers["set-cookie"]',
]

/** 서버 루트 로거(동기 stdout). 시험은 이 export를 캡처 로거로 바꾼다 */
export const serverLogger = createServerLogger()

/**
 * 서버 루트 pino 로거를 만든다: 글자 레벨, ISO 8601 UTC 시각, base는 `service.name`만(pid·hostname 없음).
 * destination은 시험이 출력을 모을 때만 넘긴다(기본 동기 stdout)
 */
export function createServerLogger(destination?: DestinationStream): Logger {
  const options: LoggerOptions = {
    level: LOG_LEVEL,
    base: { 'service.name': SERVICE_NAME },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: REDACT_PATHS,
  }
  return pino(options, destination ?? pino.destination({ dest: STDOUT_FD, sync: true }))
}

/** 경로에서 쿼리를 뗀다(쿼리에 식별자·검색어가 실릴 수 있다) */
export function toUrlPath(path: string): string {
  return path.split('?', 1)[0]
}
