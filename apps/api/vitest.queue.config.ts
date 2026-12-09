// 큐 relay 통합 테스트 전용(npm run verify:13이 임시 Postgres·Redis를 띄우고 AITUBE_TEST_* 변수를 넘겨 실행).
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/db/**/*.queue.test.ts'],
    // 같은 임시 DB·Redis를 쓰고 Redis를 멈추는 테스트가 있어 순차 실행
    fileParallelism: false,
    testTimeout: 20_000,
  },
})
