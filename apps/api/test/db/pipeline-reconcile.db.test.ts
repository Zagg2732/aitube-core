// reconciler 저장소 DB 통합 테스트(고아 후보 조회·조건부 복구·세대 상한 FAILED). npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다.
// 실제 AppModule을 실제 PG에 붙이고 판정 시계(LEASE_CLOCK)만 바꾼다. claim·complete·fail은 실제 Service로 부른다(HTTP 배선은 다른 시험이 본다).
// 고아 판정 분기는 test/unit/pipeline/reconcile.test.ts, 실제 BullMQ 상태와 relay 발행은 pipeline-reconcile.queue.test.ts가 본다.
// 합성 영상 ID·워커 ID만 쓴다. 매 테스트 전에 pipeline 테이블을 비운다(vitest.db.config.ts에서 파일 순차 실행).
import { ORPHAN_EXHAUSTED_FAILURE_KIND, resultDigest } from '@aitube/job-contracts'
import { Test, type TestingModule } from '@nestjs/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { LEASE_CLOCK } from '../../src/modules/pipeline/domain/lease.js'
import {
  PipelineCompletionService,
  PipelineFailureService,
  PipelineLeaseService,
  PipelineService,
  PipelineWorkerService,
} from '../../src/modules/pipeline/pipeline.service.js'
import {
  type JobFailureWrite,
  PipelineRepository,
} from '../../src/modules/pipeline/repository/pipeline.repository.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 4 })

// 제출은 updated_at을 DB 시각(NOW())으로 쓰므로 시험 시계는 매 테스트 실제 시각에서 시작해 앞으로만 돌린다
let t0 = Date.now()
let nowMs = t0
const clock = { now: () => new Date(nowMs) }
/** LEASE_TTL_MS 기본값 */
const TTL = 60_000
/** 시험의 고아 기준 시간(설정 RECONCILE_STALE_AFTER_MS 자리) */
const STALE = 30 * 60_000
/** 제출(DB NOW()) 뒤 시험 시계를 돌릴 때 두는 여유 */
const MARGIN = 1000
const WORKER = 'worker-a'

let moduleRef: TestingModule
let repository: PipelineRepository

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  try {
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LEASE_CLOCK)
      .useValue(clock)
      .compile()
  } finally {
    vi.unstubAllEnvs()
  }
  repository = moduleRef.get(PipelineRepository, { strict: false })
})

beforeEach(async () => {
  t0 = Date.now()
  nowMs = t0
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers CASCADE')
  await moduleRef.get(PipelineWorkerService).registerWorker(WORKER)
})

afterAll(async () => {
  await moduleRef?.close()
  await pool.end()
})

describe('고아 후보 조회(listOrphanCandidates)', () => {
  it('비종료·lease 무효·기준 시간 경과·미발행 outbox 없음을 모두 충족한 잡만 오래된 순으로 준다', async () => {
    const queued = await submit('Recon_v-q01') // QUEUED, 발행됨
    const running = await submit('Recon_v-r01') // RUNNING, lease 만료 예정
    const failed = await submit('Recon_v-f01') // FAILED(종료)
    await relayAll()
    await submit('Recon_v-p01') // 미발행 outbox(relay가 곧 발행): 어느 시점에도 후보가 아니다
    nowMs = t0 + MARGIN
    const claimedAt = nowMs
    await claim(running)
    const failedLease = await claim(failed)
    await moduleRef.get(PipelineFailureService).failJob(WORKER, failed, {
      generation: 1,
      leaseEpoch: failedLease.leaseEpoch,
      leaseToken: failedLease.leaseToken,
      kind: 'video-unavailable',
      stage: 'fetch-video-info',
    })

    // 아직 lease가 유효하면(만료 시각 > now) RUNNING 잡은 후보가 아니다
    nowMs = claimedAt + TTL - 1
    expect(await listCandidates(nowMs)).toEqual([{ jobKey: queued, generation: 1 }])
    // 만료 시각 = now면 만료다
    nowMs = claimedAt + TTL
    expect(await listCandidates(nowMs)).toEqual([
      { jobKey: queued, generation: 1 },
      { jobKey: running, generation: 1 },
    ])
    // 마지막 변경(claim 시각)이 기준보다 뒤인 잡은 빠진다
    expect(await listCandidates(claimedAt - 1)).toEqual([{ jobKey: queued, generation: 1 }])
  })
})

describe('고아 복구(requeueOrphanJob)', () => {
  it('새 세대 QUEUED·lease 정리·attempt·epoch 유지와 새 세대 outbox 1행을 한 번에 쓴다', async () => {
    const jobKey = await submit('Recon_v-a01')
    await relayAll()
    await claim(jobKey)
    nowMs = t0 + STALE + MARGIN
    const [observed] = await listCandidates(nowMs - STALE)

    expect(await repository.requeueOrphanJob(observed, clock.now())).toBe(2)
    expect(await jobRow(jobKey)).toEqual({
      state: 'QUEUED',
      generation: 2,
      attempt: 1,
      lease_epoch: 1,
      lease_owner: null,
      lease_token_hash: null,
      lease_expires_at: null,
      deadline_at: null,
      updated_at: new Date(nowMs),
    })
    expect(await pendingOutbox(jobKey)).toEqual([2])
  })

  it('관찰 뒤 그사이 claim이 끼면(lease 유효) 쓰지 않는다', async () => {
    const jobKey = await submit('Recon_v-c01')
    await relayAll()
    nowMs = t0 + STALE + MARGIN
    const [observed] = await listCandidates(nowMs - STALE)
    await claim(jobKey)

    expect(await repository.requeueOrphanJob(observed, clock.now())).toBeNull()
    expect(await jobRow(jobKey)).toMatchObject({ state: 'RUNNING', generation: 1 })
    expect(await pendingOutbox(jobKey)).toEqual([])
  })

  it('관찰 뒤 그사이 claim·complete로 잡이 끝나면(COMPLETED) 쓰지 않고, 세대 상한 FAILED도 쓰지 않는다', async () => {
    const jobKey = await submit('Recon_v-d01')
    await relayAll()
    nowMs = t0 + STALE + MARGIN
    const [observed] = await listCandidates(nowMs - STALE)
    const lease = await claim(jobKey)
    const result = transcript()
    await moduleRef.get(PipelineCompletionService).completeJob(WORKER, jobKey, {
      generation: 1,
      leaseEpoch: lease.leaseEpoch,
      leaseToken: lease.leaseToken,
      digest: resultDigest(result),
      result,
    })

    expect(await repository.requeueOrphanJob(observed, clock.now())).toBeNull()
    expect(await repository.failOrphanJob(observed, orphanFailure())).toBe(false)
    expect(await jobRow(jobKey)).toMatchObject({ state: 'COMPLETED', generation: 1 })
    expect(await pendingOutbox(jobKey)).toEqual([])
  })

  it('같은 관찰로 복구 둘이 동시에 돌면 한쪽만 세대를 올리고 outbox도 1행만 쓴다', async () => {
    const jobKey = await submit('Recon_v-e01')
    await relayAll()
    nowMs = t0 + STALE + MARGIN
    const [observed] = await listCandidates(nowMs - STALE)

    const results = await Promise.all([
      repository.requeueOrphanJob(observed, clock.now()),
      repository.requeueOrphanJob(observed, clock.now()),
    ])
    expect(results.sort()).toEqual([2, null])
    expect(await jobRow(jobKey)).toMatchObject({ state: 'QUEUED', generation: 2 })
    expect(await pendingOutbox(jobKey)).toEqual([2])
  })
})

describe('세대 상한(failOrphanJob)', () => {
  it('세대 8의 고아는 FAILED(orphan-exhausted)·lease 정리·attempt 유지로 끝내고 outbox를 쓰지 않으며, 지난 세대 관찰로는 쓰지 않는다', async () => {
    const jobKey = await submit('Recon_v-g01')
    await relayAll()
    await claim(jobKey)
    nowMs = t0 + STALE + MARGIN
    for (let generation = 1; generation < 8; generation += 1) {
      expect(await repository.requeueOrphanJob({ jobKey, generation }, clock.now())).toBe(
        generation + 1,
      )
    }
    await relayAll()

    expect(await repository.failOrphanJob({ jobKey, generation: 7 }, orphanFailure())).toBe(false)
    expect(await repository.failOrphanJob({ jobKey, generation: 8 }, orphanFailure())).toBe(true)
    const row = await pool.query(
      'SELECT state, generation, attempt, lease_owner, lease_token_hash, lease_expires_at, deadline_at, failure_kind, failure_stage, failed_at FROM pipeline.jobs WHERE job_key = $1',
      [jobKey],
    )
    expect(row.rows[0]).toEqual({
      state: 'FAILED',
      generation: 8,
      attempt: 1,
      lease_owner: null,
      lease_token_hash: null,
      lease_expires_at: null,
      deadline_at: null,
      failure_kind: ORPHAN_EXHAUSTED_FAILURE_KIND,
      failure_stage: null,
      failed_at: new Date(nowMs),
    })
    expect(await pendingOutbox(jobKey)).toEqual([])
    // 운영자 재시도는 상한 없이 새 세대로 되돌린다
    expect(await moduleRef.get(PipelineFailureService).retryFailedJob(jobKey)).toBe(9)
  })
})

/** 전사 잡을 제출하고 job_key를 돌려준다 */
async function submit(videoId: string): Promise<string> {
  const { jobKey } = await moduleRef
    .get(PipelineService)
    .submitJob({ videoId, whisperModel: 'large-v3' })
  return jobKey
}

/** 미발행 outbox를 모두 발행된 것으로 기록한다(실제 발행은 queue 시험이 본다) */
async function relayAll(): Promise<void> {
  await repository.relayPendingOutbox(100, async () => {})
}

function claim(jobKey: string) {
  return moduleRef.get(PipelineLeaseService).claimJob(WORKER, jobKey, { generation: 1 })
}

function listCandidates(staleBefore: number) {
  return repository.listOrphanCandidates(clock.now(), new Date(staleBefore))
}

function orphanFailure(): JobFailureWrite {
  return { failureKind: ORPHAN_EXHAUSTED_FAILURE_KIND, failureStage: null, at: clock.now() }
}

async function jobRow(jobKey: string) {
  return (
    await pool.query(
      'SELECT state, generation, attempt, lease_epoch, lease_owner, lease_token_hash, lease_expires_at, deadline_at, updated_at FROM pipeline.jobs WHERE job_key = $1',
      [jobKey],
    )
  ).rows[0]
}

/** 그 잡의 미발행 outbox 세대 */
async function pendingOutbox(jobKey: string): Promise<number[]> {
  return (
    await pool.query<{ generation: number }>(
      'SELECT generation FROM pipeline.dispatch_outbox WHERE job_key = $1 AND relayed_at IS NULL ORDER BY id',
      [jobKey],
    )
  ).rows.map((row) => row.generation)
}

function transcript() {
  return {
    source: 'whisper',
    model: 'large-v3',
    language: 'ko',
    segments: [{ start: 0, end: 1.5, text: '합성 문장 0' }],
  }
}
