import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // 실제 모델 로드·배치 추론이 있어 기본 5초보다 넉넉히 둔다
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
