// 워커 로그 형식의 유일한 위치(감독 프로세스와 잡 자식 프로세스 공용): stdout 한 줄 JSON(사건 하나 = 한 줄),
// 필드 이름은 OpenTelemetry semantic conventions. 파일 쓰기·transport(worker thread) 없이 동기 stdout 대상에 쓴다.
import { type DestinationStream, type Logger, type LoggerOptions, pino } from 'pino'

export const WORKER_SERVICE_NAME = 'aitube-worker'

const LOG_LEVEL = 'info'
/**
 * 동기 쓰기: pino 기본 stdout 대상은 비동기라 남은 쓰기를 'exit' 때만 비운다. 감독 프로세스의 정상 종료(process.exit)는
 * 'exit'을 거치지만, 신호로 끝나는 경로는 거치지 않는다: 잡 자식은 deadline·워커 종료 때 트리 종료 신호(SIGTERM·SIGKILL,
 * Windows taskkill)로 끝나고, 감독 프로세스도 launchd ExitTimeOut을 넘기면 SIGKILL된다. 비동기면 그 직전 로그가 사라진다
 */
const STDOUT_FD = 1
/**
 * 2차 방어: 로그는 식별자·사유 코드만 싣지만, 누가 요청·응답·오류 객체를 통째로 로그에 넘겨도
 * 자격 증명 헤더(워커 토큰 Authorization 등)는 지운다(err 안의 한 단계 아래 헤더 포함)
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
 * 워커 pino 로거를 만든다: 글자 레벨, ISO 8601 UTC 시각, base는 `service.name`만(pid·hostname 없음).
 * destination은 시험이 출력을 모을 때만 넘긴다(기본 stdout)
 */
export function createWorkerLogger(destination?: DestinationStream): Logger {
  const options: LoggerOptions = {
    level: LOG_LEVEL,
    base: { 'service.name': WORKER_SERVICE_NAME },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: REDACT_PATHS,
  }
  return pino(options, destination ?? pino.destination({ dest: STDOUT_FD, sync: true }))
}
