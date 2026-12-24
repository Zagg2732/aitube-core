// 실제 AppModule 배선에서 PipelineRepository·DiscoveryVideoService(목록은 catalog AdminJobListRepository도)만 가짜로 바꿔(overrideProvider)
// /admin/pipeline/jobs(제출·목록·재시도·재전사)와 /admin/pipeline/videos/:videoId/result(결과 상세)의 인증·검증·상태 코드를 확인한다.
// 목록 필터·묶음·정렬·쪽 나누기 규칙은 test/db/pipeline-job-list.db.test.ts,
// 결과 상세의 대표 잡·세대 조회는 pipeline-video-result.db.test.ts, 재시도 트랜잭션은 pipeline-failure.db.test.ts, 재전사 트랜잭션은 pipeline-complete.db.test.ts.
// 합성 관리자 자격증명으로 실제 로그인해 받은 세션 토큰을 보낸다. 실제 PG 동시성·트랜잭션은 test/db.
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { AdminJobListRepository } from '../../src/modules/catalog/repository/admin-job-list.repository.js'
import { DiscoveryVideoService } from '../../src/modules/discovery/discovery.service.js'
import type { VideoJobListRow } from '../../src/modules/pipeline/domain/job-list.js'
import { JobListRepository } from '../../src/modules/pipeline/repository/job-list.repository.js'
import {
  type NewJob,
  PipelineRepository,
} from '../../src/modules/pipeline/repository/pipeline.repository.js'

const insertQueuedJob = vi.fn<(job: NewJob) => Promise<boolean>>()
const listVideoJobs = vi.fn<JobListRepository['listVideoJobs']>()
const listJobListPage = vi.fn<AdminJobListRepository['listJobListPage']>()
const retryFailedJob = vi.fn<PipelineRepository['retryFailedJob']>()
const rerunTranscribeJob = vi.fn<PipelineRepository['rerunTranscribeJob']>()
const findVideoJobKeys = vi.fn<PipelineRepository['findVideoJobKeys']>()
const listTranscriptGenerations = vi.fn<PipelineRepository['listTranscriptGenerations']>()
const loadTranscriptRevision = vi.fn<PipelineRepository['loadTranscriptRevision']>()
const listSummaryGenerations = vi.fn<PipelineRepository['listSummaryGenerations']>()
const loadSummaryRevision = vi.fn<PipelineRepository['loadSummaryRevision']>()
const findCollectedVideos = vi.fn<DiscoveryVideoService['findCollectedVideos']>()
const findVideoTitle = vi.fn<DiscoveryVideoService['findVideoTitle']>()

let app: INestApplication
let jobsUrl: URL
let sessionToken: string

const valid = { videoId: 'Synth_vid-1', whisperModel: 'large-v3' }

beforeAll(async () => {
  vi.stubEnv('ADMIN_USERNAME', 'synthetic-admin')
  vi.stubEnv('ADMIN_PASSWORD', 'synthetic-password-0001')
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PipelineRepository)
    .useValue({
      insertQueuedJob,
      retryFailedJob,
      rerunTranscribeJob,
      findVideoJobKeys,
      listTranscriptGenerations,
      loadTranscriptRevision,
      listSummaryGenerations,
      loadSummaryRevision,
    })
    .overrideProvider(DiscoveryVideoService)
    .useValue({ findCollectedVideos, findVideoTitle })
    .overrideProvider(AdminJobListRepository)
    .useValue({ listJobListPage })
    .overrideProvider(JobListRepository)
    .useValue({ listVideoJobs })
    .compile()
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  jobsUrl = new URL('/admin/pipeline/jobs', await app.getUrl())
  vi.unstubAllEnvs()
  const login = await fetch(new URL('/admin/auth/login', jobsUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'synthetic-admin', password: 'synthetic-password-0001' }),
  })
  sessionToken = ((await login.json()) as { token: string }).token
})

beforeEach(() => {
  insertQueuedJob.mockReset()
  listVideoJobs.mockReset()
  listJobListPage.mockReset()
  retryFailedJob.mockReset()
  rerunTranscribeJob.mockReset()
  findCollectedVideos.mockReset()
  findVideoJobKeys.mockReset()
  listTranscriptGenerations.mockReset()
  loadTranscriptRevision.mockReset()
  listSummaryGenerations.mockReset()
  loadSummaryRevision.mockReset()
  findVideoTitle.mockReset()
})

afterAll(async () => {
  await app.close()
})

describe('POST /admin/pipeline/jobs', () => {
  it('관리자 세션이 없거나 틀리면 401이고 저장소를 부르지 않는다', async () => {
    for (const token of [null, 'not-a-real-session-token-0000']) {
      const response = await submit(valid, token)
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toBe('Bearer')
    }
    expect(insertQueuedJob).not.toHaveBeenCalled()
  })

  it('새 잡이면 201, 같은 영상·모델 재제출이면 200과 같은 jobKey를 돌려준다(no-store)', async () => {
    insertQueuedJob.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const first = await submit(valid)
    expect(first.status).toBe(201)
    expect(await first.json()).toEqual({ jobKey: 'transcribe-Synth_vid-1-large-v3', created: true })

    const again = await submit(valid)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({
      jobKey: 'transcribe-Synth_vid-1-large-v3',
      created: false,
    })
    expect(again.headers.get('cache-control')).toBe('no-store')
  })

  it('잘못된 videoId·whisperModel·알 수 없는 필드·빠진 필드는 400이고 저장소를 부르지 않는다', async () => {
    // DTO가 제출 본문의 유일한 검증이다: 데코레이터(형식·길이·타입)와 전역 파이프(알 수 없는·빠진 필드)마다 1행
    const invalid = [
      { ...valid, videoId: 'short' },
      { ...valid, videoId: 12345678901 },
      { ...valid, whisperModel: 'large:v3' },
      { ...valid, whisperModel: 'a'.repeat(65) },
      { ...valid, kind: 'summarize' },
      { videoId: valid.videoId },
    ]
    for (const body of invalid) {
      const response = await submit(body)
      expect(response.status, JSON.stringify(body)).toBe(400)
    }
    expect(insertQueuedJob).not.toHaveBeenCalled()
  })
})

describe('GET /admin/pipeline/jobs', () => {
  it('관리자 세션이 없으면 401이고 저장소를 부르지 않는다', async () => {
    const response = await fetch(jobsUrl)
    expect(response.status).toBe(401)
    expect(listJobListPage).not.toHaveBeenCalled()
  })

  it('필터·정렬·쪽을 저장소 조건(offset = (page - 1) × size)으로 넘기고, 그 쪽 순서대로 잡 행에 게시 시각·통계를 붙여 응답한다(no-store)', async () => {
    listJobListPage.mockResolvedValue({
      entries: [
        {
          videoId: 'Synth_vid-1',
          publishedAt: new Date('2026-12-01T00:00:00.000Z'),
          viewCount: 1200n,
          likeCount: null,
        },
      ],
      total: 31,
    })
    const row: VideoJobListRow = {
      videoId: 'Synth_vid-1',
      transcribe: {
        jobKey: 'transcribe-Synth_vid-1-large-v3',
        state: 'COMPLETED',
        generation: 2,
        attempt: 1,
        failureKind: null,
        failureStage: null,
        updatedAt: new Date('2026-12-10T00:00:00.000Z'),
      },
      summarize: {
        jobKey: 'summarize-Synth_vid-1-large-v3--gemma4%3A12b',
        state: 'FAILED',
        generation: 1,
        attempt: 3,
        failureKind: 'attempts-exhausted',
        failureStage: null,
        updatedAt: new Date('2026-12-10T01:00:00.000Z'),
      },
      transcriptRepetition: null,
    }
    listVideoJobs.mockResolvedValue([row])
    const video = {
      title: '합성 영상',
      channelTitle: '합성 채널',
      thumbnailUrl: 'https://example.test/thumb.jpg',
    }
    findCollectedVideos.mockResolvedValue(
      new Map([['Synth_vid-1', { ...video, publishedAt: null }]]),
    )

    const response = await list('?status=failed&sort=views&size=10&page=2')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(listJobListPage).toHaveBeenCalledExactlyOnceWith('failed', 'views', 10, 10)
    expect(listVideoJobs).toHaveBeenCalledExactlyOnceWith(['Synth_vid-1'])
    expect(await response.json()).toEqual({
      items: [
        {
          videoId: 'Synth_vid-1',
          ...video,
          transcribe: {
            jobKey: 'transcribe-Synth_vid-1-large-v3',
            state: 'COMPLETED',
            generation: 2,
            attempt: 1,
            failureKind: null,
            failureStage: null,
          },
          summarize: {
            jobKey: 'summarize-Synth_vid-1-large-v3--gemma4%3A12b',
            state: 'FAILED',
            generation: 1,
            attempt: 3,
            failureKind: 'attempts-exhausted',
            failureStage: null,
          },
          transcriptRepetition: null,
          updatedAt: '2026-12-10T01:00:00.000Z',
          publishedAt: '2026-12-01T00:00:00.000Z',
          viewCount: 1200,
          likeCount: null,
        },
      ],
      total: 31,
      page: 2,
      size: 10,
    })
  })

  it('쿼리가 없으면 전체·최종 처리 시각순·50편·1쪽이고, 잘못된 status·sort·size·page와 모르는 쿼리는 400이다', async () => {
    listJobListPage.mockResolvedValue({ entries: [], total: 0 })
    listVideoJobs.mockResolvedValue([])
    findCollectedVideos.mockResolvedValue(new Map())
    expect((await list('')).status).toBe(200)
    expect(listJobListPage).toHaveBeenCalledExactlyOnceWith('all', 'processed', 0, 50)

    const invalid = [
      '?status=running',
      '?sort=title',
      '?size=20',
      '?size=abc',
      '?page=0',
      '?page=1.5',
      '?page=10001',
      '?limit=10',
    ]
    for (const query of invalid) {
      expect((await list(query)).status, query).toBe(400)
    }
    expect(listJobListPage).toHaveBeenCalledOnce()
  })
})

describe('POST /admin/pipeline/jobs/:jobKey/retry', () => {
  const jobKey = 'transcribe-Synth_vid-1-large-v3'

  it('관리자 세션이 없으면 401이고 저장소를 부르지 않는다', async () => {
    const response = await postJobAction(jobKey, 'retry', null)
    expect(response.status).toBe(401)
    expect(retryFailedJob).not.toHaveBeenCalled()
  })

  it('FAILED 잡이면 200과 새 세대, FAILED가 아니면(없음 포함) 409다', async () => {
    retryFailedJob.mockResolvedValueOnce({ jobKey, generation: 2 }).mockResolvedValueOnce(null)
    const ok = await postJobAction(jobKey, 'retry')
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ jobKey, generation: 2 })

    const rejected = await postJobAction(jobKey, 'retry')
    expect(rejected.status).toBe(409)
    expect(await rejected.json()).toMatchObject({
      statusCode: 409,
      message: `FAILED·CANCELLED 상태의 잡이 아닙니다(없거나 다른 상태): ${jobKey}`,
    })
  })
})

describe('POST /admin/pipeline/jobs/:jobKey/rerun', () => {
  const jobKey = 'transcribe-Synth_vid-1-large-v3'

  it('관리자 세션이 없으면 401이고 저장소를 부르지 않는다', async () => {
    const response = await postJobAction(jobKey, 'rerun', null)
    expect(response.status).toBe(401)
    expect(rerunTranscribeJob).not.toHaveBeenCalled()
  })

  it('재전사하면 200과 새 세대, 재전사할 수 없으면 409와 안내다', async () => {
    rerunTranscribeJob.mockResolvedValueOnce({ jobKey, generation: 3 }).mockResolvedValueOnce(null)
    const ok = await postJobAction(jobKey, 'rerun')
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ jobKey, generation: 3 })
    expect(rerunTranscribeJob).toHaveBeenCalledWith(jobKey, expect.any(Date))

    const rejected = await postJobAction(jobKey, 'rerun')
    expect(rejected.status).toBe(409)
    expect(await rejected.json()).toMatchObject({
      statusCode: 409,
      message: `완료·실패·취소된 전사만 재전사할 수 있습니다(없거나 진행 중이거나 요약이 진행 중): ${jobKey}`,
    })
  })
})

describe('GET /admin/pipeline/videos/:videoId/result', () => {
  const jobKeys = {
    transcribe: 'transcribe-Synth_vid-1-large-v3',
    summarize: 'summarize-Synth_vid-1-large-v3--gemma4%3A12b',
  }

  it('관리자 세션이 없으면 401이고 저장소를 부르지 않는다', async () => {
    const response = await getResult('Synth_vid-1', '', null)
    expect(response.status).toBe(401)
    expect(findVideoJobKeys).not.toHaveBeenCalled()
  })

  it('videoId·세대 형식 오류와 알 수 없는 쿼리는 400이고 저장소를 부르지 않는다', async () => {
    // 데코레이터(경로 패턴·정수·하한)와 전역 파이프(알 수 없는 필드)마다 1행
    const invalid: [string, string][] = [
      ['short', ''],
      ['Synth_vid-1', '?transcriptGeneration=1.5'],
      ['Synth_vid-1', '?summaryGeneration=0'],
      ['Synth_vid-1', '?generation=1'],
    ]
    for (const [videoId, query] of invalid) {
      const response = await getResult(videoId, query)
      expect(response.status, `${videoId}${query}`).toBe(400)
    }
    expect(findVideoJobKeys).not.toHaveBeenCalled()
  })

  it('전사 잡이 없는 영상, 리비전이 없는 전사·요약 세대는 각각 다른 메시지의 404다', async () => {
    findVideoJobKeys.mockResolvedValueOnce(null)
    const noJob = await getResult('Synth_vid-1', '')
    expect(noJob.status).toBe(404)
    expect(((await noJob.json()) as { message: string }).message).toBe('전사 잡이 없는 영상입니다.')

    findVideoJobKeys.mockResolvedValue(jobKeys)
    listTranscriptGenerations.mockResolvedValue([1, 2])
    listSummaryGenerations.mockResolvedValue([1])
    loadTranscriptRevision.mockResolvedValue(transcriptView(2))
    loadSummaryRevision.mockResolvedValue(summaryView())
    const cases: [string, string][] = [
      ['?transcriptGeneration=3', '요청한 전사 세대의 결과가 없습니다.'],
      ['?summaryGeneration=2', '요청한 요약 세대의 결과가 없습니다.'],
    ]
    for (const [query, message] of cases) {
      const response = await getResult('Synth_vid-1', query)
      expect(response.status, query).toBe(404)
      expect(((await response.json()) as { message: string }).message).toBe(message)
    }
  })

  it('요청 세대(쿼리 문자열 → 정수)의 리비전과 세대 목록·제목을 계약 형태로 준다(no-store)', async () => {
    findVideoJobKeys.mockResolvedValue(jobKeys)
    findVideoTitle.mockResolvedValue('합성 영상 제목')
    listTranscriptGenerations.mockResolvedValue([1, 2])
    loadTranscriptRevision.mockResolvedValue(transcriptView(1))
    listSummaryGenerations.mockResolvedValue([1])
    loadSummaryRevision.mockResolvedValue(summaryView())

    const response = await getResult('Synth_vid-1', '?transcriptGeneration=1')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(findVideoJobKeys).toHaveBeenCalledExactlyOnceWith('Synth_vid-1')
    expect(loadTranscriptRevision).toHaveBeenCalledExactlyOnceWith(jobKeys.transcribe, 1)
    expect(loadSummaryRevision).toHaveBeenCalledExactlyOnceWith(jobKeys.summarize, 1)
    expect(await response.json()).toEqual({
      videoId: 'Synth_vid-1',
      title: '합성 영상 제목',
      transcript: { ...transcriptView(1), generations: [1, 2] },
      summary: { ...summaryView(), generations: [1] },
    })
  })

  function transcriptView(generation: number) {
    return {
      jobKey: jobKeys.transcribe,
      generation,
      whisperModel: 'large-v3',
      language: 'ko',
      createdAt: '2026-12-10T00:00:00.000Z',
      segments: [{ startSec: 0, endSec: 1.5, text: '합성 문장' }],
      repetition: null,
    }
  }

  function summaryView() {
    return {
      jobKey: jobKeys.summarize,
      generation: 1,
      summaryModel: 'gemma4:12b',
      createdAt: '2026-12-10T01:00:00.000Z',
      oneLine: '합성 한 줄 요약',
      keyPoints: [],
      details: [],
      terms: [],
      watchPoints: [],
      aiTech: [],
      generalTech: [],
    }
  }
})

function getResult(videoId: string, query: string, token: string | null = sessionToken) {
  return fetch(new URL(`/admin/pipeline/videos/${videoId}/result${query}`, jobsUrl), {
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
  })
}

function list(query: string) {
  return fetch(`${jobsUrl}${query}`, { headers: { authorization: `Bearer ${sessionToken}` } })
}

function postJobAction(
  jobKey: string,
  action: 'retry' | 'rerun',
  token: string | null = sessionToken,
) {
  return fetch(new URL(`/admin/pipeline/jobs/${jobKey}/${action}`, jobsUrl), {
    method: 'POST',
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
  })
}

function submit(body: unknown, token: string | null = sessionToken) {
  return fetch(jobsUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  })
}
