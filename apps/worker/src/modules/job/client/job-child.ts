// 잡 자식 프로세스 진입점: ChildProcessJobRunner가 잡마다 별도 프로세스 그룹으로 fork한다.
// 부모가 IPC로 보낸 잡 하나를 실행해 결과 객체 하나를 IPC로 돌려준다. lease·워커 토큰은 받지 않는다(complete는 부모가 한다).
// 실행기는 부모가 첫 인자로 넘긴다(WORKER_EXECUTOR). 없으면 실행하지 않고 0이 아닌 코드로 끝나 잡이 미뤄진다.
import { createFakeJobResult } from './fake-job-executor.js'
import type { JobChildRequest } from './job-process.client.js'

/** 실행기가 지정되지 않았을 때의 종료 코드 */
const UNIMPLEMENTED_EXIT_CODE = 1

const executor = process.argv[2]

if (executor === 'fake') {
  process.once('message', (request: JobChildRequest) => {
    // fork가 IPC 채널을 열어 send·disconnect는 항상 있다(Node 타입만 선택적).
    // 전송이 끝난 뒤 채널을 닫아야 이벤트 루프가 비어 코드 0으로 끝난다
    process.send?.(createFakeJobResult(request), () => process.disconnect?.())
  })
} else {
  console.error('WORKER_EXECUTOR가 없어 잡을 실행하지 않습니다.')
  process.exitCode = UNIMPLEMENTED_EXIT_CODE
}
