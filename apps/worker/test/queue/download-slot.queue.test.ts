// 워커 전체 다운로드 슬롯(DownloadSlotClient) 통합 시험(실제 Redis). npm run verify:queue가 격리 Redis를 띄우고 AITUBE_TEST_REDIS_URL을 넘겨 실행한다.
// 클라이언트 하나가 워커 하나다: 경합(한 소유자만), 놓은 뒤 연속 다운로드 간격, 잡은 동안 만료 갱신, 소유자 확인 해제,
// 죽은 워커의 슬롯이 만료로 풀림을 본다.
import { Logger } from '@nestjs/common'
import { Redis } from 'ioredis'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerConfig } from '../../src/common/config/worker-config.js'
import {
  DOWNLOAD_SLOT_GAP_MARKER,
  DownloadSlotClient,
  type DownloadSlotHold,
  RELEASE_WITH_GAP_IF_OWNER_SCRIPT,
  RENEW_IF_OWNER_SCRIPT,
} from '../../src/modules/job/client/download-slot.client.js'
import {
  SYNTH_AUDIO_CACHE_DIR,
  SYNTH_DOWNLOAD_SLOT,
  SYNTH_LIVENESS_OFF,
  SYNTH_SUMMARY_CONTEXT_LENGTH,
  SYNTH_TOKEN,
  SYNTH_WHISPER_MODELS_DIR,
} from '../support/worker-env.js'

const testRedisUrl = process.env.AITUBE_TEST_REDIS_URL
if (!testRedisUrl) {
  throw new Error(
    'AITUBE_TEST_REDIS_URL이 없습니다. 워커 큐 시험은 npm run verify:queue로 실행하세요.',
  )
}

const KEY = SYNTH_DOWNLOAD_SLOT.key
/** 경합에서 뒤 워커가 슬롯을 못 잡는지 지켜보는 시간(재시도 여러 번) */
const CONTENDED_MS = 300
/** 만료(600ms)를 여러 번 넘기는 시간 */
const BEYOND_TTL_MS = SYNTH_DOWNLOAD_SLOT.ttlMs * 3
/** 간격(300ms) 안에서 지켜보는 시간 */
const WITHIN_GAP_MS = SYNTH_DOWNLOAD_SLOT.gapMs / 2

const redis = new Redis(testRedisUrl, { maxRetriesPerRequest: 1 })
let clients: DownloadSlotClient[]
let holds: DownloadSlotHold[]

beforeEach(async () => {
  await redis.flushdb()
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {})
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
  clients = []
  holds = []
})

afterEach(async () => {
  // 시험이 놓지 않은 슬롯의 갱신을 멈춘다(놓기는 여러 번 불러도 된다)
  await Promise.all(holds.map((hold) => hold.release()))
  for (const client of clients) client.onApplicationShutdown()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await redis.flushdb()
  redis.disconnect()
})

describe('다운로드 슬롯: 워커 전체 동시 1건(실제 Redis)', () => {
  it('두 워커가 경합하면 한 워커만 잡고, 그 워커가 놓은 뒤 간격이 지나야 다른 워커가 잡는다', async () => {
    const first = await acquire(createClient(), new AbortController().signal)
    let secondAcquiredAt: number | undefined
    const second = acquire(createClient(), new AbortController().signal).then((hold) => {
      secondAcquiredAt = Date.now()
      return hold
    })

    await sleep(CONTENDED_MS)
    expect(secondAcquiredAt).toBeUndefined()
    await first.release()
    const releasedAt = Date.now()
    await sleep(WITHIN_GAP_MS)
    expect(secondAcquiredAt).toBeUndefined()
    await second
    expect(secondAcquiredAt).toBeGreaterThanOrEqual(releasedAt + SYNTH_DOWNLOAD_SLOT.gapMs - 20)
  })

  it('잡은 동안에는 만료 시간이 지나도 갱신해 다른 워커가 잡지 못하고, 놓으면 간격 표시값이 간격 동안 남는다', async () => {
    const hold = await acquire(createClient(), new AbortController().signal)
    const owner = await redis.get(KEY)

    await sleep(BEYOND_TTL_MS)
    expect(await redis.get(KEY)).toBe(owner)
    await hold.release()
    expect(await redis.get(KEY)).toBe(DOWNLOAD_SLOT_GAP_MARKER)
    const remainingMs = await redis.pttl(KEY)
    expect(remainingMs).toBeGreaterThan(0)
    expect(remainingMs).toBeLessThanOrEqual(SYNTH_DOWNLOAD_SLOT.gapMs)
    await sleep(SYNTH_DOWNLOAD_SLOT.gapMs)
    expect(await redis.exists(KEY)).toBe(0)
  })

  it('놓은 뒤 원 소유자의 늦은 갱신·다시 놓기는 간격을 늘리거나 줄이거나 지우지 않는다', async () => {
    const hold = await acquire(createClient(), new AbortController().signal)
    const owner = (await redis.get(KEY)) as string
    await hold.release()
    const remainingMs = await redis.pttl(KEY)

    // 놓기 직전에 보낸 갱신·해제가 늦게 도착한 경우(소유자 토큰으로 같은 스크립트를 부른다)
    expect(await redis.eval(RENEW_IF_OWNER_SCRIPT, 1, KEY, owner, SYNTH_DOWNLOAD_SLOT.ttlMs)).toBe(
      0,
    )
    expect(
      await redis.eval(
        RELEASE_WITH_GAP_IF_OWNER_SCRIPT,
        1,
        KEY,
        owner,
        DOWNLOAD_SLOT_GAP_MARKER,
        SYNTH_DOWNLOAD_SLOT.gapMs * 10,
      ),
    ).toBe(0)
    await hold.release()
    await hold.discard()

    expect(await redis.get(KEY)).toBe(DOWNLOAD_SLOT_GAP_MARKER)
    const afterMs = await redis.pttl(KEY)
    expect(afterMs).toBeGreaterThan(0)
    expect(afterMs).toBeLessThanOrEqual(remainingMs)
  })

  it('다운로드를 시작하지 않고 놓으면(허가 전에 자식이 끝남) 간격 없이 지워 다른 워커가 바로 잡는다', async () => {
    const hold = await acquire(createClient(), new AbortController().signal)
    await hold.discard()
    expect(await redis.exists(KEY)).toBe(0)

    const startedAt = Date.now()
    await acquire(createClient(), new AbortController().signal)
    expect(Date.now() - startedAt).toBeLessThan(WITHIN_GAP_MS)
  })

  it('만료 뒤 다른 워커가 잡은 슬롯은 앞 소유자가 놓아도 지우지 않는다(소유자 확인 해제)', async () => {
    const hold = await acquire(createClient(), new AbortController().signal)
    // Redis 장애가 만료보다 길어 슬롯이 풀리고 다른 워커가 잡은 상태
    await redis.set(KEY, 'synth-other-worker', 'PX', SYNTH_DOWNLOAD_SLOT.ttlMs)

    await hold.release()
    expect(await redis.get(KEY)).toBe('synth-other-worker')
  })

  it('잡은 워커가 죽으면(연결 끊김·갱신 없음) 만료 뒤 다른 워커가 잡는다', async () => {
    const dead = createClient()
    await acquire(dead, new AbortController().signal)
    dead.onApplicationShutdown()

    const startedAt = Date.now()
    await acquire(createClient(), new AbortController().signal)
    expect(Date.now() - startedAt).toBeLessThan(BEYOND_TTL_MS)
  })

  it('기다리는 중에 멈추면(자식 종료: deadline·종료 신호) 슬롯을 잡지 않고 AbortError로 끝난다', async () => {
    await acquire(createClient(), new AbortController().signal)
    const stop = new AbortController()
    const waiting = createClient().acquire('job=synth-waiting', stop.signal)

    stop.abort()
    await expect(waiting).rejects.toThrow(expect.objectContaining({ name: 'AbortError' }))
  })
})

/** 워커 하나의 슬롯 클라이언트(시험용 짧은 만료·재시도) */
function createClient(): DownloadSlotClient {
  const config: WorkerConfig = {
    api: { url: 'http://127.0.0.1:1/', token: SYNTH_TOKEN, timeoutMs: 1000 },
    redis: { url: testRedisUrl as string },
    queue: { retryDelayMs: 1000 },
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
  const client = new DownloadSlotClient(config)
  clients.push(client)
  return client
}

/** 잡은 슬롯은 시험 뒤 정리하도록 기록한다 */
async function acquire(client: DownloadSlotClient, stop: AbortSignal): Promise<DownloadSlotHold> {
  const hold = await client.acquire('job=synth', stop)
  holds.push(hold)
  return hold
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
