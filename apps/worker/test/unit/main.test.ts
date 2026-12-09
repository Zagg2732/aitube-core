// 워커 진입점(src/main.ts bootstrap)을 같은 프로세스에서 실제 WorkerAppModule로 조립한다.
// 설정은 임시 디렉터리의 env 파일과 닿지 않는 루프백 주소만 쓰고, 기동 중 외부에 연결하지 않는다.
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { INestApplicationContext, LoggerService } from '@nestjs/common'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WorkerConfigError } from '../../src/common/config/worker-config.js'
import { bootstrap } from '../../src/main.js'
import { SupervisorService } from '../../src/modules/supervisor/supervisor.service.js'
import {
  isolateWorkerEnv,
  makeTempDir,
  removeTempDir,
  SYNTH_REDIS_PASSWORD,
  SYNTH_TOKEN,
  validWorkerEnv,
  writeEnvFile,
} from '../support/worker-env.js'

/** Nest 로그를 모으는 로거(출력 없음) */
function captureLogger(lines: string[]): LoggerService {
  const push = (message: unknown) => {
    lines.push(String(message))
  }
  return { log: push, error: push, warn: push, debug: push, verbose: push, fatal: push }
}

let dir: string
let restoreEnv: () => void
let app: INestApplicationContext | undefined

beforeEach(() => {
  dir = makeTempDir()
  restoreEnv = isolateWorkerEnv()
})

afterEach(async () => {
  await app?.close()
  app = undefined
  restoreEnv()
  removeTempDir(dir)
})

describe('워커 기동(main.ts bootstrap)', () => {
  it('HTTP 서버 없이 앱 컨텍스트를 조립하고 기동 로그에 버전·API 호스트·큐 이름만 남긴다', async () => {
    process.env.WORKER_ENV_FILE = writeEnvFile(
      path.join(dir, 'env'),
      validWorkerEnv(path.join(dir, 'scratch')),
      0o600,
    )
    const lines: string[] = []
    app = await bootstrap({ logger: captureLogger(lines) })

    expect('getHttpServer' in app).toBe(false)
    const supervisor = app.get(SupervisorService)
    expect(supervisor.running).toBe(true)
    expect(lines).toContain('워커 기동: 버전 0.0.0, API 127.0.0.1:1, 큐 fresh')
    const logged = lines.join('\n')
    expect(logged).not.toContain(SYNTH_TOKEN)
    expect(logged).not.toContain(SYNTH_REDIS_PASSWORD)

    await app.close()
    app = undefined
    expect(supervisor.running).toBe(false)
    expect(lines).toContain('워커 종료(신호 없음)')
  })

  it('기동은 작업 루트 폴더를 만들지 않는다(16f)', async () => {
    const scratch = path.join(dir, 'scratch')
    process.env.WORKER_ENV_FILE = writeEnvFile(
      path.join(dir, 'env'),
      validWorkerEnv(scratch),
      0o600,
    )
    app = await bootstrap({ logger: false })
    expect(existsSync(scratch)).toBe(false)
  })

  it('env 파일이 없고 프로세스 환경에 필수값이 없으면 기동이 실패한다(fail-closed)', async () => {
    process.env.WORKER_ENV_FILE = path.join(dir, 'absent.env')
    await expect(bootstrap({ logger: false })).rejects.toThrow(
      new WorkerConfigError('AITUBE_API_URL이 없습니다.'),
    )
  })

  it('env 파일이 없어도 프로세스 환경만으로 기동한다', async () => {
    process.env.WORKER_ENV_FILE = path.join(dir, 'absent.env')
    Object.assign(process.env, validWorkerEnv(path.join(dir, 'scratch')))
    app = await bootstrap({ logger: false })
    expect(app.get(SupervisorService).running).toBe(true)
  })

  it('env 파일 권한이 0644면 토큰을 싣지 않고 기동이 실패한다', async () => {
    process.env.WORKER_ENV_FILE = writeEnvFile(
      path.join(dir, 'env'),
      validWorkerEnv(path.join(dir, 'scratch')),
      0o644,
    )
    const lines: string[] = []
    const error = await bootstrap({ logger: captureLogger(lines) }).catch((e: unknown) => e)
    expect(error).toEqual(
      new WorkerConfigError(
        'WORKER_ENV_FILE 권한은 0600 이하여야 합니다(그룹·기타 접근 불가: chmod 600).',
      ),
    )
    expect(lines.join('\n')).not.toContain(SYNTH_TOKEN)
  })
})
