// embedder 조립: HTTP 서버(node:http)를 먼저 열고 모델을 읽는다. 로드 전 /health·추론 요청은 503이라
// compose healthcheck가 모델 로드 완료를 기다린다. 요청마다 접근 로그 한 줄(경로·상태·종류·개수·소요 ms, 텍스트 없음).
import { createServer, type Server } from 'node:http'
import type { Logger } from 'pino'
import type { EmbedderConfig } from './common/config/embedder-config.js'
import type { LoadEmbeddingModel } from './modules/embedding/client/embedding-model.client.js'
import { EmbeddingController } from './modules/embedding/embedding.controller.js'
import { EmbeddingService } from './modules/embedding/embedding.service.js'

export interface EmbedderApp {
  readonly server: Server
  /** 모델 로드가 끝나면(실패하면 거부) 풀린다 */
  readonly modelLoaded: Promise<void>
}

const SERVER_ERROR_STATUS = 500

/** 서버를 열고 모델 로드를 시작한다. 시험은 loadModel을 바꿔 로드 시점을 정한다 */
export async function startEmbedder(
  config: EmbedderConfig,
  logger: Logger,
  loadModel: LoadEmbeddingModel,
): Promise<EmbedderApp> {
  const service = new EmbeddingService()
  const controller = new EmbeddingController(service)
  const server = createServer((request, response) => {
    const startedAt = performance.now()
    void controller.respond(request, response).then((summary) => {
      const fields = {
        'http.request.method': request.method,
        'url.path': summary.path,
        'http.response.status_code': summary.status,
        'embed.kind': summary.kind,
        'embed.count': summary.count,
        'error.type': summary.errorType,
        'duration.ms': Math.round(performance.now() - startedAt),
      }
      if (summary.status >= SERVER_ERROR_STATUS) {
        logger.error(fields, 'request')
        return
      }
      logger.info(fields, 'request')
    })
  })
  await new Promise<void>((resolve) => server.listen(config.port, config.host, resolve))
  const loadStartedAt = performance.now()
  const modelLoaded = loadModel(config.modelDir).then((model) => {
    service.markModelAsLoaded(model)
    logger.info(
      { 'model.id': model.id, 'duration.ms': Math.round(performance.now() - loadStartedAt) },
      'model loaded',
    )
  })
  return { server, modelLoaded }
}
