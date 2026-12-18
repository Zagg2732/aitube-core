// 워커 complete DB 통합 테스트. npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다.
// 실제 AppModule을 실제 PG에 붙여 HTTP로 호출하고, 판정 시계(LEASE_CLOCK)만 바꾼다. 원자성은 PG 트리거로 중간 실패를 주입해 확인한다.
// 거절 분기는 test/unit/pipeline이 망라하고, 여기서는 잠금·원자성·재전송·제약·후속 잡·outbox와 재전사(세대+1·요약 재생성)를 본다.
// 합성 영상 ID·워커 ID·전사만 쓴다. 매 테스트 전에 pipeline 테이블을 비우고 요약 모델 설정을 기본값으로 되돌린다.
import { createHash } from 'node:crypto'
import {
  type ClaimGranted,
  claimGrantedSchema,
  completeReceiptSchema,
  DEFAULT_SUMMARY_MODEL,
  msToSeconds,
  resultDigest,
  secondsToMs,
} from '@aitube/job-contracts'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { configureBodyParsers } from '../../src/main.js'
import { LEASE_CLOCK } from '../../src/modules/pipeline/domain/lease.js'
import {
  JobRetryError,
  PipelineFailureService,
  PipelineService,
  PipelineSettingsService,
  PipelineWorkerService,
} from '../../src/modules/pipeline/pipeline.service.js'
import {
  type CompletionDecision,
  type CompletionSnapshot,
  type CompletionWrite,
  JobCompletionRepository,
} from '../../src/modules/pipeline/repository/job-completion.repository.js'
import { PipelineSettingsRepository } from '../../src/modules/pipeline/repository/pipeline-settings.repository.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 6 })
const completionRepository = new JobCompletionRepository(drizzle(pool))

const t0 = Date.parse('2026-12-09T00:00:00.000Z')
let nowMs = t0
const clock = { now: () => new Date(nowMs) }
const TTL = 60_000
const DEADLINE = 30 * 60_000

let app: NestExpressApplication
let baseUrl: string
let tokenA: string
let tokenB: string
const videoId = 'Complete_v1'
const jobKey = `transcribe-${videoId}-large-v3`
const summarizeKey = `summarize-${videoId}-large-v3--gemma4%3A12b`
const classifyKey = `classify-${videoId}-gemma4%3A12b`

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LEASE_CLOCK)
      .useValue(clock)
      .compile()
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false })
  } finally {
    vi.unstubAllEnvs()
  }
  configureBodyParsers(app)
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(async () => {
  nowMs = t0
  await pool.query('DROP TRIGGER IF EXISTS fail_injection ON pipeline.dispatch_outbox')
  await pool.query('DROP TRIGGER IF EXISTS fail_injection ON pipeline.completion_receipts')
  await pool.query(
    'TRUNCATE pipeline.completion_receipts, pipeline.transcript_revisions, pipeline.summary_revisions, pipeline.classification_revisions, pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers',
  )
  await pool.query('UPDATE pipeline.pipeline_settings SET summary_model = $1', [
    DEFAULT_SUMMARY_MODEL,
  ])
  const workers = app.get(PipelineWorkerService)
  tokenA = await workers.registerWorker('worker-a')
  tokenB = await workers.registerWorker('worker-b')
  await app.get(PipelineService).submitJob({ videoId, whisperModel: 'large-v3' })
})

afterAll(async () => {
  await pool.query('DROP TRIGGER IF EXISTS fail_injection ON pipeline.dispatch_outbox')
  await pool.query('DROP TRIGGER IF EXISTS fail_injection ON pipeline.completion_receipts')
  await pool.query('DROP FUNCTION IF EXISTS pipeline.fail_injection()')
  await app?.close()
  await pool.end()
})

describe('마이그레이션 0006 시드', () => {
  it('설정 단일 행에 기본 요약 모델(gemma4:12b)이 있고, 두 번째 행·잘못된 모델은 CHECK가 거절한다', async () => {
    await pool.query('UPDATE pipeline.pipeline_settings SET summary_model = $1', ['gemma4:12b'])
    const rows = await pool.query('SELECT id, summary_model FROM pipeline.pipeline_settings')
    expect(rows.rows).toEqual([{ id: 1, summary_model: DEFAULT_SUMMARY_MODEL }])
    await expect(
      pool.query("INSERT INTO pipeline.pipeline_settings (id, summary_model) VALUES (2, 'x')"),
    ).rejects.toMatchObject({ code: '23514' })
    // 문자 집합, 연속 구분자, 길이 64, 인코딩 뒤 길이 112(`:`는 %3A)
    for (const invalid of ['gemma 4', 'gemma4::12b', 'a'.repeat(65), `a${':a'.repeat(31)}`]) {
      await expect(
        pool.query('UPDATE pipeline.pipeline_settings SET summary_model = $1', [invalid]),
      ).rejects.toMatchObject({ code: '23514' })
    }
  })
})

describe('정상 complete', () => {
  it('리비전·영수증·COMPLETED·후속 summarize 잡·outbox가 한 번에 생긴다', async () => {
    const lease = await claim(tokenA)
    nowMs = t0 + 5_000
    const response = await complete(tokenA, lease)
    expect(response.status).toBe(200)
    const receipt = completeReceiptSchema.parse(await response.json())
    expect(receipt).toMatchObject({
      jobKey,
      generation: 1,
      leaseEpoch: 1,
      digest: resultDigest(transcript()),
      completedAt: '2026-12-09T00:00:05.000Z',
    })

    const revision = (
      await pool.query(
        'SELECT id::int AS id, job_key, generation, lease_epoch, video_id, whisper_model, language, transcript, repetition, digest, worker_id, created_at FROM pipeline.transcript_revisions',
      )
    ).rows
    expect(revision).toEqual([
      {
        id: receipt.revisionId,
        job_key: jobKey,
        generation: 1,
        lease_epoch: 1,
        video_id: videoId,
        whisper_model: 'large-v3',
        language: 'ko',
        transcript: {
          source: 'whisper',
          model: 'large-v3',
          language: 'ko',
          segments: [
            { startMs: 0, endMs: 1500, text: '합성 문장 0' },
            { startMs: 1761, endMs: 3261, text: '합성 문장 1' },
            { startMs: 3521, endMs: 5021, text: '합성 문장 2' },
          ],
        },
        repetition: null,
        digest: receipt.digest,
        worker_id: 'worker-a',
        created_at: new Date(t0 + 5_000),
      },
    ])
    expect(
      (
        await pool.query(
          'SELECT lease_epoch, lease_token_hash, digest, revision_id::int AS revision_id FROM pipeline.completion_receipts',
        )
      ).rows,
    ).toEqual([
      {
        lease_epoch: 1,
        lease_token_hash: sha256(lease.leaseToken),
        digest: receipt.digest,
        revision_id: receipt.revisionId,
      },
    ])
    expect(await jobState()).toMatchObject({
      state: 'COMPLETED',
      lease_epoch: 1,
      lease_owner: null,
      lease_token_hash: null,
      lease_expires_at: null,
      deadline_at: null,
    })

    const summarize = (
      await pool.query(
        "SELECT job_key, video_id, params, state, generation FROM pipeline.jobs WHERE kind = 'summarize'",
      )
    ).rows
    expect(summarize).toEqual([
      {
        job_key: summarizeKey,
        video_id: videoId,
        params: { videoId, transcriptJobKey: jobKey, summaryModel: DEFAULT_SUMMARY_MODEL },
        state: 'QUEUED',
        generation: 1,
      },
    ])
    expect(await count('pipeline.dispatch_outbox', 'job_key = $1', [summarizeKey])).toBe(1)
  })

  it('16MB 근처(15MB) 전사도 저장하고 jsonb로 그대로 읽힌다', async () => {
    const lease = await claim(tokenA)
    const result = transcript(5)
    ;(result.segments[4] as { text: string }).text = 'a'.repeat(15 * 1024 * 1024)
    const response = await complete(tokenA, lease, result)
    expect(response.status).toBe(200)
    const length = await pool.query<{ n: number }>(
      "SELECT LENGTH(transcript #>> '{segments,4,text}') AS n FROM pipeline.transcript_revisions",
    )
    expect(length.rows[0]?.n).toBe(15 * 1024 * 1024)
  }, 60_000)
})

describe('반복 전사 complete', () => {
  it('리비전에 반복 구간을 싣고 잡은 COMPLETED지만 후속 summarize 잡·outbox는 만들지 않는다', async () => {
    const lease = await claim(tokenA)
    const repeated = transcript()
    for (let index = 3; index < 9; index++) {
      repeated.segments.push({ start: index * 2, end: index * 2 + 1.5, text: '같은 합성 문장.' })
    }
    const response = await complete(tokenA, lease, repeated)
    expect(response.status).toBe(200)

    expect((await pool.query('SELECT repetition FROM pipeline.transcript_revisions')).rows).toEqual(
      [{ repetition: { startSec: 6, endSec: 17.5, firstSegmentIndex: 3, repeats: 6 } }],
    )
    expect(await count('pipeline.completion_receipts')).toBe(1)
    expect((await jobState())?.state).toBe('COMPLETED')
    expect(await count('pipeline.jobs', "kind = 'summarize'")).toBe(0)
    expect(await count('pipeline.dispatch_outbox', "job_key LIKE 'summarize-%'")).toBe(0)
  })
})

describe('재전송', () => {
  it('커밋 뒤 응답을 잃었다고 보고 같은 토큰·digest로 다시 보내면 같은 영수증이고 리비전·요약 잡·outbox는 1개씩이다', async () => {
    const lease = await claim(tokenA)
    const first = await (await complete(tokenA, lease)).json()
    nowMs = t0 + 2 * DEADLINE
    const again = await complete(tokenA, lease)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual(first)
    expect(await count('pipeline.transcript_revisions')).toBe(1)
    expect(await count('pipeline.completion_receipts')).toBe(1)
    expect(await count('pipeline.jobs', "kind = 'summarize'")).toBe(1)
    expect(await count('pipeline.dispatch_outbox', "job_key LIKE 'summarize-%'")).toBe(1)
  })
})

describe('늦은 complete(fencing)', () => {
  it('다른 lease로 이미 끝난 잡에 이전 lease가 같은 digest로 보내도 409 lease-lost(기존 영수증 유지)', async () => {
    const stale = await claim(tokenA)
    nowMs = t0 + TTL
    const current = await claim(tokenB)
    const done = completeReceiptSchema.parse(await (await complete(tokenB, current)).json())
    const late = await complete(tokenA, stale)
    expect(late.status).toBe(409)
    expect(await late.json()).toEqual({ reason: 'lease-lost' })
    expect(
      (
        await pool.query(
          'SELECT lease_epoch, revision_id::int AS revision_id FROM pipeline.completion_receipts',
        )
      ).rows,
    ).toEqual([{ lease_epoch: 2, revision_id: done.revisionId }])
  })
})

describe('원자성(중간 실패 주입)', () => {
  async function injectFailure(table: 'dispatch_outbox' | 'completion_receipts') {
    await pool.query(`CREATE OR REPLACE FUNCTION pipeline.fail_injection() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'fail injection'; END; $$ LANGUAGE plpgsql`)
    await pool.query(
      `CREATE TRIGGER fail_injection BEFORE INSERT ON pipeline.${table} FOR EACH ROW EXECUTE FUNCTION pipeline.fail_injection()`,
    )
  }

  it.each([
    ['영수증 INSERT', 'completion_receipts'],
    ['후속 잡 outbox INSERT(마지막 단계)', 'dispatch_outbox'],
  ] as const)(
    '%s에서 실패하면 500이고 리비전·영수증·COMPLETED·요약 잡·outbox가 전부 없다',
    async (_name, table) => {
      const lease = await claim(tokenA)
      await injectFailure(table)
      const failed = await complete(tokenA, lease)
      expect(failed.status).toBe(500)
      await expectNothingWritten()
      expect((await jobState())?.lease_token_hash).toBe(sha256(lease.leaseToken))

      await pool.query(`DROP TRIGGER fail_injection ON pipeline.${table}`)
      const retried = await complete(tokenA, lease)
      expect(retried.status).toBe(200)
      expect(await count('pipeline.transcript_revisions')).toBe(1)
      expect(await count('pipeline.jobs', "kind = 'summarize'")).toBe(1)
    },
  )
})

describe('행 잠금(FOR UPDATE)', () => {
  function write(revisionDigest: string): { write: CompletionWrite } {
    return {
      write: {
        revision: {
          kind: 'transcribe',
          generation: 1,
          leaseEpoch: 1,
          videoId,
          whisperModel: 'large-v3',
          language: 'ko',
          transcript: { source: 'whisper', model: 'large-v3', language: 'ko', segments: [] },
          repetition: null,
          digest: revisionDigest,
          workerId: 'worker-a',
        },
        leaseTokenHash: 'c'.repeat(64),
        at: new Date(t0),
        followUp: {
          jobKey: summarizeKey,
          kind: 'summarize',
          videoId,
          params: { videoId, transcriptJobKey: jobKey, summaryModel: DEFAULT_SUMMARY_MODEL },
        },
      },
    }
  }

  it('먼저 잠근 complete가 커밋할 때까지 두 번째 complete는 행을 읽지 못하고, 커밋 뒤 COMPLETED와 영수증을 본다', async () => {
    await claim(tokenA)
    const { promise: gate, resolve: release } = Promise.withResolvers<void>()
    const { promise: locked, resolve: onLocked } = Promise.withResolvers<void>()
    const first = completionRepository.completeJob<string>(jobKey, 1, async () => {
      onLocked()
      await gate
      return write('d'.repeat(64))
    })
    await locked
    let secondSaw: CompletionSnapshot | undefined
    const second = completionRepository.completeJob<string>(
      jobKey,
      1,
      (snapshot): CompletionDecision<string> => {
        secondSaw = snapshot
        return snapshot.receipt ? { replay: true } : write('e'.repeat(64))
      },
    )
    try {
      await sleep(300)
      expect(secondSaw).toBeUndefined()
    } finally {
      // 단정이 실패해도 첫 트랜잭션을 끝내 다음 테스트의 TRUNCATE가 막히지 않게 한다
      release()
      await Promise.allSettled([first, second])
    }
    expect(await first).toMatchObject({ created: true })
    expect(await second).toMatchObject({ created: false, receipt: { digest: 'd'.repeat(64) } })
    expect(secondSaw?.job?.state).toBe('COMPLETED')
    expect(await count('pipeline.transcript_revisions')).toBe(1)
  })

  it('같은 lease의 동시 complete 2건은 둘 다 200·같은 영수증이고 리비전은 1개다', async () => {
    const lease = await claim(tokenA)
    const responses = await Promise.all([complete(tokenA, lease), complete(tokenA, lease)])
    expect(responses.map((response) => response.status)).toEqual([200, 200])
    const [a, b] = await Promise.all(responses.map((response) => response.json()))
    expect(a).toEqual(b)
    expect(await count('pipeline.transcript_revisions')).toBe(1)
  })
})

describe('요약 모델 설정과 후속 잡', () => {
  it('설정을 바꾸면 그 뒤 전사 완료부터 새 모델의 요약 잡이 생기고 이전 요약 잡은 그대로다', async () => {
    const lease = await claim(tokenA)
    expect((await complete(tokenA, lease)).status).toBe(200)

    const settings = new PipelineSettingsService(
      new PipelineSettingsRepository(drizzle(pool)),
      clock,
    )
    await expect(settings.updateSummaryModel('qwen3/vl:8b')).resolves.toEqual({
      previous: DEFAULT_SUMMARY_MODEL,
      current: 'qwen3/vl:8b',
    })
    const otherKey = 'transcribe-Complete_v2-large-v3'
    await app.get(PipelineService).submitJob({ videoId: 'Complete_v2', whisperModel: 'large-v3' })
    const other = await claim(tokenA, otherKey)
    expect((await complete(tokenA, other, transcript(), {}, otherKey)).status).toBe(200)

    const keys = await pool.query<{ job_key: string; params: { summaryModel: string } }>(
      "SELECT job_key, params FROM pipeline.jobs WHERE kind = 'summarize' ORDER BY job_key",
    )
    expect(keys.rows).toEqual([
      expect.objectContaining({
        job_key: summarizeKey,
        params: expect.objectContaining({ summaryModel: 'gemma4:12b' }),
      }),
      expect.objectContaining({
        job_key: 'summarize-Complete_v2-large-v3--qwen3%2Fvl%3A8b',
        params: expect.objectContaining({ summaryModel: 'qwen3/vl:8b' }),
      }),
    ])
  })

  it('같은 키의 요약 잡이 진행 중(QUEUED)이면 새로 만들거나 세대를 올리지 않고(outbox 없음) 완료한다', async () => {
    await pool.query(
      `INSERT INTO pipeline.jobs (job_key, kind, video_id, params) VALUES ($1, 'summarize', $2, $3)`,
      [
        summarizeKey,
        videoId,
        { summaryModel: DEFAULT_SUMMARY_MODEL, transcriptJobKey: jobKey, videoId },
      ],
    )
    const lease = await claim(tokenA)
    expect((await complete(tokenA, lease)).status).toBe(200)
    expect(await count('pipeline.jobs', "kind = 'summarize'")).toBe(1)
    expect(await count('pipeline.dispatch_outbox', "job_key LIKE 'summarize-%'")).toBe(0)
  })
})

describe('DB 제약', () => {
  it('COMPLETED 잡에 lease를 다시 쓰거나 영수증에 토큰 원문을 넣는 쓰기는 DB CHECK가 거절한다', async () => {
    const lease = await claim(tokenA)
    await complete(tokenA, lease)
    await expect(
      pool.query("UPDATE pipeline.jobs SET lease_owner = 'worker-a' WHERE job_key = $1", [jobKey]),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      pool.query('UPDATE pipeline.completion_receipts SET lease_token_hash = $1', [
        lease.leaseToken,
      ]),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      pool.query(
        'INSERT INTO pipeline.completion_receipts (job_key, generation, lease_epoch, lease_token_hash, digest, revision_id, completed_at) SELECT job_key, generation, 2, lease_token_hash, digest, revision_id, completed_at FROM pipeline.completion_receipts',
      ),
    ).rejects.toMatchObject({ code: '23505' })
  })
})

describe('요약(summarize) complete', () => {
  it('요약 complete가 리비전·영수증과 같은 모델의 classify 잡·outbox를 기록하고 재전송은 기존 영수증을 준다', async () => {
    const lease = await claimSummarize()
    await pool.query('UPDATE pipeline.pipeline_settings SET summary_model = $1', ['qwen3/vl:8b'])
    const input = summaryResult()

    nowMs = t0 + 10_000
    const response = await complete(tokenA, lease, input, {}, summarizeKey)
    expect(response.status).toBe(200)
    const receipt = completeReceiptSchema.parse(await response.json())
    expect(receipt).toMatchObject({
      jobKey: summarizeKey,
      generation: 1,
      leaseEpoch: 1,
      digest: resultDigest(input),
      completedAt: '2026-12-09T00:00:10.000Z',
    })

    const { createdAt: _createdAt, ...expectedSummary } = input
    const revisions = (
      await pool.query(
        'SELECT id::int AS id, job_key, generation, lease_epoch, video_id, summary_model, summary, digest, worker_id, created_at FROM pipeline.summary_revisions',
      )
    ).rows
    expect(revisions).toEqual([
      {
        id: receipt.revisionId,
        job_key: summarizeKey,
        generation: 1,
        lease_epoch: 1,
        video_id: videoId,
        summary_model: DEFAULT_SUMMARY_MODEL,
        summary: { ...expectedSummary, createdAtMs: t0 + 5_000 },
        digest: receipt.digest,
        worker_id: 'worker-a',
        created_at: new Date(t0 + 10_000),
      },
    ])
    expect(
      (
        await pool.query(
          'SELECT revision_id, summary_revision_id::int AS summary_revision_id, digest FROM pipeline.completion_receipts WHERE job_key = $1',
          [summarizeKey],
        )
      ).rows,
    ).toEqual([
      {
        revision_id: null,
        summary_revision_id: receipt.revisionId,
        digest: receipt.digest,
      },
    ])
    expect(await jobState(summarizeKey)).toMatchObject({
      state: 'COMPLETED',
      lease_owner: null,
      lease_token_hash: null,
      lease_expires_at: null,
      deadline_at: null,
    })
    const followUp = await pool.query(
      "SELECT job_key, state, generation, params FROM pipeline.jobs WHERE kind = 'classify'",
    )
    expect(followUp.rows).toEqual([
      {
        job_key: classifyKey,
        state: 'QUEUED',
        generation: 1,
        params: { videoId, classificationModel: DEFAULT_SUMMARY_MODEL },
      },
    ])
    expect(await outboxGenerations(classifyKey)).toEqual([1])

    // 같은 lease·같은 digest 재전송(만료 뒤에도 같은 영수증, 리비전 1개)
    nowMs = t0 + 2 * DEADLINE
    const replay = await complete(tokenA, lease, input, {}, summarizeKey)
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual(receipt)
    expect(await count('pipeline.summary_revisions')).toBe(1)
    expect(await count('pipeline.completion_receipts', 'job_key = $1', [summarizeKey])).toBe(1)
    expect(await outboxGenerations(classifyKey)).toEqual([1])
  })

  it('summarize claim은 전사 리비전 세그먼트를 초 단위로 싣고, 수집하지 않은 영상의 제목은 빈 문자열이다', async () => {
    const lease = await claimSummarize()
    const expectedSegments = transcript().segments.map((segment) => ({
      start: msToSeconds(secondsToMs(segment.start)),
      end: msToSeconds(secondsToMs(segment.end)),
      text: segment.text,
    }))
    expect(lease).toMatchObject({
      kind: 'summarize',
      input: { title: '', segments: expectedSegments },
    })
    // 저장된 ms(1761)를 초로 되돌린 값이다(원래 소수 초 1.7605가 아니다)
    expect(expectedSegments[1]?.start).toBe(1.761)
  })

  it('summarize claim은 수집한 영상(discovery.channel_videos)이면 그 제목을 싣는다', async () => {
    const channelId = 'UC_synthetic_complete'
    await pool.query(
      `INSERT INTO discovery.channel_candidates (channel_id, title, description, hidden_subscriber_count, decision, reasons, signals, rule_version, evaluated_at)
       VALUES ($1, '합성 채널', '', FALSE, 'pass', '[]', '{}', 'synthetic', NOW())`,
      [channelId],
    )
    try {
      await pool.query(
        "INSERT INTO discovery.channel_videos (video_id, channel_id, title, description) VALUES ($1, $2, '합성 영상 제목', '')",
        [videoId, channelId],
      )
      const lease = await claimSummarize()
      expect(lease).toMatchObject({ input: { title: '합성 영상 제목' } })
    } finally {
      await pool.query('DELETE FROM discovery.channel_candidates WHERE channel_id = $1', [
        channelId,
      ])
    }
  })

  it('completion_receipts CHECK는 revision_id·summary_revision_id가 둘 다 NULL이거나 둘 다 있으면 거절한다', async () => {
    const lease = await claimSummarize()
    const response = await complete(tokenA, lease, summaryResult(), {}, summarizeKey)
    expect(response.status).toBe(200)
    const transcriptRevId = (
      await pool.query<{ id: string }>('SELECT id FROM pipeline.transcript_revisions LIMIT 1')
    ).rows[0]?.id
    const summaryRevId = (
      await pool.query<{ id: string }>('SELECT id FROM pipeline.summary_revisions LIMIT 1')
    ).rows[0]?.id

    await expect(
      pool.query(
        'INSERT INTO pipeline.completion_receipts (job_key, generation, lease_epoch, lease_token_hash, digest, revision_id, summary_revision_id, completed_at) VALUES ($1, 2, 1, $2, $3, NULL, NULL, NOW())',
        [summarizeKey, 'a'.repeat(64), 'b'.repeat(64)],
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'completion_receipts_revision_xor_check' })
    await expect(
      pool.query(
        'INSERT INTO pipeline.completion_receipts (job_key, generation, lease_epoch, lease_token_hash, digest, revision_id, summary_revision_id, completed_at) VALUES ($1, 2, 1, $2, $3, $4, $5, NOW())',
        [summarizeKey, 'a'.repeat(64), 'b'.repeat(64), transcriptRevId, summaryRevId],
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'completion_receipts_revision_xor_check' })
  })
})

describe('분류(classify)', () => {
  it('claim은 수집한 영상 제목·설명과 요약·핵심 포인트 및 빈 예시를 싣는다', async () => {
    const channelId = 'UC_synthetic_classify'
    await pool.query(
      `INSERT INTO discovery.channel_candidates (channel_id, title, description, hidden_subscriber_count, decision, reasons, signals, rule_version, evaluated_at)
       VALUES ($1, '합성 채널', '', FALSE, 'pass', '[]', '{}', 'synthetic', NOW())`,
      [channelId],
    )
    try {
      await pool.query(
        "INSERT INTO discovery.channel_videos (video_id, channel_id, title, description) VALUES ($1, $2, '합성 제목', '합성 설명')",
        [videoId, channelId],
      )
      const lease = await claimClassify()
      expect(lease.kind).toBe('classify')
      expect(lease).toHaveProperty('input', {
        title: '합성 제목',
        description: '합성 설명',
        oneLine: summaryResult().oneLine,
        keyPoints: summaryResult().keyPoints,
        examples: [],
      })
    } finally {
      await pool.query('DELETE FROM discovery.channel_candidates WHERE channel_id = $1', [
        channelId,
      ])
    }
  })

  it('complete는 분류 리비전·영수증을 쓰고 후속 잡을 만들지 않는다', async () => {
    const lease = await claimClassify()
    const result = classificationResult()
    const response = await complete(tokenA, lease, result, {}, classifyKey)
    expect(response.status).toBe(200)
    const receipt = completeReceiptSchema.parse(await response.json())
    expect(receipt).toMatchObject({
      jobKey: classifyKey,
      generation: lease.generation,
      leaseEpoch: lease.leaseEpoch,
      digest: resultDigest(result),
    })
    const revisions = await pool.query(
      `SELECT id::int AS id, job_key, generation, lease_epoch, video_id, model, prompt_version,
              category, runner_up, confidence, reason, digest, worker_id, created_at
       FROM pipeline.classification_revisions`,
    )
    expect(revisions.rows).toEqual([
      {
        id: receipt.revisionId,
        job_key: classifyKey,
        generation: lease.generation,
        lease_epoch: lease.leaseEpoch,
        video_id: videoId,
        model: result.model,
        prompt_version: result.promptVersion,
        category: result.category,
        runner_up: result.runnerUp,
        confidence: result.confidence,
        reason: result.reason,
        digest: receipt.digest,
        worker_id: 'worker-a',
        created_at: new Date(receipt.completedAt),
      },
    ])
    const receipts = await pool.query(
      `SELECT revision_id, summary_revision_id, classification_revision_id::int AS classification_revision_id
       FROM pipeline.completion_receipts WHERE job_key = $1`,
      [classifyKey],
    )
    expect(receipts.rows).toEqual([
      {
        revision_id: null,
        summary_revision_id: null,
        classification_revision_id: receipt.revisionId,
      },
    ])
    expect(await jobRow(classifyKey)).toEqual({ state: 'COMPLETED', generation: 1, attempt: 1 })
    expect(await count('pipeline.jobs')).toBe(3)
    expect(await count('pipeline.dispatch_outbox')).toBe(3)
  })

  it('같은 분류 complete를 재전송하면 기존 영수증을 주고 리비전은 한 행이다', async () => {
    const lease = await claimClassify()
    const result = classificationResult()
    const first = await complete(tokenA, lease, result, {}, classifyKey)
    expect(first.status).toBe(200)

    nowMs = t0 + 2 * DEADLINE
    const replay = await complete(tokenA, lease, result, {}, classifyKey)
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual(await first.json())
    expect(await count('pipeline.classification_revisions')).toBe(1)
    expect(await count('pipeline.completion_receipts', 'job_key = $1', [classifyKey])).toBe(1)
  })
})

describe('재전사(rerun)', () => {
  it('COMPLETED 전사는 요약이 끝난 뒤 세대 2로 다시 대기하고, 2세대 전사 완료가 요약을 세대 2로 다시 만들어 리비전이 세대별로 쌓인다', async () => {
    const failure = app.get(PipelineFailureService)
    const first = await claim(tokenA)
    expect((await complete(tokenA, first)).status).toBe(200)
    // 요약이 진행 중(QUEUED)이면 거절하고 아무것도 쓰지 않는다
    await expect(failure.rerunTranscribeJob(jobKey)).rejects.toBeInstanceOf(JobRetryError)
    const summaryLease = await claim(tokenA, summarizeKey)
    expect((await complete(tokenA, summaryLease, summaryResult(), {}, summarizeKey)).status).toBe(
      200,
    )
    // 요약 잡 키는 끝났어도 재전사 대상이 아니다
    await expect(failure.rerunTranscribeJob(summarizeKey)).rejects.toBeInstanceOf(JobRetryError)
    expect(await generations()).toEqual([
      { job_key: classifyKey, state: 'QUEUED', generation: 1 },
      { job_key: summarizeKey, state: 'COMPLETED', generation: 1 },
      { job_key: jobKey, state: 'COMPLETED', generation: 1 },
    ])

    nowMs = t0 + 60_000
    expect(await failure.rerunTranscribeJob(jobKey)).toBe(2)
    expect(await jobRow(jobKey)).toEqual({ state: 'QUEUED', generation: 2, attempt: 0 })
    expect(await outboxGenerations(jobKey)).toEqual([1, 2])
    expect(await revisionGenerations('pipeline.transcript_revisions')).toEqual([1])

    const second = await claim(tokenA, jobKey, 2)
    const secondTranscript = transcript(2, '두번째')
    expect((await complete(tokenA, second, secondTranscript, { generation: 2 })).status).toBe(200)
    expect(await revisionGenerations('pipeline.transcript_revisions')).toEqual([1, 2])
    expect(await jobRow(summarizeKey)).toEqual({ state: 'QUEUED', generation: 2, attempt: 0 })
    expect(await outboxGenerations(summarizeKey)).toEqual([1, 2])

    // 2세대 요약은 최신 세대 전사를 입력으로 받는다
    const secondSummary = await claim(tokenA, summarizeKey, 2)
    expect(secondSummary).toMatchObject({
      kind: 'summarize',
      input: {
        segments: secondTranscript.segments.map((segment) =>
          expect.objectContaining({ text: segment.text }),
        ),
      },
    })
    expect(
      (await complete(tokenA, secondSummary, summaryResult(), { generation: 2 }, summarizeKey))
        .status,
    ).toBe(200)
    expect(await revisionGenerations('pipeline.summary_revisions')).toEqual([1, 2])
    expect(await jobRow(summarizeKey)).toEqual({ state: 'COMPLETED', generation: 2, attempt: 1 })
  })

  it('FAILED 전사는 재전사하고, QUEUED·RUNNING 전사는 거절하며 아무것도 쓰지 않는다', async () => {
    const failure = app.get(PipelineFailureService)
    await expect(failure.rerunTranscribeJob(jobKey)).rejects.toBeInstanceOf(JobRetryError)
    const lease = await claim(tokenA)
    await expect(failure.rerunTranscribeJob(jobKey)).rejects.toBeInstanceOf(JobRetryError)
    expect(await jobRow(jobKey)).toEqual({ state: 'RUNNING', generation: 1, attempt: 1 })
    expect(await outboxGenerations(jobKey)).toEqual([1])

    const failed = await post(
      `/internal/jobs/${jobKey}/fail`,
      {
        generation: 1,
        leaseEpoch: lease.leaseEpoch,
        leaseToken: lease.leaseToken,
        kind: 'video-unavailable',
        stage: 'fetch-video-info',
      },
      tokenA,
    )
    expect(failed.status).toBe(200)
    expect(await failure.rerunTranscribeJob(jobKey)).toBe(2)
    expect(
      (
        await pool.query(
          'SELECT state, generation, attempt, failure_kind, failure_stage, failed_at FROM pipeline.jobs WHERE job_key = $1',
          [jobKey],
        )
      ).rows[0],
    ).toEqual({
      state: 'QUEUED',
      generation: 2,
      attempt: 0,
      failure_kind: null,
      failure_stage: null,
      failed_at: null,
    })
    expect(await outboxGenerations(jobKey)).toEqual([1, 2])
  })
})

async function claimSummarize() {
  const transcribeLease = await claim(tokenA)
  expect((await complete(tokenA, transcribeLease)).status).toBe(200)
  return claim(tokenA, summarizeKey)
}

async function claimClassify() {
  const summaryLease = await claimSummarize()
  expect((await complete(tokenA, summaryLease, summaryResult(), {}, summarizeKey)).status).toBe(200)
  return claim(tokenA, classifyKey)
}

function classificationResult() {
  return {
    model: DEFAULT_SUMMARY_MODEL,
    promptVersion: 'synthetic-v1',
    category: 'DEV',
    runnerUp: 'WORK',
    confidence: 'mid',
    reason: '합성 에이전트 실습을 다룬다.',
    attempts: 1,
  }
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function summaryResult(model = DEFAULT_SUMMARY_MODEL) {
  return {
    model,
    createdAt: '2026-12-09T09:00:05+09:00',
    attempts: 1,
    oneLine: '합성 요약 한 줄',
    keyPoints: ['합성 핵심 1'],
    details: [{ start: 0, content: '합성 구간 0' }],
    terms: [{ term: '합성 용어', description: '합성 설명' }],
    watchPoints: [
      {
        audience: '합성 시청자',
        reason: '합성 이유',
        scenes: [{ start: 0, description: '합성 장면' }],
      },
    ],
    aiTech: ['합성 AI'],
    generalTech: ['합성 도구'],
  }
}

function transcript(segments = 3, word = '합성') {
  return {
    source: 'whisper',
    model: 'large-v3',
    language: 'ko',
    segments: Array.from({ length: segments }, (_, index) => ({
      start: index * 1.7605,
      end: index * 1.7605 + 1.5,
      text: `${word} 문장 ${index}`,
    })),
  }
}

function post(path: string, body: unknown, token: string) {
  return fetch(new URL(path, baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
}

async function claim(token: string, key = jobKey, generation = 1): Promise<ClaimGranted> {
  const response = await post(
    `/internal/jobs/${encodeURIComponent(key)}/claim`,
    { generation },
    token,
  )
  expect(response.status).toBe(200)
  const body = claimGrantedSchema.parse(await response.json())
  return body
}

async function count(table: string, where = 'TRUE', params: unknown[] = []) {
  return Number(
    (await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, params))
      .rows[0]?.n,
  )
}

async function jobState(key = jobKey) {
  return (
    await pool.query<{
      state: string
      lease_epoch: number
      lease_owner: string | null
      lease_token_hash: string | null
      lease_expires_at: Date | null
      deadline_at: Date | null
    }>(
      'SELECT state, lease_epoch, lease_owner, lease_token_hash, lease_expires_at, deadline_at FROM pipeline.jobs WHERE job_key = $1',
      [key],
    )
  ).rows[0]
}

async function jobRow(key: string) {
  return (
    await pool.query<{ state: string; generation: number; attempt: number }>(
      'SELECT state, generation, attempt FROM pipeline.jobs WHERE job_key = $1',
      [key],
    )
  ).rows[0]
}

async function generations() {
  return (await pool.query('SELECT job_key, state, generation FROM pipeline.jobs ORDER BY job_key'))
    .rows
}

async function outboxGenerations(key: string) {
  return (
    await pool.query<{ generation: number }>(
      'SELECT generation FROM pipeline.dispatch_outbox WHERE job_key = $1 ORDER BY id',
      [key],
    )
  ).rows.map((row) => row.generation)
}

async function revisionGenerations(table: string) {
  return (
    await pool.query<{ generation: number }>(`SELECT generation FROM ${table} ORDER BY generation`)
  ).rows.map((row) => row.generation)
}

/** complete가 쓰는 행이 하나도 없음(원자성 단정) */
async function expectNothingWritten(key = jobKey) {
  expect(await count('pipeline.transcript_revisions')).toBe(0)
  expect(await count('pipeline.completion_receipts')).toBe(0)
  expect(await count('pipeline.jobs', "kind = 'summarize'")).toBe(0)
  expect(await count('pipeline.dispatch_outbox', "job_key LIKE 'summarize-%'")).toBe(0)
  expect((await jobState(key))?.state).toBe('RUNNING')
}

function complete(
  token: string,
  lease: Pick<ClaimGranted, 'leaseEpoch' | 'leaseToken'>,
  result: Record<string, unknown> = transcript(),
  overrides: Record<string, unknown> = {},
  key = jobKey,
) {
  return post(
    `/internal/jobs/${encodeURIComponent(key)}/complete`,
    {
      generation: 1,
      leaseEpoch: lease.leaseEpoch,
      leaseToken: lease.leaseToken,
      digest: resultDigest(result),
      result,
      ...overrides,
    },
    token,
  )
}
