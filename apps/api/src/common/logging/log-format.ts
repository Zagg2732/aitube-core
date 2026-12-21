// 앱 로그 형식의 유일한 위치: stdout 한 줄 JSON(사건 하나 = 한 줄), 필드 이름은 OpenTelemetry semantic conventions.
// 파일 쓰기·transport(worker thread) 없이 동기 stdout 대상에 쓴다.
import { type DestinationStream, type Logger, type LoggerOptions, pino } from 'pino'

/** `service.name` 값: api 앱은 ROLE로 나눈다 */
export type ApiServiceName = 'aitube-api' | 'aitube-jobs'

export const API_SERVICE_NAME: ApiServiceName = 'aitube-api'
export const JOBS_SERVICE_NAME: ApiServiceName = 'aitube-jobs'

const LOG_LEVEL = 'info'
/**
 * 동기 쓰기: pino 기본 stdout 대상은 비동기라 'exit' 때만 비운다. Nest 종료 훅은 정리 뒤 같은 신호로 자신을 다시 죽여
 * 'exit'이 오지 않으므로, 비동기면 종료 직전 로그(정리 완료 줄)가 사라진다
 */
const STDOUT_FD = 1
/**
 * 2차 방어: 접근 로그는 허용 목록 필드만 싣지만, 누가 요청·응답·오류 객체를 통째로 로그에 넘겨도
 * 자격 증명 헤더는 지운다(err 안의 req·res·config 등 한 단계 아래 헤더 포함)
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

/**
 * 앱 루트 pino 로거를 만든다: 글자 레벨, ISO 8601 UTC 시각, base는 `service.name`만(pid·hostname 없음).
 * destination은 시험이 출력을 모을 때만 넘긴다(기본 stdout)
 */
export function createAppLogger(
  serviceName: ApiServiceName,
  destination?: DestinationStream,
): Logger {
  const options: LoggerOptions = {
    level: LOG_LEVEL,
    base: { 'service.name': serviceName },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: REDACT_PATHS,
  }
  return pino(options, destination ?? pino.destination({ dest: STDOUT_FD, sync: true }))
}
