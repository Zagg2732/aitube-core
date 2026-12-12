// 잡 자식 진입점(빌드된 dist job-child.js)의 yt2script 실행기: 실행하지 않는 잡과 yt2script 처리 실패는
// 결과 없이 실패 kind·단계 메시지만 IPC로 보내고 0이 아닌 코드로 끝나며(영구 실패인지는 부모가 정한다), 실패 로그에는 kind·stage만 싣는다.
// 외부 도구를 쓰지 않게 자식 PATH는 빈 폴더이고 모델 폴더는 빈 임시 폴더다(실제 전사·요약은 test/engine).
// 요약 잡은 yt2script 기본 Ollama 주소(루프백)에 모델 목록만 묻는다. 합성 모델 이름이라 Ollama가 있어도 없어도 모델 확인에서 끝난다.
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
/** 자기 IPC를 닫은 뒤 빌드된 sendJobProgress로 진행을 보내는 자식 */
const SEND_PROGRESS_CLOSED_FIXTURE = path.resolve(
  import.meta.dirname,
  '../../fixtures/send-progress-closed.fixture.mjs',
)
const FAILURE_LOG_PATTERN = /kind=[a-z-]+, stage=[a-z-]+/
const KIND_LOG_PATTERN = /kind=[a-z-]+/
/** 요약 실행 입력의 합성 제목·문장: 실패 로그에 나오면 안 된다 */
const SYNTH_TITLE = '합성 비공개 제목'
const SYNTH_SENTENCE = '합성 비공개 전사 문장'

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
  it('large-v3가 아닌 whisper 모델은 yt2script를 부르지 않고 unsupported-job(단계 없음)을 알린 뒤 0이 아닌 코드로 끝난다', async () => {
    const run = await runChild(createRequest('transcribe', 'medium'))
    expect(run.code).toBe(1)
    expect(run.messages).toEqual([{ failure: { kind: 'unsupported-job', stage: null } }])
    expect(run.stderr).toContain('medium')
  })

  it('요약 실패(Ollama에 없는 모델)는 kind만 알리고 0이 아닌 코드로 끝나며 로그·메시지에 제목·전사 문장이 없다', async () => {
    const run = await runChild(createRequest('summarize', 'large-v3'))
    expect(run.code).toBe(1)
    expect(run.messages).toEqual([
      { progress: { type: 'stage', stage: 'check-model' } },
      { failure: { kind: 'tool-missing', stage: null } },
    ])
    expect(run.stderr).toMatch(KIND_LOG_PATTERN)
    expect(run.stderr).not.toContain(SYNTH_TITLE)
    expect(run.stderr).not.toContain(SYNTH_SENTENCE)
  })

  it('yt2script 처리 실패(모델 파일 없음)는 단계 진행 뒤 kind·stage만 알리고 0이 아닌 코드로 끝나며 로그·메시지에 모델 경로가 없다', async () => {
    const run = await runChild(createRequest('transcribe', 'large-v3'))
    expect(run.code).toBe(1)
    expect(run.messages).toEqual([
      { progress: { type: 'stage', stage: 'check-model' } },
      { failure: { kind: 'tool-missing', stage: 'check-model' } },
    ])
    expect(run.stderr).toMatch(FAILURE_LOG_PATTERN)
    expect(run.stderr).not.toContain(modelsDir)
  })
})

describe('잡 자식: 진행 전송', () => {
  it('IPC 채널이 닫힌 뒤의 진행 전송은 버리고 자식을 죽이지 않는다', async () => {
    const child = fork(SEND_PROGRESS_CLOSED_FIXTURE, [], {
      cwd: dir,
      env: { PATH: process.env.PATH ?? '' },
      execArgv: [],
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    })
    let stderr = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    const [code] = (await once(child, 'close')) as [number | null]
    expect(code).toBe(0)
    expect(stderr).not.toContain('ERR_IPC_CHANNEL_CLOSED')
  })
})

function createRequest(kind: JobChildRequest['kind'], whisperModel: string): JobChildRequest {
  const transcribeParams = { videoId: VIDEO_ID, whisperModel }
  const common = {
    videoId: VIDEO_ID,
    outputDir: dir,
    whisperModelsDir: modelsDir,
    audioCacheDir: path.join(dir, 'audio-cache'),
    summaryContextLength: 4096,
  }
  if (kind === 'transcribe') {
    return { ...common, kind, jobKey: transcribeJobKey(transcribeParams), params: transcribeParams }
  }
  const params = {
    videoId: VIDEO_ID,
    transcriptJobKey: transcribeJobKey(transcribeParams),
    summaryModel: 'synth-model:1',
  }
  const input = { title: SYNTH_TITLE, segments: [{ start: 0, end: 1, text: SYNTH_SENTENCE }] }
  return { ...common, kind, jobKey: 'summarize-synth', params, input }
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
