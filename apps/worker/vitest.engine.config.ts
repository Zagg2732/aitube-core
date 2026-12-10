// 엔진 시험 전용(수동: npm run -w @aitube/worker test:engine). 실제 yt-dlp·ffmpeg·whisper-cli·모델 파일을 쓰고
// 시험용 쇼츠를 내려받으므로 verify·verify:queue에 넣지 않는다. WORKER_WHISPER_MODELS_DIR가 없으면 건너뛴다.
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/engine/**/*.engine.test.ts'],
    // 도구 잔여를 자손 프로세스로 판정하므로 한 번에 한 파일만
    fileParallelism: false,
  },
})
