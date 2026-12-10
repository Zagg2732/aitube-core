// 잡 자식 진입점(빌드된 dist job-child.js)의 yt2script 실행기: 실행하지 않는 잡과 yt2script 처리 실패는
// 결과 없이 0이 아닌 코드로 끝나고(부모가 잡을 미룬다), 실패 로그에는 kind·stage만 싣는다.
// 외부 도구·네트워크를 쓰지 않게 자식 PATH는 빈 폴더이고 모델 폴더는 빈 임시 폴더다(실제 전사는 test/engine).
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { transcribeJobKey } from '@aitube/job-contracts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_JOB_CHILD_ENTRY,
  type JobChildRequest,
} from '../../../src/modules/job/client/job-process.client.js'
import { makeTempDir, removeTempDir } from '../../support/worker-env.js'

interface ChildRun {
  code: number | null
  stderr: string
  messages: unknown[]
}

const VIDEO_ID = 'Synth_vid-1'
const FAILURE_LOG_PATTERN = /kind=[a-z-]+, stage=[a-z-]+/

let dir: string
let modelsDir: string

beforeEach(() => {
  dir = makeTempDir()
  modelsDir = path.join(dir, 'models')
  mkdirSync(modelsDir)
  mkdirSync(path.join(dir, 'empty-path'))
})

afterEach(() => removeTempDir(dir))

describe('잡 자식: yt2script 실행기', () => {
  it.each<[string, JobChildRequest['kind'], string, string]>([
    ['요약 잡(Ticket 18 전)', 'summarize', 'large-v3', 'summarize'],
    ['large-v3가 아닌 whisper 모델', 'transcribe', 'medium', 'medium'],
  ])(
    '%s은 yt2script를 부르지 않고 결과 없이 0이 아닌 코드로 끝난다',
    async (_name, kind, model, reason) => {
      const run = await runChild(createRequest(kind, model))
      expect(run.code).toBe(1)
      expect(run.messages).toEqual([])
      expect(run.stderr).toContain(reason)
    },
  )

  it('yt2script 처리 실패(모델 파일 없음)는 결과 없이 0이 아닌 코드로 끝나고 로그에는 kind·stage만 싣는다(모델 경로 없음)', async () => {
    const run = await runChild(createRequest('transcribe', 'large-v3'))
    expect(run.code).toBe(1)
    expect(run.messages).toEqual([])
    expect(run.stderr).toMatch(FAILURE_LOG_PATTERN)
    expect(run.stderr).not.toContain(modelsDir)
  })
})

function createRequest(kind: JobChildRequest['kind'], whisperModel: string): JobChildRequest {
  const transcribeParams = { videoId: VIDEO_ID, whisperModel }
  const common = { videoId: VIDEO_ID, outputDir: dir, whisperModelsDir: modelsDir }
  if (kind === 'transcribe') {
    return { ...common, kind, jobKey: transcribeJobKey(transcribeParams), params: transcribeParams }
  }
  const params = {
    videoId: VIDEO_ID,
    transcriptJobKey: transcribeJobKey(transcribeParams),
    summaryModel: 'synth-model:1',
  }
  return { ...common, kind, jobKey: 'summarize-synth', params }
}

/** 빌드된 자식을 띄워 요청 하나를 보내고 종료 코드·stderr·받은 메시지를 모은다 */
async function runChild(request: JobChildRequest): Promise<ChildRun> {
  const child = fork(DEFAULT_JOB_CHILD_ENTRY, [], {
    cwd: dir,
    env: { PATH: path.join(dir, 'empty-path'), HOME: dir, TMPDIR: dir },
    execArgv: [],
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  })
  const messages: unknown[] = []
  child.on('message', (message) => messages.push(message))
  let stderr = ''
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString()
  })
  const exited = once(child, 'close') as Promise<[number | null]>
  child.send(request)
  const [code] = await exited
  return { code, stderr, messages }
}
