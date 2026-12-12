// 진행 전송 시험용 자식: 자기 IPC 채널을 먼저 닫고(부모가 끝나 채널이 닫힌 상황) 빌드된 sendJobProgress로 진행 하나를 보낸 뒤
// 잠시 돌고 코드 0으로 끝난다. 전송 실패가 'error' 이벤트로 던져지면 코드 1로 죽는다.
import { sendJobProgress } from '../../dist/modules/job/client/job-progress.js'

const RUN_MS = 100

process.disconnect()
sendJobProgress({ type: 'stage', stage: 'transcribe' })
setTimeout(() => process.exit(0), RUN_MS)
