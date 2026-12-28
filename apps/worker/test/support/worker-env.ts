// 워커 시험용 합성 설정과 임시 env 파일. 실제 ~/.config/aitube-worker는 만들거나 읽지 않는다.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

/** 합성 워커 토큰(43자 base64url) */
export const SYNTH_TOKEN = 'synthWorkerToken_0123456789-abcdefghijABCDE'
/** 합성 Redis 비밀번호: 로그·오류에 나오면 안 된다 */
export const SYNTH_REDIS_PASSWORD = 'synthRedisPw-9f3c'
/** 합성 whisper 모델 폴더(절대 경로, 실제로 없다) */
export const SYNTH_WHISPER_MODELS_DIR = '/synth/aitube-worker/whisper-models'
/** 합성 오디오 캐시 폴더(절대 경로, 실제로 없다) */
export const SYNTH_AUDIO_CACHE_DIR = '/synth/aitube-worker/audio-cache'
/** 합성 요약 context 길이 */
export const SYNTH_SUMMARY_CONTEXT_LENGTH = 98_304
/** 시험용 다운로드 슬롯 설정(짧은 만료·재시도) */
export const SYNTH_DOWNLOAD_SLOT = {
  key: 'aitube:worker:download-slot',
  ttlMs: 600,
  retryMs: 50,
  gapMs: 300,
} as const

/** 시험용 생존 신호 설정: 꺼 둔다(외부로 보내지 않음) */
export const SYNTH_LIVENESS_OFF = { url: null, intervalMs: 60_000, timeoutMs: 10_000 } as const

/** 워커가 읽는 변수 전부 */
const WORKER_ENV_NAMES = [
  'WORKER_ENV_FILE',
  'AITUBE_API_URL',
  'WORKER_TOKEN',
  'REDIS_URL',
  'WORKER_SCRATCH_ROOT',
  'WORKER_API_TIMEOUT_MS',
  'WORKER_RETRY_DELAY_MS',
  'WORKER_WHISPER_MODELS_DIR',
  'WORKER_AUDIO_CACHE_DIR',
  'WORKER_SUMMARY_CONTEXT_LENGTH',
  'WORKER_HEARTBEAT_URL',
] as const

/** 올바른 합성 설정(닿지 않는 루프백 주소만) */
export function validWorkerEnv(scratchRoot: string): Record<string, string> {
  return {
    AITUBE_API_URL: 'http://127.0.0.1:1/',
    WORKER_TOKEN: SYNTH_TOKEN,
    REDIS_URL: `redis://:${SYNTH_REDIS_PASSWORD}@127.0.0.1:1`,
    WORKER_SCRATCH_ROOT: scratchRoot,
    WORKER_WHISPER_MODELS_DIR: SYNTH_WHISPER_MODELS_DIR,
    WORKER_SUMMARY_CONTEXT_LENGTH: String(SYNTH_SUMMARY_CONTEXT_LENGTH),
  }
}

/** OS 임시 디렉터리 아래 새 디렉터리. 정리는 removeTempDir */
export function makeTempDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'aitube-worker-test-'))
}

export function removeTempDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true })
}

/** KEY=value 줄로 env 파일을 쓰고 권한을 정확히 맞춘다(umask 영향을 없애려고 chmod) */
export function writeEnvFile(file: string, env: Record<string, string>, mode: number): string {
  mkdirSync(path.dirname(file), { recursive: true })
  const body = Object.entries(env)
    .map(([name, value]) => `${name}=${value}\n`)
    .join('')
  writeFileSync(file, body)
  chmodSync(file, mode)
  return file
}

/**
 * 워커 변수를 프로세스 환경에서 지우고, 되돌리는 함수를 돌려준다.
 * process.loadEnvFile은 이미 있는 변수(빈 값 포함)를 덮어쓰지 않으므로 vi.stubEnv('') 대신 지운다.
 */
export function isolateWorkerEnv(): () => void {
  const saved = new Map(WORKER_ENV_NAMES.map((name) => [name, process.env[name]]))
  for (const name of WORKER_ENV_NAMES) delete process.env[name]
  return () => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}
