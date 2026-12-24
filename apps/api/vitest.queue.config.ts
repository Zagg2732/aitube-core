// 큐 통합 테스트 전용(npm run verify:queue가 임시 Postgres·Redis를 띄우고 AITUBE_TEST_* 변수를 넘겨 실행).
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // ROLE=api(AppModule)는 공개 검색 때문에 EMBEDDER_URL이 필수다. 시험은 embedder에 실제로 붙지 않는다(쓰는 시험은 가짜 서버나 override)
    env: { EMBEDDER_URL: 'http://127.0.0.1:1' },
    include: ['test/db/**/*.queue.test.ts'],
    // 같은 임시 DB·Redis를 쓰고 Redis를 멈추는 테스트가 있어 순차 실행
    fileParallelism: false,
    testTimeout: 20_000,
  },
})
