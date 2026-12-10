// 빌드된 워커(dist/main.js)를 `node --import <이 파일> dist/main.js`로 띄우는 시험 전용 preload.
// 운영 진입점에는 자식 진입점을 바꾸는 설정이 없어, node:child_process의 fork를 감싸 잡 자식 대신 감독 fixture를 띄운다.
// fixture 동작·pid 파일은 워커 프로세스 환경(JOB_FIXTURE_*)에서 자식 환경으로 옮긴다. 그 밖의 fork 옵션(cwd·detached·최소 환경)은 그대로다.
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'

const FIXTURE = path.join(import.meta.dirname, 'job-child.fixture.mjs')
const originalFork = childProcess.fork

childProcess.fork = (_entry, args, options) =>
  originalFork(FIXTURE, args, {
    ...options,
    env: {
      ...options.env,
      JOB_FIXTURE_MODE: process.env.JOB_FIXTURE_MODE,
      JOB_FIXTURE_PID_FILE: process.env.JOB_FIXTURE_PID_FILE,
    },
  })
// dist의 `import { fork } from 'node:child_process'` 바인딩도 바뀐 함수를 가리키게 한다
syncBuiltinESMExports()
