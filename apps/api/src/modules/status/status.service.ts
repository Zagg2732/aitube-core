import { Injectable } from '@nestjs/common'

export interface ServiceStatus {
  service: 'aitube-api'
  status: 'ok'
}

/** 서비스 식별 응답(GET /). 상세 부팅 정보는 health 모듈이 맡는다. */
@Injectable()
export class StatusService {
  getStatus(): ServiceStatus {
    return { service: 'aitube-api', status: 'ok' }
  }
}
