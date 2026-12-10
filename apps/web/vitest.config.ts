import path from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // 앱 코드의 '@/…' import를 tsconfig paths와 같은 src로 해석한다
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
})
