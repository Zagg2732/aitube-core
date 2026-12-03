import { Injectable } from '@nestjs/common'

@Injectable()
export class AppService {
  getInfo() {
    return { service: 'aitube-api', status: 'ok' as const }
  }
}
