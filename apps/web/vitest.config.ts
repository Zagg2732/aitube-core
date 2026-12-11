import { createRequire } from 'node:module'
import path from 'node:path'
import { defineConfig } from 'vitest/config'

const require = createRequire(import.meta.url)

export default defineConfig({
  // 앱 코드의 '@/…' import를 tsconfig paths와 같은 src로 해석한다
  // 'server-only'는 Next가 내부에서 처리하는 표식이라 패키지가 없다. 시험에서는 Next의 빈 모듈로 바꾼다
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      'server-only': require.resolve('next/dist/compiled/server-only/empty.js'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
})
