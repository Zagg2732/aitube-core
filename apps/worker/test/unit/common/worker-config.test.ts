// 워커 설정(src/common/config): 값 형식 검증(fail-closed), 비밀 미노출, env 파일 경로·권한 검사와 읽기, 설정 모듈.
import path from 'node:path'
import { Test } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  checkWorkerEnvFile,
  loadWorkerEnvFile,
  readWorkerConfig,
  readWorkerVersion,
  resolveWorkerEnvFile,
  WorkerConfigError,
} from '../../../src/common/config/worker-config.js'
import {
  WORKER_CONFIG,
  WORKER_VERSION,
  WorkerConfigModule,
} from '../../../src/common/config/worker-config.module.js'
import {
  isolateWorkerEnv,
  makeTempDir,
  removeTempDir,
  SYNTH_REDIS_PASSWORD,
  SYNTH_TOKEN,
  validWorkerEnv,
  writeEnvFile,
} from '../../support/worker-env.js'

const SCRATCH_ROOT = '/synth/aitube-worker/scratch'
const VALID = validWorkerEnv(SCRATCH_ROOT)

/** 던진 오류를 돌려준다(없으면 시험 실패) */
function caught(fn: () => unknown): Error {
  try {
    fn()
  } catch (error) {
    return error as Error
  }
  throw new Error('오류가 나지 않았습니다.')
}

describe('워커 설정 값(readWorkerConfig)', () => {
  it('올바른 값이면 API URL·토큰·Redis URL·작업 루트를 그대로(URL은 정규화해) 돌려준다', () => {
    expect(
      readWorkerConfig({ ...VALID, AITUBE_API_URL: ' https://api.synth.example/base ' }),
    ).toEqual({
      api: { url: 'https://api.synth.example/base', token: SYNTH_TOKEN, timeoutMs: 10_000 },
      redis: { url: `redis://:${SYNTH_REDIS_PASSWORD}@127.0.0.1:1` },
      scratchRoot: SCRATCH_ROOT,
    })
    expect(readWorkerConfig({ ...VALID, REDIS_URL: 'rediss://127.0.0.1:6380' }).redis.url).toBe(
      'rediss://127.0.0.1:6380',
    )
  })

  it.each([
    ['AITUBE_API_URL', 'AITUBE_API_URL이 없습니다.'],
    ['WORKER_TOKEN', 'WORKER_TOKEN이 없습니다.'],
    ['REDIS_URL', 'REDIS_URL이 없습니다.'],
    ['WORKER_SCRATCH_ROOT', 'WORKER_SCRATCH_ROOT가 없습니다.'],
  ])('필수값 %s가 없거나 비면 기동 실패한다(기본값으로 대신하지 않는다)', (name, message) => {
    const { [name]: _omitted, ...rest } = VALID
    expect(() => readWorkerConfig(rest)).toThrow(new WorkerConfigError(message))
    expect(() => readWorkerConfig({ ...VALID, [name]: '' })).toThrow(new WorkerConfigError(message))
  })

  it.each([
    ['ftp://api.synth.example', 'AITUBE_API_URL은 http:// 또는 https:// URL이어야 합니다.'],
    ['api.synth.example', 'AITUBE_API_URL은 http:// 또는 https:// URL이어야 합니다.'],
    ['http://', 'AITUBE_API_URL은 http:// 또는 https:// URL이어야 합니다.'],
    ['https://synth:secret@api.synth.example', 'AITUBE_API_URL에는 사용자 정보를 넣지 않습니다.'],
  ])('AITUBE_API_URL 형식 오류(%j)는 값 없이 거절한다', (value, message) => {
    const error = caught(() => readWorkerConfig({ ...VALID, AITUBE_API_URL: value }))
    expect(error).toEqual(new WorkerConfigError(message))
    expect(error.message).not.toContain('secret')
  })

  it.each([
    SYNTH_TOKEN.slice(1),
    `${SYNTH_TOKEN}A`,
    `${SYNTH_TOKEN.slice(1)}+`,
    `${SYNTH_TOKEN.slice(1)}=`,
    ` ${SYNTH_TOKEN.slice(1)}`,
    `${SYNTH_TOKEN} `,
  ])('WORKER_TOKEN이 43자 base64url이 아니면(%j) 거절하고 메시지에 토큰 값이 없다', (token) => {
    const error = caught(() => readWorkerConfig({ ...VALID, WORKER_TOKEN: token }))
    expect(error).toEqual(new WorkerConfigError('WORKER_TOKEN은 43자 base64url이어야 합니다.'))
    expect(error.message).not.toContain(token.trim())
    expect(error.message).not.toContain(SYNTH_TOKEN.slice(0, 10))
  })

  it.each([
    ['', 10_000],
    ['1000', 1000],
    ['25000', 25_000],
    ['60000', 60_000],
  ])('WORKER_API_TIMEOUT_MS %j는 api 요청 시간 상한 %i ms다(비면 기본 10초)', (raw, expected) => {
    expect(readWorkerConfig({ ...VALID, WORKER_API_TIMEOUT_MS: raw }).api.timeoutMs).toBe(expected)
  })

  it.each(['999', '60001', '0', '-1', '1.5', '1e4', ' 5000', 'abc'])(
    'WORKER_API_TIMEOUT_MS가 1000~60000 정수가 아니면(%j) 기동 실패한다',
    (raw) => {
      expect(() => readWorkerConfig({ ...VALID, WORKER_API_TIMEOUT_MS: raw })).toThrow(
        new WorkerConfigError('WORKER_API_TIMEOUT_MS는 1000~60000 사이의 정수여야 합니다.'),
      )
    },
  )

  it.each(['http://127.0.0.1:6379', 'redis://', `redis://:${SYNTH_REDIS_PASSWORD}@127.0.0.1 :1`])(
    'REDIS_URL이 redis://·rediss:// URL이 아니면(%j) 비밀번호 없이 거절한다',
    (url) => {
      const error = caught(() => readWorkerConfig({ ...VALID, REDIS_URL: url }))
      expect(error).toEqual(
        new WorkerConfigError('REDIS_URL은 redis:// 또는 rediss:// URL이어야 합니다.'),
      )
      expect(error.message).not.toContain(SYNTH_REDIS_PASSWORD)
    },
  )

  it.each(['relative/scratch', './scratch', '~/scratch'])(
    'WORKER_SCRATCH_ROOT가 절대 경로가 아니면(%j) 거절한다',
    (root) => {
      expect(() => readWorkerConfig({ ...VALID, WORKER_SCRATCH_ROOT: root })).toThrow(
        new WorkerConfigError('WORKER_SCRATCH_ROOT는 절대 경로여야 합니다.'),
      )
    },
  )

  it('워커 버전은 apps/worker/package.json의 version이다', () => {
    expect(readWorkerVersion()).toBe('0.0.0')
  })
})

describe('env 파일 경로(resolveWorkerEnvFile)', () => {
  it('WORKER_ENV_FILE이 없거나 비면 <홈>/.config/aitube-worker/env, 있으면 그 절대 경로를 쓴다', () => {
    const home = '/synth/home'
    expect(resolveWorkerEnvFile({}, home)).toBe('/synth/home/.config/aitube-worker/env')
    expect(resolveWorkerEnvFile({ WORKER_ENV_FILE: '' }, home)).toBe(
      '/synth/home/.config/aitube-worker/env',
    )
    expect(resolveWorkerEnvFile({ WORKER_ENV_FILE: '/synth/etc/worker.env' }, home)).toBe(
      '/synth/etc/worker.env',
    )
  })

  it('WORKER_ENV_FILE이 상대 경로면 작업 디렉터리에 따라 달라지므로 거절한다', () => {
    expect(() => resolveWorkerEnvFile({ WORKER_ENV_FILE: 'worker.env' }, '/synth/home')).toThrow(
      new WorkerConfigError('WORKER_ENV_FILE은 절대 경로여야 합니다.'),
    )
  })
})

describe('env 파일 권한(checkWorkerEnvFile)', () => {
  let dir: string
  beforeEach(() => {
    dir = makeTempDir()
  })
  afterEach(() => removeTempDir(dir))

  it('파일이 없으면 false(프로세스 환경만 쓴다)', () => {
    expect(checkWorkerEnvFile(path.join(dir, 'absent.env'))).toBe(false)
  })

  it.each([
    ['0600', 0o600],
    ['0400', 0o400],
  ])('권한 %s(0600 이하)는 허용한다', (_label, mode) => {
    expect(checkWorkerEnvFile(writeEnvFile(path.join(dir, 'env'), VALID, mode))).toBe(true)
  })

  it.each([
    ['0644', 0o644],
    ['0640', 0o640],
    ['0604', 0o604],
    ['0660', 0o660],
    ['0700', 0o700],
    ['0666', 0o666],
  ])('권한 %s(0600보다 넓음)는 거절하고 메시지에 경로·값이 없다', (_label, mode) => {
    const file = writeEnvFile(path.join(dir, 'env'), VALID, mode)
    const error = caught(() => checkWorkerEnvFile(file))
    expect(error).toEqual(
      new WorkerConfigError(
        'WORKER_ENV_FILE 권한은 0600 이하여야 합니다(그룹·기타 접근 불가: chmod 600).',
      ),
    )
    expect(error.message).not.toContain(dir)
    expect(error.message).not.toContain(SYNTH_TOKEN)
  })

  it('디렉터리 등 일반 파일이 아니면 거절한다', () => {
    expect(() => checkWorkerEnvFile(dir)).toThrow(
      new WorkerConfigError('WORKER_ENV_FILE은 일반 파일이어야 합니다.'),
    )
  })
})

describe('env 파일 읽기(loadWorkerEnvFile)', () => {
  let dir: string
  let restoreEnv: () => void
  beforeEach(() => {
    dir = makeTempDir()
    restoreEnv = isolateWorkerEnv()
  })
  afterEach(() => {
    restoreEnv()
    removeTempDir(dir)
  })

  it('0600 파일을 process.env로 읽어 설정이 통과한다', () => {
    process.env.WORKER_ENV_FILE = writeEnvFile(path.join(dir, 'env'), VALID, 0o600)
    expect(loadWorkerEnvFile('/synth/unused-home')).toBe(true)
    expect(readWorkerConfig().api.token).toBe(SYNTH_TOKEN)
  })

  it('WORKER_ENV_FILE이 없으면 <홈>/.config/aitube-worker/env를 읽는다(홈은 임시 디렉터리)', () => {
    writeEnvFile(path.join(dir, '.config', 'aitube-worker', 'env'), VALID, 0o600)
    expect(loadWorkerEnvFile(dir)).toBe(true)
    expect(process.env.WORKER_SCRATCH_ROOT).toBe(SCRATCH_ROOT)
  })

  it('이미 프로세스 환경에 있는 변수는 파일 값으로 덮어쓰지 않는다(프로세스 환경 우선)', () => {
    process.env.WORKER_ENV_FILE = writeEnvFile(path.join(dir, 'env'), VALID, 0o600)
    process.env.AITUBE_API_URL = 'https://override.synth.example/'
    loadWorkerEnvFile('/synth/unused-home')
    expect(readWorkerConfig().api.url).toBe('https://override.synth.example/')
  })

  it('파일이 없으면 false이고 프로세스 환경만 쓴다', () => {
    process.env.WORKER_ENV_FILE = path.join(dir, 'absent.env')
    expect(loadWorkerEnvFile('/synth/unused-home')).toBe(false)
    expect(process.env.WORKER_TOKEN).toBeUndefined()
  })

  it('0644 파일은 읽기 전에 거절해 어떤 값도 환경에 들어가지 않는다', () => {
    process.env.WORKER_ENV_FILE = writeEnvFile(path.join(dir, 'env'), VALID, 0o644)
    const error = caught(() => loadWorkerEnvFile('/synth/unused-home'))
    expect(error).toBeInstanceOf(WorkerConfigError)
    expect(error.message).not.toContain(SYNTH_TOKEN)
    expect(process.env.WORKER_TOKEN).toBeUndefined()
  })
})

describe('워커 설정 모듈(WorkerConfigModule)', () => {
  let dir: string
  let restoreEnv: () => void
  beforeEach(() => {
    dir = makeTempDir()
    restoreEnv = isolateWorkerEnv()
  })
  afterEach(() => {
    restoreEnv()
    removeTempDir(dir)
  })

  it('env 파일을 읽은 뒤 검증한 설정과 버전을 토큰으로 제공한다', async () => {
    process.env.WORKER_ENV_FILE = writeEnvFile(path.join(dir, 'env'), VALID, 0o600)
    const moduleRef = await Test.createTestingModule({ imports: [WorkerConfigModule] }).compile()
    expect(moduleRef.get(WORKER_CONFIG)).toEqual(readWorkerConfig(VALID))
    expect(moduleRef.get(WORKER_VERSION)).toBe('0.0.0')
    await moduleRef.close()
  })

  it('env 파일 권한이 넓으면 모듈을 만들지 못한다(fail-closed)', async () => {
    process.env.WORKER_ENV_FILE = writeEnvFile(path.join(dir, 'env'), VALID, 0o644)
    await expect(
      Test.createTestingModule({ imports: [WorkerConfigModule] }).compile(),
    ).rejects.toThrow(WorkerConfigError)
  })
})
