// 워커 환경 설정: process.env를 읽는 유일한 위치(docs/standards/backend-structure.md §12).
// 비밀(WORKER_TOKEN·REDIS_URL 비밀번호)은 저장소 밖 env 파일에 두고, 오류 메시지에는 변수 이름과 허용 형식만 싣는다.
import { readFileSync, type Stats, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { WORKER_TOKEN_PATTERN } from '@aitube/job-contracts'

type Env = Readonly<Record<string, string | undefined>>

/** 플랫폼의 경로 규칙(Windows 경로 연산을 다른 플랫폼의 시험에서도 쓴다) */
type PathRules = typeof path.posix

export interface WorkerApiConfig {
  /** aitube api 기준 URL(http·https, 사용자 정보 없음). 기동 때 연결하지 않는다 */
  readonly url: string
  /** 워커 Bearer 토큰 원문: 로그·오류에 싣지 않는다 */
  readonly token: string
  /** 요청 하나의 시간 상한(ms, AbortSignal.timeout). 응답 본문을 다 읽을 때까지 포함한다 */
  readonly timeoutMs: number
}

export interface WorkerRedisConfig {
  /** redis:// 또는 rediss:// URL(비밀번호 포함 가능: 로그·오류에 싣지 않는다). 소비자가 기동 뒤 연결한다 */
  readonly url: string
}

export interface WorkerQueueConfig {
  /** 잡을 미뤄 둘 때의 기본 간격(ms): api 장애·클라이언트 오류·실행 오류. 실제 지연에는 지터를 더한다 */
  readonly retryDelayMs: number
}

export interface WorkerChildConfig {
  /** whisper 모델 폴더(절대 경로, ggml-<모델>.bin). 자식의 yt2script 실행기가 쓴다 */
  readonly whisperModelsDir: string
  /** 오디오 파일 캐시 폴더(절대 경로, <videoId>/). 자식의 yt2script 실행기가 쓴다 */
  readonly audioCacheDir: string
  /** 요약 요청의 Ollama context 길이(토큰). 자식의 yt2script 요약이 쓴다 */
  readonly summaryContextLength: number
  /** 자식 프로세스 환경: 워커 토큰·Redis URL이 자식(과 손자)에게 가지 않게 이 이름들만 넘긴다 */
  readonly env: Readonly<Record<string, string>>
}

export interface WorkerDownloadSlotConfig {
  /** 모든 워커가 공유하는 YouTube 다운로드 슬롯 Redis 키(값 = 잡은 워커의 소유자 토큰) */
  readonly key: string
  /** 슬롯 만료(ms): 잡은 워커가 죽으면 이 시간 뒤 자동으로 풀린다. 잡은 동안 1/3마다 갱신한다 */
  readonly ttlMs: number
  /** 슬롯을 못 잡았을 때 다시 시도하기까지 기다리는 시간(ms) */
  readonly retryMs: number
  /** 연속 다운로드 간격(ms): 다운로드를 끝내고 놓은 뒤 이 시간 동안 어느 워커도 슬롯을 잡지 못한다 */
  readonly gapMs: number
}

export interface WorkerLivenessConfig {
  /** 외부 감시(Better Stack) heartbeat 주소. 아는 사람이 정상 신호를 위조할 수 있는 비밀이라 로그·오류에 싣지 않는다. null이면 보내지 않는다 */
  readonly url: string | null
  /** 호출 간격(ms): 앞 호출이 끝난 뒤부터 잰다(호출이 겹치지 않는다) */
  readonly intervalMs: number
  /** 호출 하나의 시간 상한(ms) */
  readonly timeoutMs: number
}

export interface WorkerConfig {
  readonly api: WorkerApiConfig
  readonly redis: WorkerRedisConfig
  readonly queue: WorkerQueueConfig
  readonly child: WorkerChildConfig
  readonly downloadSlot: WorkerDownloadSlotConfig
  readonly liveness: WorkerLivenessConfig
  /** 잡 작업 폴더의 루트(절대 경로). 없으면 기동 때 잡 실행기가 0700으로 만든다 */
  readonly scratchRoot: string
}

/** 기본 env 파일: ~/.config/aitube-worker/env (저장소 밖, Windows는 %USERPROFILE%\.config\aitube-worker\env) */
const DEFAULT_WORKER_ENV_FILE = ['.config', 'aitube-worker', 'env'] as const
/** macOS 기본 오디오 캐시 폴더: ~/Library/Caches/aitube-worker/audio (로그 ~/Library/Logs/aitube-worker와 같은 사용자 경로 관례) */
const DEFAULT_AUDIO_CACHE_DIR = ['Library', 'Caches', 'aitube-worker', 'audio'] as const
/** Windows 기본 오디오 캐시 폴더: %LOCALAPPDATA%\aitube-worker\audio */
const WINDOWS_DEFAULT_AUDIO_CACHE_DIR = ['aitube-worker', 'audio'] as const
/** LOCALAPPDATA가 없을 때의 Windows 기본 위치(<홈>\AppData\Local) */
const WINDOWS_DEFAULT_LOCAL_APP_DATA = ['AppData', 'Local'] as const

/** api 요청 하나(claim·heartbeat)의 시간 상한 기본값(ms) */
const DEFAULT_WORKER_API_TIMEOUT_MS = 10_000
// biome-ignore lint/style/noMagicNumbers: 이름 상수의 범위(code-style 3.7 준수)
const WORKER_API_TIMEOUT_RANGE = [1000, 60_000] as const
/** 잡 미룸 기본 간격(ms): api 재시작·배포가 끝날 시간 */
const DEFAULT_WORKER_RETRY_DELAY_MS = 15_000
// biome-ignore lint/style/noMagicNumbers: 이름 상수의 범위(code-style 3.7 준수)
const WORKER_RETRY_DELAY_RANGE = [1000, 600_000] as const
/** 10진 숫자만(공백·소수점·지수 표기 거절) */
const DIGITS_PATTERN = /^\d+$/

/** 자식 프로세스에 넘기는 환경 변수 */
const CHILD_ENV_NAMES = ['PATH', 'HOME', 'TMPDIR', 'LANG'] as const
/**
 * Windows 자식 환경: HOME·TMPDIR 대신 USERPROFILE·TEMP·TMP를 쓰고, SYSTEMROOT가 없으면
 * yt-dlp(Python)가 난수·소켓 초기화에 실패한다
 */
const WINDOWS_CHILD_ENV_NAMES = ['PATH', 'SYSTEMROOT', 'USERPROFILE', 'TEMP', 'TMP'] as const

/** 다운로드 슬롯 키: BullMQ 키(bull:…)와 겹치지 않는 이름 */
const DOWNLOAD_SLOT_KEY = 'aitube:worker:download-slot'
/** 다운로드 슬롯 만료(ms): 워커가 죽었을 때 다른 워커가 기다리는 최대 시간 */
const DOWNLOAD_SLOT_TTL_MS = 30_000
/** 다운로드 슬롯 재시도 간격(ms) */
const DOWNLOAD_SLOT_RETRY_MS = 1000
/** 연속 다운로드 간격(ms): 한 회선에서 쉬지 않고 연달아 받지 않게(봇 판정 위험). env가 아니라 상수(기기 간 값 불일치 방지) */
const DOWNLOAD_SLOT_GAP_MS = 60_000

/**
 * 생존 신호 간격(ms). 외부 감시 주기가 5분이라 한 주기에 5번 보내 한두 번 실패해도 경보가 나지 않고,
 * 프로세스가 죽으면 마지막 신호에서 주기+유예 뒤 경보가 난다(간격을 줄여도 탐지는 빨라지지 않는다)
 */
const LIVENESS_INTERVAL_MS = 60_000
/** 생존 신호 호출 하나의 시간 상한(ms): 간격보다 충분히 짧게 */
const LIVENESS_TIMEOUT_MS = 10_000

/** env 파일에 허용하지 않는 권한 비트: 소유자 실행과 그룹·기타 전부(0600보다 넓으면 거부) */
const ENV_FILE_FORBIDDEN_MODE = 0o177

/** 설정 값 오류. 메시지에 환경 변수 원문·파일 경로를 싣지 않는다 */
export class WorkerConfigError extends Error {}

/**
 * env 파일이 있으면 권한을 확인한 뒤 Node 내장 process.loadEnvFile로 process.env에 읽어 들인다.
 * 이미 프로세스 환경에 있는 변수는 덮어쓰지 않는다(프로세스 환경 우선). 파일이 없으면 프로세스 환경만 쓴다.
 */
export function loadWorkerEnvFile(
  home: string = homedir(),
  platform: NodeJS.Platform = process.platform,
): void {
  const file = resolveWorkerEnvFile(process.env, home)
  if (!findWorkerEnvFileStats(file)) return
  validateWorkerEnvFile(file, platform)
  try {
    process.loadEnvFile(file)
  } catch {
    // 파서 오류에는 파일 내용 일부가 섞일 수 있어 원본 예외를 싣지 않는다
    throw new WorkerConfigError('WORKER_ENV_FILE을 읽을 수 없습니다.')
  }
}

/** WORKER_ENV_FILE(비면 ~/.config/aitube-worker/env) */
export function resolveWorkerEnvFile(env: Env = process.env, home: string = homedir()): string {
  const configured = env.WORKER_ENV_FILE
  if (!configured) return path.join(home, ...DEFAULT_WORKER_ENV_FILE)
  if (!path.isAbsolute(configured)) {
    throw new WorkerConfigError('WORKER_ENV_FILE은 절대 경로여야 합니다.')
  }
  return configured
}

/**
 * env 파일 권한 검사. 일반 파일이어야 하고 권한이 0600보다 넓으면(그룹·기타 접근, 소유자 실행) 거부한다.
 * Windows는 권한 비트 검사를 하지 않는다: 접근 제어가 ACL이라 stat mode는 읽기 전용 속성만 담고(늘 0o666·0o444)
 * 검사하면 모든 파일이 거부된다. 실제 ACL은 상속·명시 권한에 따르므로 사용자가 icacls로 확인·제한한다(apps/worker/AGENTS.md Windows 절)
 */
export function validateWorkerEnvFile(
  file: string,
  platform: NodeJS.Platform = process.platform,
): void {
  let stats: ReturnType<typeof statSync>
  try {
    stats = statSync(file)
  } catch {
    throw new WorkerConfigError('WORKER_ENV_FILE을 확인할 수 없습니다.')
  }
  if (!stats.isFile()) throw new WorkerConfigError('WORKER_ENV_FILE은 일반 파일이어야 합니다.')
  if (platform === 'win32') return
  if ((stats.mode & ENV_FILE_FORBIDDEN_MODE) !== 0) {
    throw new WorkerConfigError(
      'WORKER_ENV_FILE 권한은 0600 이하여야 합니다(그룹·기타 접근 불가: chmod 600).',
    )
  }
}

/** 워커 설정 전체(fail-closed: 하나라도 없거나 틀리면 기동 실패) */
export function readWorkerConfig(
  env: Env = process.env,
  home: string = homedir(),
  platform: NodeJS.Platform = process.platform,
): WorkerConfig {
  const api = {
    url: readApiUrl(env),
    token: readWorkerToken(env),
    timeoutMs: readIntInRange(
      env,
      'WORKER_API_TIMEOUT_MS',
      DEFAULT_WORKER_API_TIMEOUT_MS,
      WORKER_API_TIMEOUT_RANGE,
    ),
  }
  const redis = { url: readRedisUrl(env) }
  const queue = {
    retryDelayMs: readIntInRange(
      env,
      'WORKER_RETRY_DELAY_MS',
      DEFAULT_WORKER_RETRY_DELAY_MS,
      WORKER_RETRY_DELAY_RANGE,
    ),
  }
  const paths = platform === 'win32' ? path.win32 : path.posix
  const whisperModelsDir = readWhisperModelsDir(env, paths)
  const summaryContextLength = readSummaryContextLength(env)
  const scratchRoot = readScratchRoot(env, paths)
  const audioCacheDir = readAudioCacheDir(env, home, paths, scratchRoot)
  return {
    api,
    redis,
    queue,
    child: {
      whisperModelsDir,
      audioCacheDir,
      summaryContextLength,
      env: pickChildEnv(env, platform),
    },
    downloadSlot: {
      key: DOWNLOAD_SLOT_KEY,
      ttlMs: DOWNLOAD_SLOT_TTL_MS,
      retryMs: DOWNLOAD_SLOT_RETRY_MS,
      gapMs: DOWNLOAD_SLOT_GAP_MS,
    },
    liveness: {
      url: readHeartbeatUrl(env),
      intervalMs: LIVENESS_INTERVAL_MS,
      timeoutMs: LIVENESS_TIMEOUT_MS,
    },
    scratchRoot,
  }
}

/** 기동 로그용 워커 버전: apps/worker/package.json의 version(src·dist 어디서 실행해도 세 단계 위) */
export function readWorkerVersion(): string {
  const manifest: { version: string } = JSON.parse(
    readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
  )
  return manifest.version
}

/** env 파일 stat. 없으면(ENOENT) undefined, 그 밖의 오류(EACCES·ENOTDIR 등)는 기동 실패 */
function findWorkerEnvFileStats(file: string): Stats | undefined {
  try {
    return statSync(file)
  } catch (error) {
    // throwIfNoEntry: false는 ENOTDIR도 없음으로 돌려주므로 ENOENT만 직접 가린다
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw new WorkerConfigError('WORKER_ENV_FILE을 확인할 수 없습니다.')
  }
}

/** AITUBE_API_URL(필수): http·https URL, 사용자 정보(user:pass@) 없음 */
function readApiUrl(env: Env): string {
  const raw = env.AITUBE_API_URL?.trim()
  if (!raw) throw new WorkerConfigError('AITUBE_API_URL이 없습니다.')
  const url = URL.parse(raw)
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
    throw new WorkerConfigError('AITUBE_API_URL은 http:// 또는 https:// URL이어야 합니다.')
  }
  if (url.username || url.password) {
    throw new WorkerConfigError('AITUBE_API_URL에는 사용자 정보를 넣지 않습니다.')
  }
  return url.href
}

/** WORKER_HEARTBEAT_URL(선택, 비면 끔): https URL, 사용자 정보 없음. 비밀이라 오류에 값을 싣지 않는다 */
function readHeartbeatUrl(env: Env): string | null {
  const raw = env.WORKER_HEARTBEAT_URL?.trim()
  if (!raw) return null
  const url = URL.parse(raw)
  if (url?.protocol !== 'https:' || url.username || url.password) {
    throw new WorkerConfigError(
      'WORKER_HEARTBEAT_URL은 사용자 정보 없는 https:// URL이어야 합니다.',
    )
  }
  return url.href
}

/** WORKER_TOKEN(필수): 43자 base64url(계약 WORKER_TOKEN_PATTERN). 앞뒤 공백도 값으로 보고 자르지 않는다 */
function readWorkerToken(env: Env): string {
  const token = env.WORKER_TOKEN
  if (!token) throw new WorkerConfigError('WORKER_TOKEN이 없습니다.')
  if (!WORKER_TOKEN_PATTERN.test(token)) {
    throw new WorkerConfigError('WORKER_TOKEN은 43자 base64url이어야 합니다.')
  }
  return token
}

/** 비면 기본값, 아니면 [min, max] 안의 10진 정수(api 설정의 정수 규칙과 같다) */
function readIntInRange(
  env: Env,
  name: string,
  defaultValue: number,
  [min, max]: readonly [number, number],
): number {
  const raw = env[name] || String(defaultValue)
  const value = Number(raw)
  if (!DIGITS_PATTERN.test(raw) || value < min || value > max) {
    throw new WorkerConfigError(`${name}는 ${min}~${max} 사이의 정수여야 합니다.`)
  }
  return value
}

/**
 * REDIS_URL(필수, 기본값 없음): 호스트가 있는 소문자 redis://·rediss:// URL.
 * ioredis는 파싱하지 못한 URL을 원문(비밀번호 포함)을 담은 TypeError로 던지므로 여기서 먼저 파싱한다.
 * 스킴은 원문에서 소문자로 본다: ioredis는 원문이 소문자 rediss://일 때만 TLS를 켠다.
 */
function readRedisUrl(env: Env): string {
  const raw = env.REDIS_URL?.trim()
  if (!raw) throw new WorkerConfigError('REDIS_URL이 없습니다.')
  const hasScheme = raw.startsWith('redis://') || raw.startsWith('rediss://')
  if (!hasScheme || !URL.parse(raw)?.hostname) {
    throw new WorkerConfigError('REDIS_URL은 redis:// 또는 rediss:// URL이어야 합니다.')
  }
  return raw
}

/** WORKER_SCRATCH_ROOT(필수): 절대 경로 */
function readScratchRoot(env: Env, paths: PathRules): string {
  const root = env.WORKER_SCRATCH_ROOT
  if (!root) throw new WorkerConfigError('WORKER_SCRATCH_ROOT가 없습니다.')
  if (!paths.isAbsolute(root)) {
    throw new WorkerConfigError('WORKER_SCRATCH_ROOT는 절대 경로여야 합니다.')
  }
  return root
}

/** WORKER_WHISPER_MODELS_DIR(필수): 절대 경로. 모델 파일 유무는 잡마다 yt2script가 확인한다 */
function readWhisperModelsDir(env: Env, paths: PathRules): string {
  const dir = env.WORKER_WHISPER_MODELS_DIR
  if (!dir) {
    throw new WorkerConfigError('WORKER_WHISPER_MODELS_DIR가 없습니다.')
  }
  if (!paths.isAbsolute(dir)) {
    throw new WorkerConfigError('WORKER_WHISPER_MODELS_DIR는 절대 경로여야 합니다.')
  }
  return dir
}

/**
 * WORKER_AUDIO_CACHE_DIR(선택, 비면 플랫폼 기본 폴더): 절대 경로.
 * WORKER_SCRATCH_ROOT와 같거나 그 안이면 기동 정리에 지워지므로 허용하지 않는다.
 */
function readAudioCacheDir(env: Env, home: string, paths: PathRules, scratchRoot: string): string {
  const configured = env.WORKER_AUDIO_CACHE_DIR
  if (configured && !paths.isAbsolute(configured)) {
    throw new WorkerConfigError('WORKER_AUDIO_CACHE_DIR는 절대 경로여야 합니다.')
  }
  const dir = configured || defaultAudioCacheDir(env, home, paths)
  if (isSameOrSubPath(scratchRoot, dir, paths)) {
    throw new WorkerConfigError(
      'WORKER_AUDIO_CACHE_DIR는 WORKER_SCRATCH_ROOT와 같거나 그 안에 둘 수 없습니다.',
    )
  }
  return dir
}

/** 플랫폼 기본 오디오 캐시 폴더. Windows는 %LOCALAPPDATA%(없으면 <홈>\AppData\Local) 아래다 */
function defaultAudioCacheDir(env: Env, home: string, paths: PathRules): string {
  if (paths === path.win32) {
    const localAppData = env.LOCALAPPDATA || paths.join(home, ...WINDOWS_DEFAULT_LOCAL_APP_DATA)
    return paths.join(localAppData, ...WINDOWS_DEFAULT_AUDIO_CACHE_DIR)
  }
  return paths.join(home, ...DEFAULT_AUDIO_CACHE_DIR)
}

/** target이 base와 같거나 base 아래 경로인지 */
function isSameOrSubPath(base: string, target: string, paths: PathRules): boolean {
  const relative = paths.relative(paths.resolve(base), paths.resolve(target))
  // Windows에서 드라이브가 다르면 relative가 target의 절대 경로다: 포함이 아니다
  if (paths.isAbsolute(relative)) return false
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${paths.sep}`))
}

/** WORKER_SUMMARY_CONTEXT_LENGTH(필수, 기본값 없음): 양의 10진 정수 */
function readSummaryContextLength(env: Env): number {
  const raw = env.WORKER_SUMMARY_CONTEXT_LENGTH
  if (!raw) throw new WorkerConfigError('WORKER_SUMMARY_CONTEXT_LENGTH가 없습니다.')
  const value = Number(raw)
  if (!DIGITS_PATTERN.test(raw) || value < 1) {
    throw new WorkerConfigError('WORKER_SUMMARY_CONTEXT_LENGTH는 양의 정수여야 합니다.')
  }
  return value
}

/** 자식 환경: 플랫폼의 허용 이름 중 값이 있는 것만(Windows process.env는 이름 대소문자를 가리지 않는다) */
function pickChildEnv(env: Env, platform: NodeJS.Platform): Record<string, string> {
  const names = platform === 'win32' ? WINDOWS_CHILD_ENV_NAMES : CHILD_ENV_NAMES
  const picked: Record<string, string> = {}
  for (const name of names) {
    const value = env[name]
    if (value !== undefined) picked[name] = value
  }
  return picked
}
