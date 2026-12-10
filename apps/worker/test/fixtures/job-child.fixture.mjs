// 감독 시험용 자식 진입점: 손자 프로세스를 하나 띄우고 두 pid를 JOB_FIXTURE_PID_FILE에 쓴 뒤
// JOB_FIXTURE_MODE대로 동작한다. 환경은 시험이 vi.stubEnv로 넘긴다(자식은 부모 환경을 물려받는다).
//   exit-0: 잠시 돈 뒤 코드 0 / exit-1: 바로 코드 1(손자는 남겨 둔다)
//   hang: 끝나지 않음(SIGTERM이면 기본 동작으로 죽음) / ignore-sigterm: 자식·손자 모두 SIGTERM 무시
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const RUN_MS = 500
const mode = process.env.JOB_FIXTURE_MODE
const shouldIgnoreSigterm = mode === 'ignore-sigterm'

const grandchildScript = `${shouldIgnoreSigterm ? "process.on('SIGTERM', () => {});" : ''} setInterval(() => {}, 1000)`
const grandchild = spawn(process.execPath, ['-e', grandchildScript], { stdio: 'ignore' })
writeFileSync(process.env.JOB_FIXTURE_PID_FILE, `${process.pid} ${grandchild.pid}`)

if (shouldIgnoreSigterm) process.on('SIGTERM', () => {})
if (mode === 'exit-0') setTimeout(() => process.exit(0), RUN_MS)
else if (mode === 'exit-1') process.exit(1)
else setInterval(() => {}, 1000)
