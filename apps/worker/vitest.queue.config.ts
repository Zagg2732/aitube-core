// 큐 통합 시험 전용(npm run verify:queue가 격리 Redis를 띄우고 AITUBE_TEST_REDIS_URL을 넘겨 실행).
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/queue/**/*.queue.test.ts'],
    // 같은 격리 Redis를 비우며 쓰므로 순차 실행
    fileParallelism: false,
    testTimeout: 20_000,
  },
})
