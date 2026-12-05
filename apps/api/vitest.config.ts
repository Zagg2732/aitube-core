import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // DB 통합 테스트는 vitest.db.config.ts로만 실행
    exclude: [...configDefaults.exclude, 'test/db/**'],
  },
})
