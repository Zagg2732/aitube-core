// 부하 시험 공통(k6): 실행 변수로 단계를 만들고, 요청마다 단계·엔드포인트 태그를 붙이고, 끝에 단계별 표를 출력한다.
// 단계 태그(stage)는 그 단계의 동시 사용자 수다. 단계 진입 램프 구간도 그 단계로 센다.
// 이 결과는 k6가 밖에서 본 사용자 체감(외부 측정)이다. SLO 2·4 판정은 같은 시간대 Grafana 공개 api 패널로 한다(infra/README.md).
import exec from 'k6/execution'
import { Counter, Rate, Trend } from 'k6/metrics'

const DEFAULT_STAGE_VUS = '5,10,20,40'
/** Grafana 공개 api 패널이 직전 5분 창이라, 단계 끝 시각의 패널 값이 그 단계만 담도록 5분 */
const DEFAULT_STAGE_SECONDS = 300
/** 단계마다 앞의 램프(사용자 수를 늘리는 시간). 이 시간도 그 단계에 든다 */
const RAMP_SECONDS = 15
const MS_PER_SECOND = 1000
/** 단계 오류율(연결 실패·시간 초과·4xx·5xx·web 실패 화면)이 이 값을 넘으면 시험을 멈춘다 */
const ABORT_ERROR_RATE = 0.05
/** 단계가 시작된 뒤 이만큼(초, 단계 길이의 절반을 넘지 않음) 표본을 모은 다음부터 그 단계의 중단을 판정한다 */
const ABORT_DELAY_SECONDS = 30
const HALF = 2
/** SLO 2: 5xx 비율 1% 미만(429·응답 없음은 분모에서 뺌) */
const SERVER_ERROR_RATE_MAX = 0.01
const HTTP_CLIENT_ERROR_MIN = 400
const HTTP_SERVER_ERROR_MIN = 500
const HTTP_TOO_MANY_REQUESTS = 429
const PERCENT = 100
const NOT_MEASURED = '—'
const TRAILING_SLASHES = /\/+$/

/** 요약에 표본 수(count)를 싣는다(표에서 0건을 미측정으로 보이려고) */
export const SUMMARY_TREND_STATS = ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'count']

/** 연결 실패·시간 초과(status 0), 4xx·5xx, web의 조회 실패 화면 */
const requestErrors = new Rate('request_errors')
/** 5xx / (429와 응답 없음을 뺀 응답). 정적 자원은 넣지 않는다 */
const serverErrors = new Rate('server_errors')
/** 성공한 응답의 시간. p95 판정은 이것으로 한다(실패는 오류율로 따로 본다) */
const okDuration = new Trend('ok_duration', true)
/** 성공한 응답 수. 필수 경로가 0건이면 판정을 통과로 내지 않는다 */
const okRequests = new Counter('ok_requests')

/** STAGE_VUS(쉼표로 나눈 동시 사용자 수)와 STAGE_SECONDS(단계 하나의 길이, 초) */
export function readStagePlan() {
  const vus = (__ENV.STAGE_VUS || DEFAULT_STAGE_VUS).split(',').map((value) => Number(value.trim()))
  const seconds = Number(__ENV.STAGE_SECONDS || DEFAULT_STAGE_SECONDS)
  if (vus.some((value) => !Number.isInteger(value) || value < 1) || !(seconds > RAMP_SECONDS)) {
    throw new Error(
      `STAGE_VUS는 양의 정수 목록, STAGE_SECONDS는 ${RAMP_SECONDS}보다 큰 초여야 합니다`,
    )
  }
  // 단계 태그가 사용자 수라 같은 값이 두 번 나오면 두 단계의 표본·중단 판정이 한 태그로 섞인다
  if (new Set(vus).size !== vus.length) {
    throw new Error(
      `STAGE_VUS에 같은 사용자 수가 두 번 있습니다(${vus.join(',')}). 단계마다 다른 값으로 주세요`,
    )
  }
  return { vus, seconds }
}

/** 필수 실행 변수. 없으면 시험을 시작하지 않는다 */
export function readRequiredEnv(name) {
  const value = __ENV[name]
  if (!value) throw new Error(`실행 변수 ${name}가 필요합니다(-e ${name}=...)`)
  return value.replace(TRAILING_SLASHES, '')
}

/** ramping-vus 단계: 단계마다 램프 뒤 같은 사용자 수로 유지 */
export function buildStages({ vus, seconds }) {
  return vus.flatMap((target) => [
    { duration: `${RAMP_SECONDS}s`, target },
    { duration: `${seconds - RAMP_SECONDS}s`, target },
  ])
}

/** 지금 단계의 태그 값(그 단계 동시 사용자 수). 마지막 단계 뒤 마무리 중인 요청은 마지막 단계로 센다 */
export function currentStageTag({ vus, seconds }) {
  const elapsedSeconds = exec.instance.currentTestRunDuration / MS_PER_SECOND
  const index = Math.min(Math.floor(elapsedSeconds / seconds), vus.length - 1)
  return String(vus[index])
}

/**
 * 응답 하나를 기록한다. isPageFailure: HTTP 200이어도 web이 조회 실패 화면을 그린 경우.
 * isStatic: 정적 자원(오류율에만 넣고 5xx 비율·p95에는 넣지 않음)
 */
export function recordResponse(response, tags, { isPageFailure = false, isStatic = false } = {}) {
  const isError = response.status === 0 || response.status >= HTTP_CLIENT_ERROR_MIN || isPageFailure
  requestErrors.add(isError, tags)
  if (isStatic) return
  if (response.status !== 0 && response.status !== HTTP_TOO_MANY_REQUESTS) {
    serverErrors.add(response.status >= HTTP_SERVER_ERROR_MIN, tags)
  }
  if (isError) return
  okDuration.add(response.timings.duration, tags)
  okRequests.add(1, tags)
}

/**
 * thresholds: 엔드포인트별 성공 응답 p95(전체·단계별), 필수 경로 성공 1건 이상, 5xx 비율, 단계 오류율 초과 시 자동 중단.
 * 자동 중단은 단계마다 따로 판정한다(앞 단계의 정상 표본에 뒤 단계 오류가 묻히지 않게). 그 단계 시작 뒤 일정 시간이 지나야
 * 판정해 첫 몇 건으로 멈추지 않는다. extraRates는 표에만 싣는 비율이다
 */
export function buildThresholds(plan, endpoints, extraRates = []) {
  const thresholds = {
    request_errors: [`rate<${ABORT_ERROR_RATE}`],
    server_errors: [`rate<${SERVER_ERROR_RATE_MAX}`],
  }
  for (const [endpoint, p95Ms] of Object.entries(endpoints)) {
    thresholds[`ok_duration{endpoint:${endpoint}}`] = [`p(95)<${p95Ms}`]
    thresholds[`ok_requests{endpoint:${endpoint}}`] = ['count>0']
  }
  const abortDelaySeconds = Math.min(ABORT_DELAY_SECONDS, plan.seconds / HALF)
  plan.vus.forEach((stage, index) => {
    for (const [endpoint, p95Ms] of Object.entries(endpoints)) {
      thresholds[`ok_duration{endpoint:${endpoint},stage:${stage}}`] = [`p(95)<${p95Ms}`]
    }
    thresholds[`request_errors{stage:${stage}}`] = [
      {
        threshold: `rate<${ABORT_ERROR_RATE}`,
        abortOnFail: true,
        delayAbortEval: `${index * plan.seconds + abortDelaySeconds}s`,
      },
    ]
    thresholds[`server_errors{stage:${stage}}`] = [`rate<${SERVER_ERROR_RATE_MAX}`]
    for (const name of extraRates) thresholds[`${name}{stage:${stage}}`] = ['rate>=0']
  })
  return thresholds
}

/** handleSummary 결과: 단계별 표를 stdout에, SUMMARY_JSON이 있으면 k6 원본 요약을 그 파일에(저장소 밖 경로) */
export function buildSummary(data, { title, plan, endpoints, extraRates = [] }) {
  const lines = [
    `\n== ${title} — 사용자 체감(k6 외부 측정, SLO 판정은 Grafana 공개 api 패널) ==`,
    '단계(동시 사용자) | 엔드포인트 | 성공 표본 | p95(ms) | 기준 | 판정',
  ]
  for (const stage of plan.vus) {
    for (const [endpoint, p95Ms] of Object.entries(endpoints)) {
      const metric = data.metrics[`ok_duration{endpoint:${endpoint},stage:${stage}}`]
      const count = metric === undefined ? 0 : metric.values.count
      lines.push(
        `${stage} | ${endpoint} | ${count} | ${formatP95(metric, count)} | <${p95Ms} | ${formatVerdict(metric, count)}`,
      )
    }
  }
  lines.push(
    '',
    `단계(동시 사용자) | 오류율 | 5xx 비율(429 제외)${extraRates.map((name) => ` | ${name}`).join('')}`,
  )
  for (const stage of plan.vus) {
    const rates = ['request_errors', 'server_errors', ...extraRates].map((name) =>
      formatRate(data.metrics[`${name}{stage:${stage}}`]),
    )
    lines.push(`${stage} | ${rates.join(' | ')}`)
  }
  lines.push('', toVerdictLine(data, endpoints))
  if (data.state.testRunDurationMs < plan.vus.length * plan.seconds * MS_PER_SECOND) {
    lines.push(
      '계획한 단계를 다 돌기 전에 끝났습니다(단계 오류율 자동 중단 또는 Ctrl+C). — 는 측정하지 못한 칸입니다',
    )
  }
  lines.push('')
  const output = { stdout: lines.join('\n') }
  if (__ENV.SUMMARY_JSON) output[__ENV.SUMMARY_JSON] = JSON.stringify(data, null, 2)
  return output
}

/** 필수 경로에 성공 표본이 없으면 판정 불가, 아니면 넘은 기준 목록 */
function toVerdictLine(data, endpoints) {
  const unmeasured = Object.keys(endpoints).filter(
    (endpoint) => (data.metrics[`ok_requests{endpoint:${endpoint}}`]?.values.count ?? 0) === 0,
  )
  if (unmeasured.length > 0) {
    return `판정 불가: 성공 표본이 0건인 경로 — ${unmeasured.join(', ')} (종료 코드 99)`
  }
  const failed = Object.entries(data.metrics)
    .filter(([, metric]) => Object.values(metric.thresholds ?? {}).some((result) => !result.ok))
    .map(([name]) => name)
  return failed.length === 0 ? '판정: 모든 기준 통과' : `판정: 기준 초과 — ${failed.join(', ')}`
}

function formatP95(metric, count) {
  return count === 0 ? NOT_MEASURED : metric.values['p(95)'].toFixed(0)
}

function formatVerdict(metric, count) {
  if (count === 0) return NOT_MEASURED
  return Object.values(metric.thresholds).every((result) => result.ok) ? '통과' : '초과'
}

/** 분모가 0이면(그 단계에 표본이 없으면) — */
function formatRate(metric) {
  if (metric === undefined || metric.values.passes + metric.values.fails === 0) return NOT_MEASURED
  return `${(metric.values.rate * PERCENT).toFixed(2)}%`
}
