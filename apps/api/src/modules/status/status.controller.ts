import { Controller, Get, Inject } from '@nestjs/common'
import { type ServiceStatus, StatusService } from './status.service.js'

@Controller()
export class StatusController {
  constructor(@Inject(StatusService) private readonly statusService: StatusService) {}

  @Get()
  getStatus(): ServiceStatus {
    return this.statusService.getStatus()
  }
}
