// 워커 설정(src/common/config): 값 형식 검증(fail-closed), 비밀 미노출, env 파일 경로·권한 검사와 읽기, 설정 모듈.
import path from 'node:path'
import { Test } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  loadWorkerEnvFile,
  readWorkerConfig,
  readWorkerVersion,
  resolveWorkerEnvFile,
  validateWorkerEnvFile,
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
  SYNTH_SUMMARY_CONTEXT_LENGTH,
  SYNTH_TOKEN,
  SYNTH_WHISPER_MODELS_DIR,
  validWorkerEnv,
  writeEnvFile,
} from '../../support/worker-env.js'

const SCRATCH_ROOT = '/synth/aitube-worker/scratch'
const SYNTH_HOME = '/synth/home'
const DEFAULT_AUDIO_CACHE_DIR = '/synth/home/Library/Caches/aitube-worker/audio'
const SYNTH_WINDOWS_HOME = 'C:\\Users\\synth'
/** 두 플랫폼의 자식 환경 후보를 모두 담은 합성 프로세스 환경 */
const SYNTH_PROCESS_ENV = {
  PATH: '/synth/bin',
  HOME: SYNTH_HOME,
  TMPDIR: '/synth/tmp',
  LANG: 'C.UTF-8',
  SYSTEMROOT: 'C:\\Windows',
  USERPROFILE: SYNTH_WINDOWS_HOME,
  TEMP: 'C:\\Temp',
  TMP: 'C:\\Temp',
}
const VALID = validWorkerEnv(SCRATCH_ROOT)

describe('워커 설정 값(readWorkerConfig)', () => {
  it('올바른 값이면 API URL·토큰·Redis URL·작업 루트·모델 폴더·오디오 캐시 기본 경로를 돌려준다', () => {
    expect(
      readWorkerConfig(
        { ...VALID, AITUBE_API_URL: ' https://api.synth.example/base ' },
        SYNTH_HOME,
      ),
    ).toEqual({
      api: { url: 'https://api.synth.example/base', token: SYNTH_TOKEN, timeoutMs: 10_000 },
      redis: { url: `redis://:${SYNTH_REDIS_PASSWORD}@127.0.0.1:1` },
      queue: { retryDelayMs: 15_000 },
      child: {
        whisperModelsDir: SYNTH_WHISPER_MODELS_DIR,
        audioCacheDir: DEFAULT_AUDIO_CACHE_DIR,
        summaryContextLength: SYNTH_SUMMARY_CONTEXT_LENGTH,
        env: {},
      },
      downloadSlot: {
        key: 'aitube:worker:download-slot',
        ttlMs: 30_000,
        retryMs: 1000,
        gapMs: 60_000,
      },
      liveness: { url: null, intervalMs: 60_000, timeoutMs: 10_000 },
      scratchRoot: SCRATCH_ROOT,
    })
    expect(
      readWorkerConfig({ ...VALID, REDIS_URL: 'rediss://127.0.0.1:6380' }, SYNTH_HOME).redis.url,
    ).toBe('rediss://127.0.0.1:6380')
  })

  it.each([
    ['AITUBE_API_URL', 'AITUBE_API_URL이 없습니다.'],
    ['WORKER_TOKEN', 'WORKER_TOKEN이 없습니다.'],
    ['REDIS_URL', 'REDIS_URL이 없습니다.'],
    ['WORKER_SCRATCH_ROOT', 'WORKER_SCRATCH_ROOT가 없습니다.'],
    ['WORKER_WHISPER_MODELS_DIR', 'WORKER_WHISPER_MODELS_DIR가 없습니다.'],
    ['WORKER_SUMMARY_CONTEXT_LENGTH', 'WORKER_SUMMARY_CONTEXT_LENGTH가 없습니다.'],
  ])('필수값 %s가 없거나 비면 기동 실패한다(기본값으로 대신하지 않는다)', (name, message) => {
    const { [name]: _omitted, ...rest } = VALID
    expect(() => readWorkerConfig(rest)).toThrow(new WorkerConfigError(message))
    expect(() => readWorkerConfig({ ...VALID, [name]: '' })).toThrow(new WorkerConfigError(message))
  })

  it.each([
    ['ftp://api.synth.example', 'AITUBE_API_URL은 http:// 또는 https:// URL이어야 합니다.'],
    ['api.synth.example', 'AITUBE_API_URL은 http:// 또는 https:// URL이어야 합니다.'],
    ['https://synth:secret@api.synth.example', 'AITUBE_API_URL에는 사용자 정보를 넣지 않습니다.'],
  ])('AITUBE_API_URL 형식 오류(%j)는 값 없이 거절한다', (value, message) => {
    expect(() => readWorkerConfig({ ...VALID, AITUBE_API_URL: value })).toThrow(
      new WorkerConfigError(message),
    )
  })

  it.each([
    // 계약 형식(WORKER_TOKEN_PATTERN)의 경계는 계약 패키지 시험이 맡는다
    `${SYNTH_TOKEN.slice(1)}+`,
    // 앞뒤 공백을 자르지 않는다
    `${SYNTH_TOKEN} `,
  ])('WORKER_TOKEN이 43자 base64url이 아니면(%j) 값 없이 거절한다', (token) => {
    expect(() => readWorkerConfig({ ...VALID, WORKER_TOKEN: token })).toThrow(
      new WorkerConfigError('WORKER_TOKEN은 43자 base64url이어야 합니다.'),
    )
  })

  it('WORKER_HEARTBEAT_URL은 비면 끄고(null), https URL이면 그 주소다', () => {
    expect(readWorkerConfig(VALID).liveness.url).toBeNull()
    expect(
      readWorkerConfig({ ...VALID, WORKER_HEARTBEAT_URL: ' https://hb.synth.example/ping/abc ' })
        .liveness.url,
    ).toBe('https://hb.synth.example/ping/abc')
  })

  it.each([
    'http://hb.synth.example/ping/abc',
    'https://user:pw@hb.synth.example/ping/abc',
    'not a url',
  ])('WORKER_HEARTBEAT_URL이 사용자 정보 없는 https URL이 아니면(%j) 값 없이 거절한다', (raw) => {
    expect(() => readWorkerConfig({ ...VALID, WORKER_HEARTBEAT_URL: raw })).toThrow(
      new WorkerConfigError('WORKER_HEARTBEAT_URL은 사용자 정보 없는 https:// URL이어야 합니다.'),
    )
  })

  it.each([
    ['', 10_000],
    ['1000', 1000],
    ['60000', 60_000],
  ])('WORKER_API_TIMEOUT_MS %j는 api 요청 시간 상한 %i ms다(비면 기본 10초)', (raw, expected) => {
    expect(readWorkerConfig({ ...VALID, WORKER_API_TIMEOUT_MS: raw }).api.timeoutMs).toBe(expected)
  })

  it.each(['999', '60001', '1e4', ' 5000', 'abc'])(
    'WORKER_API_TIMEOUT_MS가 1000~60000 정수가 아니면(%j) 기동 실패한다',
    (raw) => {
      expect(() => readWorkerConfig({ ...VALID, WORKER_API_TIMEOUT_MS: raw })).toThrow(
        new WorkerConfigError('WORKER_API_TIMEOUT_MS는 1000~60000 사이의 정수여야 합니다.'),
      )
    },
  )

  it.each([
    ['', 15_000],
    ['1000', 1000],
    ['600000', 600_000],
  ])('WORKER_RETRY_DELAY_MS %j는 잡 미룸 기본 간격 %i ms다(비면 기본 15초)', (raw, expected) => {
    expect(readWorkerConfig({ ...VALID, WORKER_RETRY_DELAY_MS: raw }).queue.retryDelayMs).toBe(
      expected,
    )
  })

  it.each(['999', '600001'])('WORKER_RETRY_DELAY_MS가 범위 밖(%j)이면 기동 실패한다', (raw) => {
    expect(() => readWorkerConfig({ ...VALID, WORKER_RETRY_DELAY_MS: raw })).toThrow(
      new WorkerConfigError('WORKER_RETRY_DELAY_MS는 1000~600000 사이의 정수여야 합니다.'),
    )
  })

  // 포트 오타는 ioredis가 원문(비밀번호 포함)을 담은 예외로 던지던 입력이다
  // 대문자 스킴은 ioredis가 TLS를 켜지 않는다
  it.each([
    'http://127.0.0.1:6379',
    `redis://:${SYNTH_REDIS_PASSWORD}@127.0.0.1:63a79`,
    `REDISS://:${SYNTH_REDIS_PASSWORD}@127.0.0.1:6380`,
  ])('REDIS_URL이 redis://·rediss:// URL이 아니면(%j) 비밀번호 없이 거절한다', (url) => {
    expect(() => readWorkerConfig({ ...VALID, REDIS_URL: url })).toThrow(
      new WorkerConfigError('REDIS_URL은 redis:// 또는 rediss:// URL이어야 합니다.'),
    )
  })

  it('WORKER_SUMMARY_CONTEXT_LENGTH는 양의 정수면 그 값이다(최소 1)', () => {
    expect(
      readWorkerConfig({ ...VALID, WORKER_SUMMARY_CONTEXT_LENGTH: '1' }).child.summaryContextLength,
    ).toBe(1)
  })

  // 0(경계), 10진 숫자가 아닌 표기
  it.each(['0', '1e5'])(
    'WORKER_SUMMARY_CONTEXT_LENGTH가 양의 정수가 아니면(%j) 기동 실패한다',
    (raw) => {
      expect(() => readWorkerConfig({ ...VALID, WORKER_SUMMARY_CONTEXT_LENGTH: raw })).toThrow(
        new WorkerConfigError('WORKER_SUMMARY_CONTEXT_LENGTH는 양의 정수여야 합니다.'),
      )
    },
  )

  it('WORKER_WHISPER_MODELS_DIR가 상대 경로면 거절한다', () => {
    expect(() => readWorkerConfig({ ...VALID, WORKER_WHISPER_MODELS_DIR: 'synth/models' })).toThrow(
      new WorkerConfigError('WORKER_WHISPER_MODELS_DIR는 절대 경로여야 합니다.'),
    )
  })

  it.each(['relative/scratch', '~/scratch'])(
    'WORKER_SCRATCH_ROOT가 절대 경로가 아니면(%j) 거절한다',
    (root) => {
      expect(() => readWorkerConfig({ ...VALID, WORKER_SCRATCH_ROOT: root }, SYNTH_HOME)).toThrow(
        new WorkerConfigError('WORKER_SCRATCH_ROOT는 절대 경로여야 합니다.'),
      )
    },
  )

  it('WORKER_AUDIO_CACHE_DIR는 비면 기본 경로(<홈>/Library/Caches/aitube-worker/audio), 절대 경로면 그 값을 쓴다', () => {
    expect(
      readWorkerConfig({ ...VALID, WORKER_AUDIO_CACHE_DIR: '' }, SYNTH_HOME, 'darwin').child
        .audioCacheDir,
    ).toBe(DEFAULT_AUDIO_CACHE_DIR)
    // 접두사가 같은 형제 폴더는 scratch 루트 밖이라 허용한다
    const sibling = `${SCRATCH_ROOT}-audio`
    expect(
      readWorkerConfig({ ...VALID, WORKER_AUDIO_CACHE_DIR: sibling }, SYNTH_HOME).child
        .audioCacheDir,
    ).toBe(sibling)
  })

  it('Windows에서 WORKER_AUDIO_CACHE_DIR가 비면 %LOCALAPPDATA%\\aitube-worker\\audio이고, LOCALAPPDATA가 없으면 <홈>\\AppData\\Local 아래다', () => {
    expect(
      readWorkerConfig({ ...VALID, LOCALAPPDATA: 'E:\\ProfileData' }, SYNTH_WINDOWS_HOME, 'win32')
        .child.audioCacheDir,
    ).toBe('E:\\ProfileData\\aitube-worker\\audio')
    expect(readWorkerConfig(VALID, SYNTH_WINDOWS_HOME, 'win32').child.audioCacheDir).toBe(
      'C:\\Users\\synth\\AppData\\Local\\aitube-worker\\audio',
    )
  })

  it('Windows에서 캐시와 작업 루트가 다른 드라이브면 허용하고, 같은 위치·하위 경로는 거절한다', () => {
    const windowsEnv = { ...VALID, WORKER_SCRATCH_ROOT: 'D:\\scratch' }
    expect(readWorkerConfig(windowsEnv, SYNTH_WINDOWS_HOME, 'win32').child.audioCacheDir).toBe(
      'C:\\Users\\synth\\AppData\\Local\\aitube-worker\\audio',
    )
    for (const audioCacheDir of ['D:\\scratch', 'D:\\scratch\\audio']) {
      expect(() =>
        readWorkerConfig(
          { ...windowsEnv, WORKER_AUDIO_CACHE_DIR: audioCacheDir },
          SYNTH_WINDOWS_HOME,
          'win32',
        ),
      ).toThrow(
        new WorkerConfigError(
          'WORKER_AUDIO_CACHE_DIR는 WORKER_SCRATCH_ROOT와 같거나 그 안에 둘 수 없습니다.',
        ),
      )
    }
  })

  it.each<[NodeJS.Platform, string[]]>([
    ['darwin', ['HOME', 'LANG', 'PATH', 'TMPDIR']],
    ['win32', ['PATH', 'SYSTEMROOT', 'TEMP', 'TMP', 'USERPROFILE']],
  ])(
    '%s 자식 환경은 그 플랫폼의 허용 이름만 넘긴다(워커 토큰·Redis URL 없음)',
    (platform, names) => {
      const { env } = readWorkerConfig(
        { ...VALID, ...SYNTH_PROCESS_ENV },
        SYNTH_HOME,
        platform,
      ).child
      expect(Object.keys(env).sort()).toEqual(names)
    },
  )

  it('WORKER_AUDIO_CACHE_DIR가 상대 경로면 거절한다', () => {
    expect(() =>
      readWorkerConfig({ ...VALID, WORKER_AUDIO_CACHE_DIR: 'synth/audio-cache' }, SYNTH_HOME),
    ).toThrow(new WorkerConfigError('WORKER_AUDIO_CACHE_DIR는 절대 경로여야 합니다.'))
  })

  it.each([SCRATCH_ROOT, `${SCRATCH_ROOT}/audio`])(
    'WORKER_AUDIO_CACHE_DIR가 WORKER_SCRATCH_ROOT와 같거나 그 안이면(%j) 거절한다',
    (audioCacheDir) => {
      expect(() =>
        readWorkerConfig({ ...VALID, WORKER_AUDIO_CACHE_DIR: audioCacheDir }, SYNTH_HOME),
      ).toThrow(
        new WorkerConfigError(
          'WORKER_AUDIO_CACHE_DIR는 WORKER_SCRATCH_ROOT와 같거나 그 안에 둘 수 없습니다.',
        ),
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

describe('env 파일 권한(validateWorkerEnvFile)', () => {
  let dir: string
  beforeEach(() => {
    dir = makeTempDir()
  })
  afterEach(() => removeTempDir(dir))

  it.each([
    ['0600', 0o600],
    ['0400', 0o400],
  ])('권한 %s(0600 이하)는 허용한다', (_label, mode) => {
    expect(() =>
      validateWorkerEnvFile(writeEnvFile(path.join(dir, 'env'), VALID, mode)),
    ).not.toThrow()
  })

  // 권한 비트마다 독립 조건: 그룹, 기타, 소유자 실행
  it.each([
    ['0640', 0o640],
    ['0604', 0o604],
    ['0700', 0o700],
  ])('권한 %s(0600보다 넓음)는 경로·값 없이 거절한다', (_label, mode) => {
    const file = writeEnvFile(path.join(dir, 'env'), VALID, mode)
    expect(() => validateWorkerEnvFile(file, 'darwin')).toThrow(
      new WorkerConfigError(
        'WORKER_ENV_FILE 권한은 0600 이하여야 합니다(그룹·기타 접근 불가: chmod 600).',
      ),
    )
  })

  it('디렉터리 등 일반 파일이 아니면 거절한다', () => {
    expect(() => validateWorkerEnvFile(dir)).toThrow(
      new WorkerConfigError('WORKER_ENV_FILE은 일반 파일이어야 합니다.'),
    )
  })

  it('Windows는 권한 비트를 보지 않는다(ACL이라 stat mode가 늘 0o666·0o444): 0644 파일도 허용하고 일반 파일 검사는 그대로다', () => {
    const file = writeEnvFile(path.join(dir, 'env'), VALID, 0o644)
    expect(() => validateWorkerEnvFile(file, 'win32')).not.toThrow()
    expect(() => validateWorkerEnvFile(dir, 'win32')).toThrow(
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
    loadWorkerEnvFile('/synth/unused-home')
    expect(readWorkerConfig().api.token).toBe(SYNTH_TOKEN)
  })

  it('WORKER_ENV_FILE이 없으면 <홈>/.config/aitube-worker/env를 읽는다(홈은 임시 디렉터리)', () => {
    writeEnvFile(path.join(dir, '.config', 'aitube-worker', 'env'), VALID, 0o600)
    loadWorkerEnvFile(dir)
    expect(process.env.WORKER_SCRATCH_ROOT).toBe(SCRATCH_ROOT)
  })

  it('이미 프로세스 환경에 있는 변수는 파일 값으로 덮어쓰지 않는다(프로세스 환경 우선)', () => {
    process.env.WORKER_ENV_FILE = writeEnvFile(path.join(dir, 'env'), VALID, 0o600)
    process.env.AITUBE_API_URL = 'https://override.synth.example/'
    loadWorkerEnvFile('/synth/unused-home')
    expect(readWorkerConfig().api.url).toBe('https://override.synth.example/')
  })

  it('파일이 없으면 프로세스 환경만 쓴다', () => {
    process.env.WORKER_ENV_FILE = path.join(dir, 'absent.env')
    loadWorkerEnvFile('/synth/unused-home')
    expect(process.env.WORKER_TOKEN).toBeUndefined()
  })

  it('상위 경로가 일반 파일(ENOTDIR)이면 없는 파일로 보지 않고 기동 실패한다', () => {
    const plain = writeEnvFile(path.join(dir, 'plain'), VALID, 0o600)
    process.env.WORKER_ENV_FILE = path.join(plain, 'env')
    expect(() => loadWorkerEnvFile('/synth/unused-home')).toThrow(
      new WorkerConfigError('WORKER_ENV_FILE을 확인할 수 없습니다.'),
    )
  })

  it('0644 파일은 읽기 전에 거절해 어떤 값도 환경에 들어가지 않는다', () => {
    process.env.WORKER_ENV_FILE = writeEnvFile(path.join(dir, 'env'), VALID, 0o644)
    expect(() => loadWorkerEnvFile('/synth/unused-home')).toThrow(WorkerConfigError)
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
    // 자식 환경(PATH 등)은 감독 프로세스 환경에서 온다
    expect(moduleRef.get(WORKER_CONFIG)).toEqual(readWorkerConfig({ ...process.env, ...VALID }))
    expect(moduleRef.get(WORKER_VERSION)).toBe('0.0.0')
    await moduleRef.close()
  })
})
