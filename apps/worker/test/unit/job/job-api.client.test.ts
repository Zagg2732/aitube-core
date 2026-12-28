// 워커 내부 API 클라이언트(JobApiClient): 로컬 가짜 api(listen(0, '127.0.0.1'))로 요청 형태, 상태 코드별 결과,
// 시간 초과·네트워크 오류 → unavailable, 계약 위반·예상 밖 상태 → 오류, 토큰 미노출을 확인한다.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  type ClaimGranted,
  type CompleteRequest,
  type FailRequest,
  summarizeJobKey,
  transcribeJobKey,
} from '@aitube/job-contracts'
import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerConfig } from '../../../src/common/config/worker-config.js'
import { WORKER_CONFIG } from '../../../src/common/config/worker-config.module.js'
import { JobApiClient, JobApiError } from '../../../src/modules/job/client/job-api.client.js'
import { JobModule } from '../../../src/modules/job/job.module.js'
import {
  SYNTH_AUDIO_CACHE_DIR,
  SYNTH_DOWNLOAD_SLOT,
  SYNTH_LIVENESS_OFF,
  SYNTH_SUMMARY_CONTEXT_LENGTH,
  SYNTH_TOKEN,
  SYNTH_WHISPER_MODELS_DIR,
} from '../../support/worker-env.js'

/** 가짜 api가 받은 요청 */
interface Received {
  method: string
  url: string
  headers: IncomingMessage['headers']
  body: unknown
}

/** 응답 지시: 상태·본문(문자열은 그대로, 객체는 JSON), 또는 응답하지 않음·헤더만 보내고 멈춤·연결 끊기 */
type Reply =
  | { status: number; body?: unknown; headers?: Record<string, string> }
  | 'hang'
  | 'hang-body'
  | 'destroy'

type ReplyFor = (request: Received) => Reply

/** 합성 lease 토큰(43자 base64url): 로그·오류에 나오면 안 된다 */
const LEASE_TOKEN = 'synthLeaseToken_0123456789-abcdefghijABCDEF'
/** 짧은 요청 시간 상한(시험 전용, 설정 하한 1000ms는 env 값 규칙이다) */
const TIMEOUT_MS = 300

const transcribeParams = { videoId: 'Synth_vid-1', whisperModel: 'large-v3' }
const JOB_KEY = transcribeJobKey(transcribeParams)

const granted: ClaimGranted = {
  jobKey: JOB_KEY,
  generation: 2,
  leaseEpoch: 3,
  leaseToken: LEASE_TOKEN,
  leaseExpiresAt: '2026-12-09T00:01:00.000Z',
  deadlineAt: '2026-12-09T00:30:00.000Z',
  kind: 'transcribe',
  videoId: transcribeParams.videoId,
  params: transcribeParams,
}
const lease = { generation: 2, leaseEpoch: 3, leaseToken: LEASE_TOKEN }
const completeRequest: CompleteRequest = {
  ...lease,
  digest: 'a'.repeat(64),
  result: { source: 'whisper', model: 'large-v3', language: 'ko', segments: [] },
}
const failRequest: FailRequest = { ...lease, kind: 'live-stream', stage: 'fetch-video-info' }
const receipt = {
  jobKey: JOB_KEY,
  generation: 2,
  leaseEpoch: 3,
  digest: completeRequest.digest,
  revisionId: 7,
  completedAt: '2026-12-10T00:00:00.000Z',
}

/** 멈춘 응답(시험 끝에 정리) */
const pending = new Set<ServerResponse>()

let server: Server
let baseUrl: string
let reply: ReplyFor
let received: Received[]
let warnings: string[]

beforeAll(async () => {
  server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = []
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
    incoming.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const request: Received = {
        method: incoming.method ?? '',
        url: incoming.url ?? '',
        headers: incoming.headers,
        body: text === '' ? undefined : JSON.parse(text),
      }
      received.push(request)
      sendReply(incoming, outgoing, reply(request))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

beforeEach(() => {
  received = []
  reply = () => ({ status: 500 })
  warnings = []
  vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
    warnings.push(String(message))
  })
})

afterEach(() => {
  for (const outgoing of pending) outgoing.destroy()
  pending.clear()
  vi.restoreAllMocks()
})

describe('claim 요청(JobApiClient.claim)', () => {
  it('POST /internal/jobs/<jobKey>/claim에 Bearer 워커 토큰과 세대만 담은 본문을 보낸다', async () => {
    reply = () => ({ status: 200, body: granted })
    await expect(createClient().claim(JOB_KEY, 2)).resolves.toEqual({
      outcome: 'granted',
      lease: granted,
    })

    expect(received).toHaveLength(1)
    const [request] = received
    expect(request.method).toBe('POST')
    expect(request.url).toBe(`/internal/jobs/${JOB_KEY}/claim`)
    expect(request.headers.authorization).toBe(`Bearer ${SYNTH_TOKEN}`)
    expect(request.headers['content-type']).toBe('application/json')
    expect(request.body).toEqual({ generation: 2 })
  })

  it('기준 URL의 경로 접두사를 유지하고, jobKey는 경로 한 칸으로 인코딩한다(요약 키의 %도 그대로 복원)', async () => {
    const jobKey = summarizeJobKey({ ...transcribeParams, summaryModel: 'synth/model:1' })
    const summarizeGranted = {
      ...granted,
      jobKey,
      kind: 'summarize',
      params: {
        videoId: transcribeParams.videoId,
        transcriptJobKey: JOB_KEY,
        summaryModel: 'synth/model:1',
      },
      input: { title: '', segments: [] },
    }
    reply = () => ({ status: 200, body: summarizeGranted })
    const result = await createClient({ url: `${baseUrl}base` }).claim(jobKey, 2)

    expect(result).toEqual({ outcome: 'granted', lease: summarizeGranted })
    const requestPath = received[0].url
    expect(requestPath).toBe(`/base/internal/jobs/${encodeURIComponent(jobKey)}/claim`)
    expect(decodeURIComponent(requestPath.split('/')[4])).toBe(jobKey)
  })

  it.each([
    [409, { reason: 'superseded' }, { outcome: 'superseded' }],
    [
      423,
      { reason: 'lease-active', retryAt: '2026-12-09T00:02:00.000Z' },
      { outcome: 'lease-active', retryAt: '2026-12-09T00:02:00.000Z' },
    ],
    [404, { reason: 'not-found' }, { outcome: 'not-found' }],
    // 410은 claim에만 있는 상태라 본문을 읽는 상태에 더했다
    [410, { reason: 'failed' }, { outcome: 'failed' }],
    [401, { message: '워커 인증이 필요합니다.' }, { outcome: 'unauthorized' }],
    [429, undefined, { outcome: 'unavailable', cause: 'status', status: 429 }],
    [
      500,
      { message: 'Internal server error' },
      { outcome: 'unavailable', cause: 'status', status: 500 },
    ],
  ])('상태 %i는 결과 %j로 바꾼다', async (status, body, expected) => {
    reply = () => ({ status, body })
    await expect(createClient().claim(JOB_KEY, 2)).resolves.toEqual(expected)
  })
})

describe('heartbeat 요청(JobApiClient.heartbeat)', () => {
  it('POST …/heartbeat에 claim에서 받은 lease 전체를 넘겨도 세대·epoch·lease 토큰만 보낸다', async () => {
    reply = () => ({
      status: 200,
      body: { leaseExpiresAt: '2026-12-09T00:02:00.000Z', deadlineAt: granted.deadlineAt },
    })
    await expect(createClient().heartbeat(JOB_KEY, granted)).resolves.toEqual({
      outcome: 'extended',
      leaseExpiresAt: '2026-12-09T00:02:00.000Z',
      deadlineAt: granted.deadlineAt,
    })

    const [request] = received
    expect(request.method).toBe('POST')
    expect(request.url).toBe(`/internal/jobs/${JOB_KEY}/heartbeat`)
    expect(request.headers.authorization).toBe(`Bearer ${SYNTH_TOKEN}`)
    expect(request.body).toEqual(lease)
  })

  it.each([
    [409, { reason: 'lease-lost' }, { outcome: 'lease-lost' }],
    [404, { reason: 'not-found' }, { outcome: 'not-found' }],
  ])('상태 %i는 결과 %j로 바꾼다', async (status, body, expected) => {
    reply = () => ({ status, body })
    await expect(createClient().heartbeat(JOB_KEY, lease)).resolves.toEqual(expected)
  })
})

describe('complete 요청(JobApiClient.complete)', () => {
  it('POST …/complete에 세대·epoch·lease 토큰·digest·result를 보내고 200 영수증을 돌려준다', async () => {
    reply = () => ({ status: 200, body: receipt })
    await expect(createClient().complete(JOB_KEY, completeRequest)).resolves.toEqual({
      outcome: 'completed',
      receipt,
    })

    const [request] = received
    expect(request.url).toBe(`/internal/jobs/${JOB_KEY}/complete`)
    expect(request.headers.authorization).toBe(`Bearer ${SYNTH_TOKEN}`)
    expect(request.body).toEqual(completeRequest)
  })

  it.each([
    [409, 'digest-mismatch'],
    // 422는 claim·heartbeat에 없는 상태라 본문을 읽는 상태에 더했다
    [422, 'digest-invalid'],
  ])('상태 %i의 계약 거절 사유 %s는 rejected로 바꾼다', async (status, reason) => {
    reply = () => ({ status, body: { reason } })
    await expect(createClient().complete(JOB_KEY, completeRequest)).resolves.toEqual({
      outcome: 'rejected',
      reason,
    })
  })

  it('영수증 형태가 아닌 200 본문은 오류다', async () => {
    reply = () => ({ status: 200, body: { ...receipt, revisionId: undefined } })
    const error = await catchRejection(createClient().complete(JOB_KEY, completeRequest))
    expect(error).toBeInstanceOf(JobApiError)
    expect(error.message).toContain('complete 응답이 계약과 다릅니다')
  })
})

describe('fail 요청(JobApiClient.fail)', () => {
  it('POST …/fail에 세대·epoch·lease 토큰·kind·단계를 보내고 200 기록 응답을 돌려준다', async () => {
    const recorded = {
      jobKey: JOB_KEY,
      generation: 2,
      leaseEpoch: 3,
      kind: failRequest.kind,
      stage: failRequest.stage,
      failedAt: '2026-12-10T00:00:00.000Z',
    }
    reply = () => ({ status: 200, body: recorded })
    await expect(createClient().fail(JOB_KEY, failRequest)).resolves.toEqual({
      outcome: 'recorded',
      receipt: recorded,
    })

    const [request] = received
    expect(request.url).toBe(`/internal/jobs/${JOB_KEY}/fail`)
    expect(request.headers.authorization).toBe(`Bearer ${SYNTH_TOKEN}`)
    expect(request.body).toEqual(failRequest)
  })

  it('409 lease-lost는 rejected로 바꾸고, 계약에 없는 사유(superseded 409)는 오류다', async () => {
    reply = () => ({ status: 409, body: { reason: 'lease-lost' } })
    await expect(createClient().fail(JOB_KEY, failRequest)).resolves.toEqual({
      outcome: 'rejected',
      reason: 'lease-lost',
    })

    reply = () => ({ status: 409, body: { reason: 'superseded' } })
    const error = await catchRejection(createClient().fail(JOB_KEY, failRequest))
    expect(error).toBeInstanceOf(JobApiError)
    expect(error.message).toContain('fail 응답이 계약과 다릅니다')
  })
})

describe('시간 초과·네트워크 오류는 unavailable(재시도하지 않음)', () => {
  it('api가 응답하지 않으면 WORKER_API_TIMEOUT_MS 뒤 unavailable(timeout)이고 요청은 한 번뿐이다', async () => {
    reply = () => 'hang'
    const started = performance.now()
    await expect(createClient().claim(JOB_KEY, 2)).resolves.toEqual({
      outcome: 'unavailable',
      cause: 'timeout',
    })
    expect(performance.now() - started).toBeGreaterThanOrEqual(TIMEOUT_MS - 50)
    expect(received).toHaveLength(1)
  })

  it('헤더만 보내고 본문을 끝내지 않아도 같은 시간 상한에서 unavailable(timeout)이다', async () => {
    reply = () => 'hang-body'
    await expect(createClient().claim(JOB_KEY, 2)).resolves.toEqual({
      outcome: 'unavailable',
      cause: 'timeout',
    })
  })

  it('연결이 끊기면 unavailable(network)이다', async () => {
    reply = () => 'destroy'
    await expect(createClient().heartbeat(JOB_KEY, lease)).resolves.toEqual({
      outcome: 'unavailable',
      cause: 'network',
    })
    expect(received).toHaveLength(1)
  })
})

describe('계약 위반·예상 밖 상태는 unavailable이 아니라 오류(JobApiError)', () => {
  it.each([
    ['JSON이 아닌 200 본문', { status: 200, body: '<html>ok</html>' }],
    ['필드가 빠진 200 본문', { status: 200, body: { ...granted, leaseToken: undefined } }],
    ['요청과 다른 세대의 lease', { status: 200, body: { ...granted, generation: 3 } }],
    ['claim에 lease-lost 409', { status: 409, body: { reason: 'lease-lost' } }],
    ['사유와 상태 코드가 다름(superseded 404)', { status: 404, body: { reason: 'superseded' } }],
    [
      '계약 형태가 아닌 404(라우트 없음)',
      { status: 404, body: { message: 'Cannot POST', statusCode: 404 } },
    ],
    ['400', { status: 400, body: { message: ['generation must be an integer'] } }],
  ] as const)('claim: %s', async (_label, answer) => {
    reply = () => answer
    const error = await catchRejection(createClient().claim(JOB_KEY, 2))
    expect(error).toBeInstanceOf(JobApiError)
    expect(error.message).toContain(`job=${JOB_KEY}`)
    expect(error.message).toContain(`상태 ${answer.status}`)
    expect(received).toHaveLength(1)
  })

  it.each([
    [
      '시각 형식이 아닌 200 본문',
      { status: 200, body: { leaseExpiresAt: 'soon', deadlineAt: granted.deadlineAt } },
    ],
    ['heartbeat에 superseded 409', { status: 409, body: { reason: 'superseded' } }],
  ] as const)('heartbeat: %s', async (_label, answer) => {
    reply = () => answer
    const error = await catchRejection(createClient().heartbeat(JOB_KEY, lease))
    expect(error).toBeInstanceOf(JobApiError)
    expect(error.message).toContain(`상태 ${answer.status}`)
  })

  it('리다이렉트(3xx)는 따라가지 않고 오류다(Bearer 토큰이 다른 곳으로 가지 않는다)', async () => {
    reply = (request) =>
      request.url.startsWith('/moved')
        ? { status: 200, body: granted }
        : { status: 307, headers: { location: `${baseUrl}moved` } }
    const error = await catchRejection(createClient().claim(JOB_KEY, 2))
    expect(error).toBeInstanceOf(JobApiError)
    expect(error.message).toContain('상태 307')
    expect(received.map((request) => request.url)).toEqual([`/internal/jobs/${JOB_KEY}/claim`])
  })
})

describe('토큰 미노출과 모듈 조립', () => {
  it('계약 위반 오류에는 응답 본문의 lease 토큰과 워커 토큰이 없다', async () => {
    reply = () => ({
      status: 200,
      body: {
        leaseExpiresAt: granted.leaseExpiresAt,
        deadlineAt: granted.deadlineAt,
        leaseToken: LEASE_TOKEN,
      },
    })
    const error = await catchRejection(createClient().heartbeat(JOB_KEY, lease))
    expect(error).toBeInstanceOf(JobApiError)
    expectNoSecrets(error.message, String(error.stack))
  })

  it('unauthorized·unavailable 로그에는 jobKey와 상태·원인이 있고 워커 토큰·lease 토큰·주소가 없다', async () => {
    const answers: Reply[] = [{ status: 401 }, { status: 503 }, 'destroy', 'hang']
    for (const answer of answers) {
      reply = () => answer
      await createClient().heartbeat(JOB_KEY, lease)
    }
    expect(warnings).toHaveLength(answers.length)
    for (const [index, code] of ['401', '503', 'network', 'timeout'].entries()) {
      expect(warnings[index]).toContain(`job=${JOB_KEY}`)
      expect(warnings[index]).toContain(code)
    }
    expectNoSecrets(...warnings)
    for (const line of warnings) expect(line).not.toContain('127.0.0.1')
  })

  it('JobModule은 WORKER_CONFIG로 JobApiClient를 조립하고 조립 중 api에 요청하지 않는다', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [JobModule] })
      .overrideProvider(WORKER_CONFIG)
      .useValue(createConfig())
      .compile()
    reply = () => ({ status: 409, body: { reason: 'superseded' } })
    expect(received).toHaveLength(0)
    await expect(moduleRef.get(JobApiClient).claim(JOB_KEY, 2)).resolves.toEqual({
      outcome: 'superseded',
    })
    await moduleRef.close()
  })
})

/** 가짜 api의 응답 지시를 실행한다 */
function sendReply(incoming: IncomingMessage, outgoing: ServerResponse, answer: Reply): void {
  if (answer === 'destroy') {
    incoming.socket.destroy()
    return
  }
  if (answer === 'hang') {
    pending.add(outgoing)
    return
  }
  if (answer === 'hang-body') {
    outgoing.writeHead(200, { 'content-type': 'application/json' })
    outgoing.write('{"jobKey":')
    pending.add(outgoing)
    return
  }
  outgoing.writeHead(answer.status, { 'content-type': 'application/json', ...answer.headers })
  outgoing.end(serializeBody(answer.body))
}

function serializeBody(body: unknown): string {
  if (body === undefined) return ''
  if (typeof body === 'string') return body
  return JSON.stringify(body)
}

function createConfig(overrides: Partial<WorkerConfig['api']> = {}): WorkerConfig {
  return {
    api: { url: baseUrl, token: SYNTH_TOKEN, timeoutMs: TIMEOUT_MS, ...overrides },
    redis: { url: 'redis://127.0.0.1:1' },
    queue: { retryDelayMs: 15_000 },
    child: {
      whisperModelsDir: SYNTH_WHISPER_MODELS_DIR,
      audioCacheDir: SYNTH_AUDIO_CACHE_DIR,
      summaryContextLength: SYNTH_SUMMARY_CONTEXT_LENGTH,
      env: {},
    },
    downloadSlot: SYNTH_DOWNLOAD_SLOT,
    liveness: SYNTH_LIVENESS_OFF,
    scratchRoot: '/synth/aitube-worker/scratch',
  }
}

function createClient(overrides: Partial<WorkerConfig['api']> = {}): JobApiClient {
  return new JobApiClient(createConfig(overrides))
}

/** 던진 오류를 돌려준다(없으면 시험 실패) */
async function catchRejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    return error as Error
  }
  throw new Error('오류가 나지 않았습니다.')
}

/** 비밀(워커 토큰·lease 토큰)이 문자열에 없다 */
function expectNoSecrets(...texts: string[]): void {
  for (const text of texts) {
    expect(text).not.toContain(SYNTH_TOKEN)
    expect(text).not.toContain(LEASE_TOKEN)
  }
}
