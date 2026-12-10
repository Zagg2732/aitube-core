// PipelineRepository DB 통합 테스트. npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다.
// 합성 영상 ID만 쓴다. 매 테스트 전에 pipeline 테이블을 비운다(vitest.db.config.ts에서 파일 순차 실행).
import { type TranscribeJobParams, transcribeJobKey } from '@aitube/job-contracts'
import { asc } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { DbWriteError } from '../../src/common/database/db-write.js'
import {
  type NewJob,
  PipelineRepository,
} from '../../src/modules/pipeline/repository/pipeline.repository.js'
import { dispatchOutbox, jobs } from '../../src/modules/pipeline/schema/pipeline.schema.js'

/** 정제된 DB 쓰기 오류에 실리면 안 되는 원본 값 */
const RAW_WRITE_DETAIL_PATTERN = /Synth_vid|synthetic outbox/

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
// 동시 제출이 서로 다른 연결(트랜잭션)에서 실제로 겹치도록 연결을 넉넉히 둔다
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 12 })
const db = drizzle(pool)
const repository = new PipelineRepository(db)

const largeV3 = transcribeJob({ videoId: 'Synth_vid-1', whisperModel: 'large-v3' })

beforeEach(async () => {
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs CASCADE')
})

afterAll(async () => {
  await pool.end()
})

describe('잡 제출(PipelineRepository.insertQueuedJob)', () => {
  it('새 잡은 QUEUED·generation 1·attempt 0으로 넣고 같은 트랜잭션에서 outbox 1행(relayed_at 없음)을 쓴다', async () => {
    await expect(repository.insertQueuedJob(largeV3)).resolves.toBe(true)

    const [job] = await allJobs()
    expect(job).toMatchObject({
      jobKey: 'transcribe-Synth_vid-1-large-v3',
      kind: 'transcribe',
      videoId: 'Synth_vid-1',
      params: { videoId: 'Synth_vid-1', whisperModel: 'large-v3' },
      state: 'QUEUED',
      generation: 1,
      attempt: 0,
    })
    const outbox = await allOutbox()
    expect(outbox).toHaveLength(1)
    expect(outbox[0]).toMatchObject({ jobKey: job?.jobKey, generation: 1, relayedAt: null })
  })

  it('같은 잡을 동시에 10번 제출해도 잡 1행·outbox 1행이고 true는 정확히 한 번이다', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => repository.insertQueuedJob(largeV3)),
    )
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await allJobs()).toHaveLength(1)
    expect(await allOutbox()).toHaveLength(1)
  })

  it('outbox 쓰기가 실패하면 잡 INSERT도 롤백되고 정제된 DbWriteError만 던진다', async () => {
    // 이 테스트 동안만 outbox INSERT를 DB에서 실패시킨다(합성 트리거, 끝나면 제거)
    await pool.query(`
      CREATE FUNCTION pipeline.test_fail_outbox() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic outbox failure'; END $$;
      CREATE TRIGGER test_fail_outbox BEFORE INSERT ON pipeline.dispatch_outbox
        FOR EACH ROW EXECUTE FUNCTION pipeline.test_fail_outbox();
    `)
    try {
      const failure = repository.insertQueuedJob(largeV3)
      await expect(failure).rejects.toBeInstanceOf(DbWriteError)
      await expect(failure).rejects.toMatchObject({ code: 'P0001' })
      await expect(failure).rejects.not.toThrow(RAW_WRITE_DETAIL_PATTERN)
    } finally {
      await pool.query(`
        DROP TRIGGER test_fail_outbox ON pipeline.dispatch_outbox;
        DROP FUNCTION pipeline.test_fail_outbox();
      `)
    }
    expect(await allJobs()).toHaveLength(0)
    expect(await allOutbox()).toHaveLength(0)

    // 실패 뒤 같은 키로 다시 제출하면 정상적으로 새로 만든다(남은 잡이 없음)
    await expect(repository.insertQueuedJob(largeV3)).resolves.toBe(true)
  })

  it('DB CHECK가 계약과 다른 job_key·영상 ID·종류·params를 거절한다', async () => {
    const summarizeKey = 'summarize-Synth_vid-1-large-v3--gemma4%3A12b'
    const summarize: NewJob = {
      jobKey: summarizeKey,
      kind: 'summarize',
      videoId: 'Synth_vid-1',
      params: {
        videoId: 'Synth_vid-1',
        transcriptJobKey: largeV3.jobKey,
        summaryModel: 'gemma4:12b',
      },
    }
    const extraKeyParams = { videoId: 'Synth_vid-1', whisperModel: 'large-v3', extra: 1 }
    const invalid: NewJob[] = [
      { ...largeV3, jobKey: 'transcribe:Synth_vid-1:large-v3' },
      { ...largeV3, jobKey: `transcribe-${'a'.repeat(190)}` },
      { ...largeV3, jobKey: 'transcribe-bad-large-v3', videoId: 'bad' },
      { ...largeV3, kind: 'run' as NewJob['kind'] },
      // params: 키 누락(NULL 비교로 통과하지 않아야 한다)·추가 키·videoId 불일치·형식 위반
      { ...largeV3, params: { videoId: 'Synth_vid-1' } as NewJob['params'] },
      { ...largeV3, params: extraKeyParams },
      { ...largeV3, params: { videoId: 'Synth_vid-2', whisperModel: 'large-v3' } },
      { ...largeV3, params: { videoId: 'Synth_vid-1', whisperModel: 'Large-V3' } },
      // 종류와 job_key 접두사 불일치
      { ...summarize, jobKey: 'transcribe-Synth_vid-1-x' },
      // summarize: 다른 영상의 전사 키·인코딩 뒤 112자를 넘는 요약 모델
      {
        ...summarize,
        params: { ...summarize.params, transcriptJobKey: 'transcribe-Synth_vid-2-large-v3' },
      },
      {
        ...summarize,
        params: { ...summarize.params, summaryModel: `a${':a'.repeat(31)}` },
      },
    ]
    for (const job of invalid) {
      await expect(repository.insertQueuedJob(job), JSON.stringify(job)).rejects.toMatchObject({
        code: '23514',
      })
    }
    await expect(
      pool.query("INSERT INTO pipeline.dispatch_outbox (job_key, generation) VALUES ('x', 0)"),
    ).rejects.toMatchObject({ code: '23514' })
    expect(await allJobs()).toHaveLength(0)
    expect(await allOutbox()).toHaveLength(0)

    await expect(repository.insertQueuedJob(summarize)).resolves.toBe(true)
  })
})

function transcribeJob(params: TranscribeJobParams): NewJob {
  return { jobKey: transcribeJobKey(params), kind: 'transcribe', videoId: params.videoId, params }
}

function allJobs() {
  return db.select().from(jobs).orderBy(asc(jobs.jobKey))
}

function allOutbox() {
  return db.select().from(dispatchOutbox).orderBy(asc(dispatchOutbox.id))
}
