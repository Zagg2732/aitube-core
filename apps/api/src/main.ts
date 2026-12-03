import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module.js'

async function bootstrap() {
  const host = process.env.HOST || '127.0.0.1'
  const port = Number(process.env.PORT || '3001')

  const app = await NestFactory.create(AppModule)
  app.enableShutdownHooks()
  await app.listen(port, host)
}

await bootstrap()
