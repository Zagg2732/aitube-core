// embedder 환경 설정: process.env를 읽는 유일한 위치. 기동 때 한 번에 검증한다(fail-closed).
// 오류 메시지에는 변수 이름과 허용 형식만 싣는다.
import path from 'node:path'

type Env = Readonly<Record<string, string | undefined>>

export interface EmbedderConfig {
  /** 바인드 주소. 컨테이너는 0.0.0.0(Dockerfile ENV), 로컬 기본은 루프백 */
  readonly host: string
  readonly port: number
  /** 모델 루트(절대 경로): scripts/fetch-model.mjs가 만든 폴더(model-manifest.json + <repository>/) */
  readonly modelDir: string
}

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 3300
const MAX_PORT = 65_535
const DECIMAL_INTEGER_PATTERN = /^\d+$/

/** 환경 변수에서 설정을 읽는다. 틀리면 변수 이름과 허용 형식만 담은 오류를 던진다 */
export function readEmbedderConfig(env: Env = process.env): EmbedderConfig {
  return {
    host: env.HOST || DEFAULT_HOST,
    port: readPort(env.PORT),
    modelDir: readModelDir(env.EMBEDDER_MODEL_DIR),
  }
}

function readPort(raw: string | undefined): number {
  if (!raw) {
    return DEFAULT_PORT
  }
  const port = Number(raw)
  if (!DECIMAL_INTEGER_PATTERN.test(raw) || port < 1 || port > MAX_PORT) {
    throw new Error(`PORT는 1~${MAX_PORT} 정수여야 합니다`)
  }
  return port
}

function readModelDir(raw: string | undefined): string {
  if (!raw || !path.isAbsolute(raw)) {
    throw new Error('EMBEDDER_MODEL_DIR는 모델 루트의 절대 경로여야 합니다')
  }
  return raw
}
