// 잡 자식 프로세스의 로거: 자식은 부모의 stdout을 물려받으므로 평문 대신 부모와 같은 형식(service.name aitube-worker)의 한 줄 JSON을 쓴다
import { createWorkerLogger } from '../../../common/logging/log-format.js'

export const jobChildLogger = createWorkerLogger()
