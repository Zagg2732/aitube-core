// embedder 로그 형식의 유일한 위치: stdout 한 줄 JSON(사건 하나 = 한 줄), 필드 이름은 OpenTelemetry semantic conventions.
// api·worker와 같은 규칙(docs/standards/backend-structure.md §6.1). 요청 본문(텍스트)은 어떤 로그에도 싣지 않는다.
import { type DestinationStream, type Logger, type LoggerOptions, pino } from 'pino'

export const EMBEDDER_SERVICE_NAME = 'aitube-embedder'

const LOG_LEVEL = 'info'
/** 동기 쓰기: 비동기 stdout은 신호 종료(컨테이너 stop) 직전 줄을 잃는다 */
const STDOUT_FD = 1

/** 글자 레벨, ISO 8601 UTC 시각, base는 `service.name`만. destination은 시험이 출력을 모을 때만 넘긴다 */
export function createEmbedderLogger(destination?: DestinationStream): Logger {
  const options: LoggerOptions = {
    level: LOG_LEVEL,
    base: { 'service.name': EMBEDDER_SERVICE_NAME },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
  }
  return pino(options, destination ?? pino.destination({ dest: STDOUT_FD, sync: true }))
}
