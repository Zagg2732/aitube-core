import { createRequire } from 'node:module'
import { defineConfig } from 'vitest/config'

const require = createRequire(import.meta.url)

export default defineConfig({
  // 'server-only'는 Next가 내부에서 처리하는 표식이라 패키지가 없다. 시험에서는 Next의 빈 모듈로 바꾼다
  resolve: {
    alias: {
      'server-only': require.resolve('next/dist/compiled/server-only/empty.js'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
})
