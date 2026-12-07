import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module.js'
import type { HttpConfig } from './common/config/api-config.js'
import { HTTP_CONFIG } from './common/config/api-config.module.js'

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  app.enableShutdownHooks()
  const { host, port } = app.get<HttpConfig>(HTTP_CONFIG)
  await app.listen(port, host)
}

await bootstrap()
