// embedder 진입점: 설정 검증 → 서버 기동 → 모델 로드. 모델을 못 읽으면 코드 1로 끝나 restart 정책이 다시 띄운다.
// SIGTERM·SIGINT는 새 연결을 받지 않고 진행 중 요청이 끝나면 코드 0으로 끝난다.
import { startEmbedder } from './app.js'
import { readEmbedderConfig } from './common/config/embedder-config.js'
import { createEmbedderLogger } from './common/logging/log-format.js'
import { loadEmbeddingModel } from './modules/embedding/client/embedding-model.client.js'

const logger = createEmbedderLogger()
const config = readEmbedderConfig()
const app = await startEmbedder(config, logger, loadEmbeddingModel)
logger.info({ 'server.port': config.port }, 'embedder listening')

app.modelLoaded.catch((error: unknown) => {
  logger.error(
    { 'error.type': error instanceof Error ? error.name : typeof error },
    'model load failed',
  )
  process.exit(1)
})

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    logger.info({ signal }, 'shutting down')
    app.server.close(() => process.exit(0))
    app.server.closeIdleConnections()
  })
}
