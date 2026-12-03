import { randomUUID } from 'node:crypto'
import { Injectable } from '@nestjs/common'

export interface HealthStatus {
  status: 'ok'
  bootId: string
  startedAt: string
}

@Injectable()
export class HealthService {
  private readonly health: HealthStatus = {
    status: 'ok',
    bootId: randomUUID(),
    startedAt: new Date().toISOString(),
  }

  getHealth(): HealthStatus {
    return this.health
  }
}
