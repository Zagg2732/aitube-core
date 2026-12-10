import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // 큐 통합 시험은 vitest.queue.config.ts로만 실행(npm run verify:queue)
    exclude: [...configDefaults.exclude, 'test/queue/**'],
  },
})
