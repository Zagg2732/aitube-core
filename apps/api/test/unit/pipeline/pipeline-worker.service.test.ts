// 워커 등록·폐기·인증 서비스(PipelineWorkerService) 단위 테스트: 저장소에는 토큰 SHA-256만 가고 원문은 반환값으로 한 번만 나온다.
import { createHash } from 'node:crypto'
import { WORKER_TOKEN_PATTERN } from '@aitube/job-contracts'
import { describe, expect, it, vi } from 'vitest'
import {
  PipelineWorkerService,
  WorkerRegistrationError,
} from '../../../src/modules/pipeline/pipeline.service.js'
import type { PipelineRepository } from '../../../src/modules/pipeline/repository/pipeline.repository.js'

const now = new Date('2026-12-09T00:00:00.000Z')

describe('워커 등록·폐기·인증(PipelineWorkerService)', () => {
  it('등록하면 계약 형식(WORKER_TOKEN_PATTERN) 토큰을 돌려주고 저장소에는 그 SHA-256만 넘긴다', async () => {
    const { service, repository, workers } = createService()
    const token = await service.registerWorker('worker-a')

    expect(token).toMatch(WORKER_TOKEN_PATTERN)
    expect(repository.insertWorker).toHaveBeenCalledWith('worker-a', sha256(token))
    expect(JSON.stringify([...workers])).not.toContain(token)
    await expect(service.findWorkerId(token)).resolves.toBe('worker-a')
  })

  it('등록마다 다른 토큰이고, 같은 ID 재등록(폐기 포함)은 거절한다', async () => {
    const { service } = createService()
    const first = await service.registerWorker('worker-a')
    const second = await service.registerWorker('worker-b')
    expect(first).not.toBe(second)
    await expect(service.registerWorker('worker-a')).rejects.toThrow(WorkerRegistrationError)
    await service.revokeWorker('worker-a')
    await expect(service.registerWorker('worker-a')).rejects.toThrow('이미 등록된 워커 ID')
  })

  it.each(['', 'Worker-A', '-worker', 'worker_a', 'a'.repeat(64)])(
    '형식이 틀린 워커 ID(%j)는 저장소를 부르지 않고 거절한다',
    async (workerId) => {
      const { service, repository } = createService()
      await expect(service.registerWorker(workerId)).rejects.toThrow(WorkerRegistrationError)
      await expect(service.revokeWorker(workerId)).rejects.toThrow(WorkerRegistrationError)
      expect(repository.insertWorker).not.toHaveBeenCalled()
      expect(repository.revokeWorker).not.toHaveBeenCalled()
    },
  )

  it('폐기하면 그 토큰은 더 이상 인증되지 않고, 미등록·이미 폐기된 워커 폐기는 거절한다', async () => {
    const { service, repository } = createService()
    const token = await service.registerWorker('worker-a')
    await service.revokeWorker('worker-a')

    expect(repository.revokeWorker).toHaveBeenCalledWith('worker-a', now)
    await expect(service.findWorkerId(token)).resolves.toBeNull()
    await expect(service.revokeWorker('worker-a')).rejects.toThrow('이미 폐기된 워커')
    await expect(service.revokeWorker('worker-z')).rejects.toThrow('등록되지 않았거나')
  })
})

/** 워커 행을 메모리에 두는 가짜 저장소와 서비스 */
function createService() {
  const workers = new Map<string, { tokenHash: string; isEnabled: boolean }>()
  const repository = {
    insertWorker: vi.fn(async (workerId: string, tokenHash: string) => {
      if (workers.has(workerId)) return false
      workers.set(workerId, { tokenHash, isEnabled: true })
      return true
    }),
    revokeWorker: vi.fn(async (workerId: string) => {
      const worker = workers.get(workerId)
      if (!worker?.isEnabled) return false
      worker.isEnabled = false
      return true
    }),
    findEnabledWorkerId: vi.fn(async (tokenHash: string) => {
      for (const [id, worker] of workers) {
        if (worker.isEnabled && worker.tokenHash === tokenHash) return id
      }
      return null
    }),
  }
  const service = new PipelineWorkerService(repository as unknown as PipelineRepository, {
    now: () => now,
  })
  return { service, repository, workers }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
