import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // 큐 통합 시험은 vitest.queue.config.ts(npm run verify:queue), 엔진 시험은 vitest.engine.config.ts(수동)로만 실행
    exclude: [...configDefaults.exclude, 'test/queue/**', 'test/engine/**'],
  },
})
