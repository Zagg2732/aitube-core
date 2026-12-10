// CLI(src/cli.ts) 단위 테스트: 명령 분기·출력·종료 코드는 가짜 컨텍스트로, 명령별 모듈 구성은 실제 모듈 배선(@nestjs/testing)으로 확인한다.
// DB·Mongo·YouTube에 접속하지 않는다(모듈은 부팅 때 연결하지 않음).
import type { INestApplicationContext } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { describe, expect, it, vi } from 'vitest'
import { CLOSE_FAILED_MESSAGE, COMMANDS, type CreateContext, runCli, USAGE } from '../../src/cli.js'
import {
  HTTP_CONFIG,
  LEASE_CONFIG,
  MONGO_CONFIG,
  REDIS_CONFIG,
  YOUTUBE_CONFIG,
} from '../../src/common/config/api-config.module.js'
import { DatabaseModule, DB } from '../../src/common/database/database.module.js'
import { MongoModule } from '../../src/common/mongo/mongo.module.js'
import { DiscoveryModule } from '../../src/modules/discovery/discovery.module.js'
import { DiscoveryService } from '../../src/modules/discovery/discovery.service.js'
import {
  PipelineSettingsModule,
  PipelineWorkerModule,
} from '../../src/modules/pipeline/pipeline.module.js'
import {
  PipelineCompletionService,
  PipelineLeaseService,
  PipelineSettingsError,
  PipelineSettingsService,
  PipelineWorkerService,
  WorkerRegistrationError,
} from '../../src/modules/pipeline/pipeline.service.js'
import type { PipelineSettingsRepository } from '../../src/modules/pipeline/repository/pipeline-settings.repository.js'

/** 종료 실패 출력에 실리면 안 되는 비밀·원인 */
const CLOSE_SECRET_PATTERN = /synthClosePw|synth-close-cause|mongodb:/
/** 명령·종료 실패 출력에 실리면 안 되는 비밀·원인 */
const COMMAND_SECRET_PATTERN = /synthClosePw|synth-close-cause|synth-command-cause/

type FakeService = Partial<
  Record<
    keyof DiscoveryService | keyof PipelineWorkerService | keyof PipelineSettingsService,
    unknown
  >
>

describe('CLI 명령 분기', () => {
  it.each([
    [[]],
    [['discovery:unknown']],
    [['toString']],
    [['db:migrate', 'extra']],
    [['worker:register']],
  ])(
    '모르는 명령·인자 없음·인자 개수 불일치(%j)면 사용법을 출력하고 컨텍스트 없이 exit 1',
    async (args) => {
      const { lines, out } = output()
      const { create } = fakeContext({})

      expect(await runCli(args, out, create)).toBe(1)
      expect(lines.error).toEqual([USAGE])
      expect(create).not.toHaveBeenCalled()
    },
  )

  it('일곱 명령을 인식하고 명령별 모듈 구성만으로 실제 배선이 완성된다(db:migrate는 DB만·HTTP·Mongo·YouTube 설정 불필요, discovery는 DB·Mongo·DiscoveryService)', async () => {
    expect(new Set(Object.keys(COMMANDS))).toEqual(
      new Set([
        'db:migrate',
        'discovery:fetch',
        'discovery:uploads',
        'discovery:reevaluate',
        'worker:register',
        'worker:revoke',
        'settings:summary-model',
      ]),
    )
    expect(USAGE).toContain('worker:register <워커ID>')
    expect(USAGE).toContain('settings:summary-model <모델>')

    expect(new Set(COMMANDS['db:migrate'].imports)).toEqual(new Set([DatabaseModule]))
    // db:migrate는 HTTP·Mongo·YouTube 설정을 만들지 않는다: 잘못된 PORT·MONGODB_URI, 키 없음과 무관하게 뜬다
    vi.stubEnv('PORT', 'not-a-port')
    vi.stubEnv('MONGODB_URI', 'not-a-mongo-uri')
    vi.stubEnv('YOUTUBE_API_KEY', '')
    let migrate: TestingModule | undefined
    try {
      migrate = await Test.createTestingModule({
        imports: COMMANDS['db:migrate'].imports,
      }).compile()
      expect(migrate.get(DB)).toBeDefined()
      expect(() => migrate?.get(DiscoveryService)).toThrow()
      for (const token of [HTTP_CONFIG, MONGO_CONFIG, YOUTUBE_CONFIG]) {
        expect(() => migrate?.get(token)).toThrow()
      }
    } finally {
      await migrate?.close()
      vi.unstubAllEnvs()
    }

    for (const name of ['discovery:fetch', 'discovery:uploads', 'discovery:reevaluate']) {
      expect(new Set(COMMANDS[name].imports)).toEqual(
        new Set([DatabaseModule, MongoModule, DiscoveryModule]),
      )
      const discovery = await Test.createTestingModule({
        imports: COMMANDS[name].imports,
      }).compile()
      try {
        expect(discovery.get(DiscoveryService)).toBeInstanceOf(DiscoveryService)
      } finally {
        await discovery.close()
      }
    }
  })
})

describe('CLI 워커 명령(worker:register·worker:revoke)', () => {
  it('DB와 워커 모듈만 쓰고, HTTP·Mongo·YouTube·Redis·lease 설정이 잘못되거나 없어도 실제 배선이 완성된다', async () => {
    for (const name of ['worker:register', 'worker:revoke']) {
      expect(new Set(COMMANDS[name].imports)).toEqual(
        new Set([DatabaseModule, PipelineWorkerModule]),
      )
      expect(COMMANDS[name].params).toEqual(['<워커ID>'])
    }
    vi.stubEnv('PORT', 'not-a-port')
    vi.stubEnv('LEASE_TTL_MS', 'not-a-number')
    vi.stubEnv('REDIS_URL', '')
    let worker: TestingModule | undefined
    try {
      worker = await Test.createTestingModule({
        imports: COMMANDS['worker:register'].imports,
      }).compile()
      expect(worker.get(PipelineWorkerService)).toBeInstanceOf(PipelineWorkerService)
      expect(() => worker?.get(PipelineLeaseService)).toThrow()
      for (const token of [HTTP_CONFIG, MONGO_CONFIG, YOUTUBE_CONFIG, REDIS_CONFIG, LEASE_CONFIG]) {
        expect(() => worker?.get(token)).toThrow()
      }
    } finally {
      await worker?.close()
      vi.unstubAllEnvs()
    }
  })

  it('worker:register는 서비스가 만든 토큰을 한 번만 출력하고 exit 0', async () => {
    const { lines, out } = output()
    const registerWorker = vi.fn(async () => 'T'.repeat(43))
    const { create, close } = fakeContext({ registerWorker })

    expect(await runCli(['worker:register', 'worker-a'], out, create)).toBe(0)
    expect(create).toHaveBeenCalledWith(COMMANDS['worker:register'].imports)
    expect(registerWorker).toHaveBeenCalledWith('worker-a')
    expect(lines.log.join('\n').split('T'.repeat(43))).toHaveLength(2)
    expect(lines.log[1]).toBe(`토큰: ${'T'.repeat(43)}`)
    expect(lines.error).toEqual([])
    expect(close).toHaveBeenCalledOnce()
  })

  it('worker:revoke는 폐기 완료를 출력하고, 서비스 거절(미등록·이미 폐기)은 그 메시지 한 줄 + exit 1', async () => {
    const ok = output()
    const revokeWorker = vi.fn(async () => {})
    expect(
      await runCli(['worker:revoke', 'worker-a'], ok.out, fakeContext({ revokeWorker }).create),
    ).toBe(0)
    expect(revokeWorker).toHaveBeenCalledWith('worker-a')
    expect(ok.lines.log).toEqual([
      '워커 worker-a 폐기 완료. 이 워커의 내부 API 요청은 이제 401입니다.',
    ])

    const failed = output()
    const message = '등록되지 않았거나 이미 폐기된 워커입니다: worker-b'
    const { create } = fakeContext({
      revokeWorker: async () => {
        throw new WorkerRegistrationError(message)
      },
    })
    expect(await runCli(['worker:revoke', 'worker-b'], failed.out, create)).toBe(1)
    expect(failed.lines.error).toEqual([message])
  })
})

describe('CLI 설정 명령(settings:summary-model)', () => {
  it('DB와 설정 모듈만 쓰고, HTTP·Mongo·YouTube·Redis·lease 설정이 잘못되거나 없어도 실제 배선이 완성된다', async () => {
    expect(new Set(COMMANDS['settings:summary-model'].imports)).toEqual(
      new Set([DatabaseModule, PipelineSettingsModule]),
    )
    expect(COMMANDS['settings:summary-model'].params).toEqual(['<모델>'])
    vi.stubEnv('PORT', 'not-a-port')
    vi.stubEnv('LEASE_TTL_MS', 'not-a-number')
    vi.stubEnv('REDIS_URL', '')
    let settings: TestingModule | undefined
    try {
      settings = await Test.createTestingModule({
        imports: COMMANDS['settings:summary-model'].imports,
      }).compile()
      expect(settings.get(PipelineSettingsService)).toBeInstanceOf(PipelineSettingsService)
      expect(() => settings?.get(PipelineCompletionService)).toThrow()
      expect(() => settings?.get(PipelineWorkerService)).toThrow()
      for (const token of [HTTP_CONFIG, MONGO_CONFIG, YOUTUBE_CONFIG, REDIS_CONFIG, LEASE_CONFIG]) {
        expect(() => settings?.get(token)).toThrow()
      }
    } finally {
      await settings?.close()
      vi.unstubAllEnvs()
    }
  })

  it('바꾼 값과 이전 값을 출력하고 exit 0, 서비스 거절은 그 메시지 한 줄 + exit 1', async () => {
    const ok = output()
    const updateSummaryModel = vi.fn(async (model: string) => ({
      previous: 'gemma4:12b',
      current: model,
    }))
    expect(
      await runCli(
        ['settings:summary-model', 'qwen3:14b'],
        ok.out,
        fakeContext({ updateSummaryModel }).create,
      ),
    ).toBe(0)
    expect(updateSummaryModel).toHaveBeenCalledWith('qwen3:14b')
    expect(ok.lines.log).toEqual([
      '요약 모델: gemma4:12b → qwen3:14b',
      '이후 만들어지는 summarize 잡부터 적용됩니다(이미 만든 잡은 그대로).',
    ])

    const failed = output()
    const message = 'pipeline 설정 행이 없습니다. db:migrate를 먼저 실행하세요.'
    const { create } = fakeContext({
      updateSummaryModel: async () => {
        throw new PipelineSettingsError(message)
      },
    })
    expect(await runCli(['settings:summary-model', 'qwen3:14b'], failed.out, create)).toBe(1)
    expect(failed.lines.error).toEqual([message])
  })

  // 패턴 자체의 경우는 @aitube/job-contracts 시험이 본다. 여기서는 서비스가 저장소 전에 거절하는지만 본다
  it('모델 이름 패턴이 틀리면 저장소를 부르지 않고 거절한다', async () => {
    const repository = { updateSummaryModel: vi.fn(async () => 'gemma4:12b') }
    const service = new PipelineSettingsService(
      repository as unknown as PipelineSettingsRepository,
      { now: () => new Date(0) },
    )
    await expect(service.updateSummaryModel('gemma4;rm')).rejects.toBeInstanceOf(
      PipelineSettingsError,
    )
    expect(repository.updateSummaryModel).not.toHaveBeenCalled()
    await expect(service.updateSummaryModel('org/model-v2.1:7b')).resolves.toEqual({
      previous: 'gemma4:12b',
      current: 'org/model-v2.1:7b',
    })
  })
})

describe('CLI 출력·종료 코드', () => {
  it('discovery:fetch는 검색·판정·저장·쿼터 요약을 출력하고 exit 0, 컨텍스트를 닫는다', async () => {
    const { lines, out } = output()
    const { create, close } = fakeContext({
      fetchChannels: async () => ({
        searchCount: 5,
        uniqueChannelCount: 3,
        evaluatedCount: 3,
        counts: { pass: 1, review: 1, reject: 1 },
        written: 2,
        estimatedQuotaUnits: 101,
      }),
    })

    expect(await runCli(['discovery:fetch'], out, create)).toBe(0)
    expect(create).toHaveBeenCalledWith(COMMANDS['discovery:fetch'].imports)
    expect(lines.log).toEqual([
      '검색 결과 5건 · 고유 채널 3개 · 상세 3개',
      '판정 pass 1 · review 1 · reject 1 · DB 저장 2개 (더 최근 수집본이 있어 건너뜀 1개)',
      '사용 쿼터 추정: 101 units',
    ])
    expect(close).toHaveBeenCalledOnce()
  })

  it('discovery:uploads는 쿼터 중단·실패를 stderr에, 요약을 stdout에 출력한다', async () => {
    const { lines, out } = output()
    const { create } = fakeContext({
      fetchUploads: async () => ({
        targetCount: 3,
        succeeded: 1,
        failures: [{ channelId: 'UCsynthB', reason: 'YouTube API playlistItems 404' }],
        videoCount: 4,
        calls: 3,
        quotaStop: { message: '쿼터 초과', at: 3 },
      }),
    })

    expect(await runCli(['discovery:uploads'], out, create)).toBe(0)
    expect(lines.error).toEqual([
      '쿼터 초과 (3/3번째 채널에서 중단)',
      '실패 UCsynthB: YouTube API playlistItems 404',
    ])
    expect(lines.log).toEqual([
      '대상 채널 3개 · 성공 1 · 실패 1 · 영상 저장 4건',
      '사용 쿼터 추정: 3 units',
    ])
  })

  it('discovery:reevaluate는 갱신·건너뜀·변경 수와 이전·이후 집계를 출력한다', async () => {
    const { lines, out } = output()
    const { create } = fakeContext({
      reevaluate: async () => ({
        ruleVersion: 'v1',
        evaluatedCount: 3,
        updatedCount: 2,
        skipped: 1,
        changedCount: 1,
        before: { pass: 1, review: 0, reject: 2 },
        after: { pass: 2, review: 0, reject: 1 },
      }),
    })

    expect(await runCli(['discovery:reevaluate'], out, create)).toBe(0)
    expect(lines.log).toEqual([
      '재평가 3개 (규칙 v1) · 갱신 2 · 건너뜀 1(읽은 뒤 다시 수집됨) · 판정 변경 1개',
      '이전: pass 1 · review 0 · reject 2',
      '이후: pass 2 · review 0 · reject 1',
    ])
  })

  it('명령이 실패하면 정제된 메시지 한 줄만 stderr에 출력하고 exit 1, 컨텍스트는 닫는다', async () => {
    const { lines, out } = output()
    const failure = new Error('MongoDB 연결 실패: [REDACTED]', { cause: new Error('secret-cause') })
    const { create, close } = fakeContext({
      fetchChannels: async () => {
        throw failure
      },
    })

    expect(await runCli(['discovery:fetch'], out, create)).toBe(1)
    expect(lines.error).toEqual(['MongoDB 연결 실패: [REDACTED]'])
    expect(lines.log).toEqual([])
    expect(close).toHaveBeenCalledOnce()
  })

  it('Drizzle 쿼리 오류는 SQL을 빼고 오류 코드만 출력한다(컨텍스트 생성 실패 포함)', async () => {
    const { lines, out } = output()
    const drizzleError = Object.assign(new Error('Failed query: select * from secret_table'), {
      query: 'select * from secret_table',
      cause: { code: 'ECONNREFUSED' },
    })
    const create = vi.fn<CreateContext>(async () => {
      throw drizzleError
    })

    expect(await runCli(['db:migrate'], out, create)).toBe(1)
    expect(create).toHaveBeenCalledWith(COMMANDS['db:migrate'].imports)
    expect(lines.error).toEqual(['Postgres 쿼리 실패(코드 ECONNREFUSED)'])
  })
})

describe('CLI 종료(app.close) 실패', () => {
  const reevaluateResult = {
    ruleVersion: 'v1',
    evaluatedCount: 0,
    updatedCount: 0,
    skipped: 0,
    changedCount: 0,
    before: { pass: 0, review: 0, reject: 0 },
    after: { pass: 0, review: 0, reject: 0 },
  }

  it('명령은 성공하고 종료만 실패하면 throw하지 않고 정제된 한 줄 + exit 1', async () => {
    const { lines, out } = output()
    const { create, close } = fakeContext({ reevaluate: async () => reevaluateResult })
    close.mockRejectedValue(closeError())

    expect(await runCli(['discovery:reevaluate'], out, create)).toBe(1)
    expect(close).toHaveBeenCalledOnce()
    expect(lines.error).toEqual([CLOSE_FAILED_MESSAGE])
    expect(lines.log).toHaveLength(3)
    expect(lines.error.join('\n')).not.toMatch(CLOSE_SECRET_PATTERN)
  })

  it('명령과 종료가 함께 실패해도 명령 오류 한 줄만 출력하고 exit 1, 종료는 시도한다', async () => {
    const { lines, out } = output()
    const { create, close } = fakeContext({
      fetchChannels: async () => {
        throw new Error('Postgres 사전 점검 실패(코드 ECONNREFUSED)', {
          cause: new Error('synth-command-cause'),
        })
      },
    })
    close.mockRejectedValue(closeError())

    expect(await runCli(['discovery:fetch'], out, create)).toBe(1)
    expect(close).toHaveBeenCalledOnce()
    expect(lines.error).toEqual(['Postgres 사전 점검 실패(코드 ECONNREFUSED)'])
    expect(lines.error.join('\n')).not.toMatch(COMMAND_SECRET_PATTERN)
  })
})

function output() {
  const lines = { log: [] as string[], error: [] as string[] }
  return {
    lines,
    out: {
      log: (line: string) => lines.log.push(line),
      error: (line: string) => lines.error.push(line),
    },
  }
}

/** 가짜 컨텍스트: get은 DiscoveryService·PipelineWorkerService·PipelineSettingsService 자리에 가짜 서비스를 돌려준다 */
function fakeContext(service: FakeService) {
  const close = vi.fn(async () => {})
  const app = { get: vi.fn(() => service), close } as unknown as INestApplicationContext
  const create = vi.fn<CreateContext>(async () => app)
  return { app, close, create }
}

/** 접속 정보가 섞인 종료 오류(출력되면 안 됨) */
function closeError(): Error {
  return new Error('close failed mongodb://synth:synthClosePw@127.0.0.1:1', {
    cause: new Error('synth-close-cause'),
  })
}
