import { Controller, Get } from '@nestjs/common'
import { type ServiceStatus, StatusService } from './status.service.js'

@Controller()
export class StatusController {
  constructor(private readonly statusService: StatusService) {}

  @Get()
  getStatus(): ServiceStatus {
    return this.statusService.getStatus()
  }
}
