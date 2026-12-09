// 워커 lease 클라이언트(JobApiClient): 로컬 가짜 api(listen(0, '127.0.0.1'))로 상태 코드별 결과, Bearer 헤더,
// 계약과 같은 요청 본문, 시간 초과·네트워크 오류 → unavailable, 계약 위반·예상 밖 상태 → 오류, 토큰 미노출을 확인한다.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  type ClaimGranted,
  claimRequestSchema,
  heartbeatRequestSchema,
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
import { SYNTH_TOKEN } from '../../support/worker-env.js'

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

/** 가짜 api가 받은 요청 */
interface Received {
  method: string
  url: string
  headers: IncomingMessage['headers']
  body: unknown
}

/** 응답 지시: 상태·본문(객체는 JSON), 또는 응답하지 않음·헤더만 보내고 멈춤·연결 끊기 */
type Reply =
  | { status: number; body?: unknown; headers?: Record<string, string> }
  | 'hang'
  | 'hang-body'
  | 'destroy'

let server: Server
let baseUrl: string
let reply: (request: Received) => Reply
let received: Received[]
/** 멈춘 응답(시험 끝에 정리) */
const pending = new Set<ServerResponse>()

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const request: Received = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: text === '' ? undefined : JSON.parse(text),
      }
      received.push(request)
      const answer = reply(request)
      if (answer === 'destroy') {
        req.socket.destroy()
        return
      }
      if (answer === 'hang') {
        pending.add(res)
        return
      }
      if (answer === 'hang-body') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.write('{"jobKey":')
        pending.add(res)
        return
      }
      const body =
        answer.body === undefined
          ? ''
          : typeof answer.body === 'string'
            ? answer.body
            : JSON.stringify(answer.body)
      res.writeHead(answer.status, { 'content-type': 'application/json', ...answer.headers })
      res.end(body)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

let warnings: string[]

beforeEach(() => {
  received = []
  reply = () => ({ status: 500 })
  warnings = []
  vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
    warnings.push(String(message))
  })
})

afterEach(() => {
  for (const res of pending) res.destroy()
  pending.clear()
  vi.restoreAllMocks()
})

const config = (overrides: Partial<WorkerConfig['api']> = {}): WorkerConfig => ({
  api: { url: baseUrl, token: SYNTH_TOKEN, timeoutMs: TIMEOUT_MS, ...overrides },
  redis: { url: 'redis://127.0.0.1:1' },
  scratchRoot: '/synth/aitube-worker/scratch',
})
const client = (overrides: Partial<WorkerConfig['api']> = {}) => new JobApiClient(config(overrides))

/** 던진 오류를 돌려준다(없으면 시험 실패) */
async function rejected(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    return error as Error
  }
  throw new Error('오류가 나지 않았습니다.')
}

/** 비밀(워커 토큰·lease 토큰)이 문자열에 없다 */
function expectNoSecrets(...texts: string[]) {
  for (const text of texts) {
    expect(text).not.toContain(SYNTH_TOKEN)
    expect(text).not.toContain(LEASE_TOKEN)
  }
}

describe('claim 요청(JobApiClient.claim)', () => {
  it('POST /internal/jobs/<jobKey>/claim에 Bearer 워커 토큰과 계약(claimRequestSchema) 그대로의 본문을 보낸다', async () => {
    reply = () => ({ status: 200, body: granted })
    await expect(client().claim(JOB_KEY, 2)).resolves.toEqual({
      outcome: 'granted',
      lease: granted,
    })

    expect(received).toHaveLength(1)
    const [request] = received
    expect(request.method).toBe('POST')
    expect(request.url).toBe(`/internal/jobs/${JOB_KEY}/claim`)
    expect(request.headers.authorization).toBe(`Bearer ${SYNTH_TOKEN}`)
    expect(request.headers['content-type']).toBe('application/json')
    expect(claimRequestSchema.parse(request.body)).toEqual(request.body)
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
    }
    reply = () => ({ status: 200, body: summarizeGranted })
    const result = await client({ url: `${baseUrl}base` }).claim(jobKey, 2)

    expect(result).toEqual({ outcome: 'granted', lease: summarizeGranted })
    const path = received[0].url
    expect(path).toBe(`/base/internal/jobs/${encodeURIComponent(jobKey)}/claim`)
    expect(decodeURIComponent(path.split('/')[4])).toBe(jobKey)
  })

  it.each([
    [409, { reason: 'superseded' }, { outcome: 'superseded' }],
    [
      423,
      { reason: 'lease-active', retryAt: '2026-12-09T00:02:00.000Z' },
      { outcome: 'lease-active', retryAt: '2026-12-09T00:02:00.000Z' },
    ],
    [404, { reason: 'not-found' }, { outcome: 'not-found' }],
    [
      401,
      { message: '워커 인증이 필요합니다.', error: 'Unauthorized', statusCode: 401 },
      { outcome: 'unauthorized' },
    ],
    [429, undefined, { outcome: 'unavailable', cause: 'status', status: 429 }],
    [
      500,
      { message: 'Internal server error' },
      { outcome: 'unavailable', cause: 'status', status: 500 },
    ],
    [503, 'Service Unavailable', { outcome: 'unavailable', cause: 'status', status: 503 }],
  ])('상태 %i는 결과 %j로 바꾼다', async (status, body, expected) => {
    reply = () => ({ status, body })
    await expect(client().claim(JOB_KEY, 2)).resolves.toEqual(expected)
  })
})

describe('heartbeat 요청(JobApiClient.heartbeat)', () => {
  it('POST …/heartbeat에 Bearer 헤더와 계약(heartbeatRequestSchema) 그대로 세대·epoch·lease 토큰만 보낸다', async () => {
    reply = () => ({
      status: 200,
      body: { leaseExpiresAt: '2026-12-09T00:02:00.000Z', deadlineAt: granted.deadlineAt },
    })
    // claim에서 받은 lease 전체를 넘겨도 계약 필드만 보낸다
    await expect(client().heartbeat(JOB_KEY, granted)).resolves.toEqual({
      outcome: 'extended',
      leaseExpiresAt: '2026-12-09T00:02:00.000Z',
      deadlineAt: granted.deadlineAt,
    })

    const [request] = received
    expect(request.method).toBe('POST')
    expect(request.url).toBe(`/internal/jobs/${JOB_KEY}/heartbeat`)
    expect(request.headers.authorization).toBe(`Bearer ${SYNTH_TOKEN}`)
    expect(heartbeatRequestSchema.parse(request.body)).toEqual(request.body)
    expect(request.body).toEqual(lease)
  })

  it.each([
    [409, { reason: 'lease-lost' }, { outcome: 'lease-lost' }],
    [404, { reason: 'not-found' }, { outcome: 'not-found' }],
    [401, { message: '워커 인증이 필요합니다.' }, { outcome: 'unauthorized' }],
    [429, undefined, { outcome: 'unavailable', cause: 'status', status: 429 }],
    [502, undefined, { outcome: 'unavailable', cause: 'status', status: 502 }],
  ])('상태 %i는 결과 %j로 바꾼다', async (status, body, expected) => {
    reply = () => ({ status, body })
    await expect(client().heartbeat(JOB_KEY, lease)).resolves.toEqual(expected)
  })
})

describe('시간 초과·네트워크 오류는 unavailable(재시도하지 않음)', () => {
  it('api가 응답하지 않으면 WORKER_API_TIMEOUT_MS 뒤 unavailable(timeout)이고 요청은 한 번뿐이다', async () => {
    reply = () => 'hang'
    const started = performance.now()
    await expect(client().claim(JOB_KEY, 2)).resolves.toEqual({
      outcome: 'unavailable',
      cause: 'timeout',
    })
    expect(performance.now() - started).toBeGreaterThanOrEqual(TIMEOUT_MS - 50)
    expect(received).toHaveLength(1)
  })

  it('헤더만 보내고 본문을 끝내지 않아도 같은 시간 상한에서 unavailable(timeout)이다', async () => {
    reply = () => 'hang-body'
    await expect(client().claim(JOB_KEY, 2)).resolves.toEqual({
      outcome: 'unavailable',
      cause: 'timeout',
    })
    await expect(client().heartbeat(JOB_KEY, lease)).resolves.toEqual({
      outcome: 'unavailable',
      cause: 'timeout',
    })
  })

  it('연결이 끊기면 unavailable(network)이다', async () => {
    reply = () => 'destroy'
    await expect(client().heartbeat(JOB_KEY, lease)).resolves.toEqual({
      outcome: 'unavailable',
      cause: 'network',
    })
    expect(received).toHaveLength(1)
  })

  it('api가 떠 있지 않으면(연결 거부) unavailable(network)이다', async () => {
    const closed = createServer()
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve))
    const port = (closed.address() as AddressInfo).port
    await new Promise<void>((resolve) => closed.close(() => resolve()))
    await expect(client({ url: `http://127.0.0.1:${port}/` }).claim(JOB_KEY, 2)).resolves.toEqual({
      outcome: 'unavailable',
      cause: 'network',
    })
  })
})

describe('계약 위반·예상 밖 상태는 unavailable이 아니라 오류(JobApiError)', () => {
  it.each([
    ['JSON이 아닌 200 본문', { status: 200, body: '<html>ok</html>' }],
    ['필드가 빠진 200 본문', { status: 200, body: { ...granted, leaseToken: undefined } }],
    ['계약에 없는 필드가 있는 200 본문', { status: 200, body: { ...granted, extra: true } }],
    [
      '요청과 다른 jobKey의 lease',
      { status: 200, body: { ...granted, jobKey: 'transcribe-Other_vid-1-large-v3' } },
    ],
    ['요청과 다른 세대의 lease', { status: 200, body: { ...granted, generation: 3 } }],
    ['claim에 lease-lost 409', { status: 409, body: { reason: 'lease-lost' } }],
    ['retryAt 없는 423', { status: 423, body: { reason: 'lease-active' } }],
    [
      '계약 형태가 아닌 404(라우트 없음)',
      { status: 404, body: { message: 'Cannot POST', statusCode: 404 } },
    ],
    ['400', { status: 400, body: { message: ['generation must be an integer'] } }],
    ['204', { status: 204 }],
    ['403', { status: 403, body: { message: 'Forbidden' } }],
  ] as const)('claim: %s', async (_label, answer) => {
    reply = () => answer
    const error = await rejected(client().claim(JOB_KEY, 2))
    expect(error).toBeInstanceOf(JobApiError)
    expect(error.message).toContain(`job=${JOB_KEY}`)
    expect(error.message).toContain(`상태 ${answer.status}`)
    expectNoSecrets(error.message, String(error.stack))
    expect(received).toHaveLength(1)
  })

  it.each([
    [
      '계약에 없는 필드가 있는 200 본문',
      {
        status: 200,
        body: {
          leaseExpiresAt: granted.leaseExpiresAt,
          deadlineAt: granted.deadlineAt,
          leaseToken: LEASE_TOKEN,
        },
      },
    ],
    [
      '시각 형식이 아닌 200 본문',
      { status: 200, body: { leaseExpiresAt: 'soon', deadlineAt: granted.deadlineAt } },
    ],
    ['heartbeat에 superseded 409', { status: 409, body: { reason: 'superseded' } }],
    [
      'heartbeat에 423',
      { status: 423, body: { reason: 'lease-active', retryAt: granted.deadlineAt } },
    ],
    ['422', { status: 422, body: { reason: 'digest-mismatch' } }],
  ] as const)('heartbeat: %s', async (_label, answer) => {
    reply = () => answer
    const error = await rejected(client().heartbeat(JOB_KEY, lease))
    expect(error).toBeInstanceOf(JobApiError)
    expect(error.message).toContain(`상태 ${answer.status}`)
    expectNoSecrets(error.message, String(error.stack))
  })

  it('리다이렉트(3xx)는 따라가지 않고 오류다(Bearer 토큰이 다른 곳으로 가지 않는다)', async () => {
    reply = (request) =>
      request.url.startsWith('/moved')
        ? { status: 200, body: granted }
        : { status: 307, headers: { location: `${baseUrl}moved` } }
    const error = await rejected(client().claim(JOB_KEY, 2))
    expect(error).toBeInstanceOf(JobApiError)
    expect(error.message).toContain('상태 307')
    expect(received.map((request) => request.url)).toEqual([`/internal/jobs/${JOB_KEY}/claim`])
  })

  it('계약과 다른 요청(jobKey 형식·세대·lease 토큰)은 보내지 않고 오류이며 메시지에 lease 토큰이 없다', async () => {
    const badToken = `${LEASE_TOKEN}A`
    const errors = [
      await rejected(client().claim('transcribe:bad key', 2)),
      await rejected(client().claim(JOB_KEY, 0)),
      await rejected(client().heartbeat(JOB_KEY, { ...lease, leaseToken: badToken })),
      await rejected(client().heartbeat(JOB_KEY, { ...lease, leaseEpoch: 1.5 })),
    ]
    for (const error of errors) {
      expect(error).toBeInstanceOf(JobApiError)
      expectNoSecrets(error.message)
      expect(error.message).not.toContain(badToken)
    }
    expect(received).toHaveLength(0)
  })
})

/** 본문 취소(response.body.cancel())가 reject되는 합성 응답: 끊긴 스트림을 흉내 낸다 */
function cancelFailingResponse(status: number): Response {
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      throw new Error('합성 본문 취소 실패')
    },
  })
  return new Response(stream, { status, headers: { 'content-type': 'application/json' } })
}

describe('상태 코드를 확인한 뒤 본문 정리가 실패해도 판정은 그대로다', () => {
  it('합성 응답의 본문 취소는 실제로 reject된다(시험 전제)', async () => {
    await expect(cancelFailingResponse(401).body?.cancel()).rejects.toThrow('합성 본문 취소 실패')
  })

  it.each([
    [401, { outcome: 'unauthorized' }],
    [503, { outcome: 'unavailable', cause: 'status', status: 503 }],
    [429, { outcome: 'unavailable', cause: 'status', status: 429 }],
  ])(
    'claim·heartbeat: 상태 %i는 취소 실패와 무관하게 %j이다(network로 바뀌지 않음)',
    async (status, expected) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => cancelFailingResponse(status))
      await expect(client().claim(JOB_KEY, 2)).resolves.toEqual(expected)
      await expect(client().heartbeat(JOB_KEY, lease)).resolves.toEqual(expected)
      expect(warnings.join('\n')).not.toContain('닿지 못함')
    },
  )

  it.each([400, 307, 403])(
    '예상 밖 상태 %i는 취소가 실패해도 unavailable로 숨지 않고 JobApiError다',
    async (status) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => cancelFailingResponse(status))
      for (const call of [client().claim(JOB_KEY, 2), client().heartbeat(JOB_KEY, lease)]) {
        const error = await rejected(call)
        expect(error).toBeInstanceOf(JobApiError)
        expect(error.message).toContain(`상태 ${status}`)
        expectNoSecrets(error.message)
      }
    },
  )
})

describe('토큰 미노출과 모듈 조립', () => {
  it('unauthorized·unavailable 로그에는 동작·jobKey·상태·원인만 있고 워커 토큰·lease 토큰·주소가 없다', async () => {
    const answers: Reply[] = [{ status: 401 }, { status: 503 }, 'destroy', 'hang']
    for (const answer of answers) {
      reply = () => answer
      await client().heartbeat(JOB_KEY, lease)
    }
    expect(warnings).toEqual([
      `heartbeat 인증 거절(401): job=${JOB_KEY}. 워커 토큰 등록을 확인하세요.`,
      `heartbeat api 응답 불가(503): job=${JOB_KEY}`,
      `heartbeat api에 닿지 못함(network): job=${JOB_KEY}`,
      `heartbeat api에 닿지 못함(timeout): job=${JOB_KEY}`,
    ])
    expectNoSecrets(...warnings)
    for (const line of warnings) expect(line).not.toContain('127.0.0.1')
  })

  it('JobModule은 WORKER_CONFIG로 JobApiClient를 조립하고 조립 중 api에 요청하지 않는다', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [JobModule] })
      .overrideProvider(WORKER_CONFIG)
      .useValue(config())
      .compile()
    reply = () => ({ status: 409, body: { reason: 'superseded' } })
    expect(received).toHaveLength(0)
    await expect(moduleRef.get(JobApiClient).claim(JOB_KEY, 2)).resolves.toEqual({
      outcome: 'superseded',
    })
    await moduleRef.close()
  })
})
