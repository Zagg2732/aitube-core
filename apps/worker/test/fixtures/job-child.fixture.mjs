// 감독 시험용 자식 진입점: 작업 폴더(cwd)에 산출물 파일을 하나 쓰고, 손자 프로세스를 하나 띄워 두 pid를 JOB_FIXTURE_PID_FILE에 쓴 뒤
// JOB_FIXTURE_MODE대로 동작한다. 부모의 IPC 메시지를 받으면 그 메시지와 받은 환경 변수 이름·Node 시작 옵션·cwd와 그 권한을
// `<JOB_FIXTURE_PID_FILE>.child`에 쓴다.
// 환경은 시험이 WORKER_CONFIG의 자식 환경으로 넘긴다.
//   exit-0: 합성 진행 두 개(오디오 캐시 적중·전사 50%)와 합성 결과를 IPC로 보내고 잠시 돈 뒤 코드 0 / exit-1: 바로 코드 1(손자는 남겨 둔다)
//   fail-permanent·fail-retryable: 실패 kind·단계 메시지(영구 video-unavailable / 재시도 transcription-failed)를 IPC로 보내고 코드 1
//   hang: 끝나지 않음(SIGTERM이면 기본 동작으로 죽음) / ignore-sigterm: 자식·손자 모두 SIGTERM 무시
//   slot: 다운로드 슬롯을 요청하고, 허가를 받으면 놓은 뒤 합성 결과를 보내고 코드 0(허가가 없으면 끝나지 않음)
//   slot-no-release: slot과 같되 슬롯을 놓지 않고 끝남(영상 불가처럼 다운로드 전에 끝난 자식)
//   slot-ignore-sigterm: slot과 같되 자식·손자 모두 SIGTERM 무시(Windows 유예처럼 종료 시작 뒤에도 자식이 살아 있음)
// slot 계열은 허가를 받으면 `<JOB_FIXTURE_PID_FILE>.granted`를 쓴다
import { spawn } from 'node:child_process'
import { statSync, writeFileSync } from 'node:fs'

const RUN_MS = 500
const mode = process.env.JOB_FIXTURE_MODE
const pidFile = process.env.JOB_FIXTURE_PID_FILE
const shouldIgnoreSigterm = mode === 'ignore-sigterm' || mode === 'slot-ignore-sigterm'

writeFileSync('output.txt', '합성 산출물')
const grandchildScript = `${shouldIgnoreSigterm ? "process.on('SIGTERM', () => {});" : ''} setInterval(() => {}, 1000)`
const grandchild = spawn(process.execPath, ['-e', grandchildScript], { stdio: 'ignore' })
writeFileSync(pidFile, `${process.pid} ${grandchild.pid}`)
process.once('message', (message) => {
  const received = {
    message,
    envNames: Object.keys(process.env),
    execArgv: process.execArgv,
    cwd: process.cwd(),
    cwdMode: statSync('.').mode & 0o777,
  }
  writeFileSync(`${pidFile}.child`, JSON.stringify(received))
})

if (shouldIgnoreSigterm) process.on('SIGTERM', () => {})
if (mode === 'exit-0') {
  process.send({ progress: { type: 'audio', source: 'cache' } })
  process.send({ progress: { type: 'percent', stage: 'transcribe', percent: 50 } })
  process.send({ synthetic: true })
  setTimeout(() => process.exit(0), RUN_MS)
} else if (mode === 'exit-1') process.exit(1)
else if (mode === 'fail-permanent') sendFailure('video-unavailable', 'fetch-video-info')
else if (mode === 'fail-retryable') sendFailure('transcription-failed', 'transcribe')
else if (mode.startsWith('slot')) requestDownloadSlot()
else setInterval(() => {}, 1000)

function requestDownloadSlot() {
  process.on('message', (message) => {
    if (message.downloadSlot !== 'granted') return
    writeFileSync(`${pidFile}.granted`, '')
    if (mode === 'slot') process.send({ downloadSlot: 'release' })
    process.send({ synthetic: true })
    setTimeout(() => process.exit(0), RUN_MS)
  })
  process.send({ downloadSlot: 'acquire' })
  setInterval(() => {}, 1000)
}

function sendFailure(kind, stage) {
  process.send({ failure: { kind, stage } }, () => process.exit(1))
}
