// 잡 자식 프로세스 진입점: ChildProcessJobRunner가 잡마다 별도 프로세스 그룹으로 fork한다.
// 부모가 IPC로 보낸 전사·요약·분류 잡 하나를 실행해 결과 객체 하나를 IPC로 돌려준다. lease·워커 토큰은 받지 않는다
// (complete·fail은 부모가 한다). 실행하지 않았거나 실패하면 실패 kind·단계 메시지(분류할 수 있을 때만)를 보내고 0이 아닌 코드로
// 끝난다. 영구 실패인지는 부모가 정한다. 진행(단계·경계 퍼센트·요청 순번·오디오 출처)은 결과보다 먼저 IPC로 보내 부모 Logger가 남긴다
// (IPC 메시지는 보낸 순서대로 도착한다).
import { ProcessingError } from 'yt2script'
import { jobChildLogger } from './job-child-logger.js'
import type { JobChildFailure, JobChildRequest } from './job-process.client.js'
import { sendJobProgress } from './job-progress.js'
import { ClassificationError, createClassificationResult } from './ollama-classification.client.js'
import { createYt2scriptJobResult, UnsupportedJobError } from './yt2script-job-executor.js'

/** 실행하지 않았거나 실행에 실패했을 때의 종료 코드 */
const FAILED_EXIT_CODE = 1

process.once('message', (request: JobChildRequest) => {
  void sendJobResult(request)
})

// fork가 IPC 채널을 열어 send·disconnect는 항상 있다(Node 타입만 선택적).
// 열린 IPC 채널은 이벤트 루프를 붙잡으므로, 결과 전송이 끝났거나 실패를 기록한 뒤 채널을 닫아야 자식이 끝난다
async function sendJobResult(request: JobChildRequest): Promise<void> {
  try {
    const result =
      request.kind === 'classify'
        ? await createClassificationResult(request, sendJobProgress)
        : await createYt2scriptJobResult(request, sendJobProgress)
    process.send?.(result, () => process.disconnect?.())
  } catch (error) {
    process.exitCode = FAILED_EXIT_CODE
    const failure = toJobChildFailure(error)
    jobChildLogger.error(describeFailure(error, failure))
    if (failure === null) {
      process.disconnect?.()
      return
    }
    process.send?.(failure, () => process.disconnect?.())
  }
}

function toJobChildFailure(error: unknown): JobChildFailure | null {
  if (error instanceof ProcessingError) {
    return { failure: { kind: error.kind, stage: error.stage ?? null } }
  }
  if (error instanceof ClassificationError) {
    return { failure: { kind: 'summary-failed', stage: 'classify' } }
  }
  if (error instanceof UnsupportedJobError) {
    return { failure: { kind: 'unsupported-job', stage: null } }
  }
  return null
}

function describeFailure(error: unknown, message: JobChildFailure | null): string {
  if (error instanceof UnsupportedJobError) return error.message
  if (message === null) return '잡 실행기 오류'
  const { kind, stage } = message.failure
  return `잡 실행 실패(kind=${kind}, stage=${stage ?? '없음'})`
}
