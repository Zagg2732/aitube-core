import { Controller, Get } from '@nestjs/common'
import { HealthService, type HealthStatus } from './health.service.js'

@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  getHealth(): HealthStatus {
    return this.healthService.getHealth()
  }
}
