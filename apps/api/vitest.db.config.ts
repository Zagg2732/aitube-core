// DB 통합 테스트 전용(npm run verify:db가 임시 Postgres를 띄우고 AITUBE_TEST_DATABASE_URL을 넘겨 실행).
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/db/**/*.db.test.ts'],
  },
})
