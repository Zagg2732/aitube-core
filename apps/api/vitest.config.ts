import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // ROLE=api(AppModule)는 공개 검색 때문에 EMBEDDER_URL이 필수다. 시험은 embedder에 실제로 붙지 않는다(쓰는 시험은 가짜 서버나 override)
    env: { EMBEDDER_URL: 'http://127.0.0.1:1' },
    include: ['test/**/*.test.ts'],
    // DB 통합 테스트는 vitest.db.config.ts로만 실행
    exclude: [...configDefaults.exclude, 'test/db/**'],
  },
})
