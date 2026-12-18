import { Module } from '@nestjs/common'
import { ApiConfigModule } from '../config/api-config.module.js'
import { YouTubeRawLogRepository } from './youtube-raw-log.repository.js'

@Module({
  imports: [ApiConfigModule.forFeature('youtube')],
  providers: [YouTubeRawLogRepository],
  exports: [ApiConfigModule, YouTubeRawLogRepository],
})
export class YouTubeModule {}
