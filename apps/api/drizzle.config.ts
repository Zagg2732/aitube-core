// drizzle-kit generate 전용 설정(apps/api 폴더에서 실행). DB 접속 없이 스키마 정의만 읽어 SQL을 만든다.
import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/modules/*/schema/*.schema.ts',
  out: './drizzle',
})
