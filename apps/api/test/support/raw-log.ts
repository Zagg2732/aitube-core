// DB 테스트 공용: 지정 URI로 원본 로그 저장소를 만들고 연결·인덱스 확인(ensureIndexes)까지 마친다.
import { MongoClient } from 'mongodb'
import { YouTubeRawLogRepository } from '../../src/modules/discovery/repository/youtube-raw-log.repository.js'

export interface OpenedRawLog {
  repository: YouTubeRawLogRepository
  close(): Promise<void>
}

/** MongoModule과 같은 옵션의 클라이언트로 연다. 실패하면 클라이언트를 닫고 정제된 오류를 그대로 던진다. */
export async function openRawLog(uri: string): Promise<OpenedRawLog> {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 })
  const repository = new YouTubeRawLogRepository(client, uri)
  try {
    await repository.ensureIndexes()
  } catch (error) {
    await client.close().catch(() => {})
    throw error
  }
  return { repository, close: () => client.close() }
}
