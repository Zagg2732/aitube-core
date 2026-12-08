// YouTube 원본 로그(MongoDB) DB 통합 테스트. npm run verify:db가 임시 mongo를 띄우고 AITUBE_TEST_MONGODB_URI를 넘겨 실행한다.
import { Collection, type CommandStartedEvent, MongoClient, ObjectId } from 'mongodb'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  RawLogSaveError,
  YouTubeDiscoveryClient,
} from '../../src/modules/discovery/client/youtube-discovery.client.js'
import {
  RAW_LOG_COLLECTION,
  RAW_LOG_DB,
  RAW_LOG_TTL_SECONDS,
  type RawLogDocument,
  YouTubeRawLogRepository,
} from '../../src/modules/discovery/repository/youtube-raw-log.repository.js'
import { type OpenedRawLog, openRawLog } from '../support/raw-log.js'

// 앱 기본값(사용자 개발 DB)으로 붙지 않도록, verify:db가 주입하는 전용 변수가 없으면 쿼리 전에 중단한다
const testMongoUri = process.env.AITUBE_TEST_MONGODB_URI
if (!testMongoUri) {
  throw new Error('AITUBE_TEST_MONGODB_URI가 없습니다. DB 테스트는 npm run verify:db로 실행하세요.')
}

const API_KEY = 'synthetic-raw-log-key-0001'
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-synthetic-header': 'synthetic' },
  })

/** 같은 서버에 대해 DB 경로·쿼리·비밀번호를 바꾼 URI */
const variantUri = (change: (url: URL) => void) => {
  const url = new URL(testMongoUri)
  change(url)
  return url.toString()
}

const admin = new MongoClient(testMongoUri)
let opened: OpenedRawLog
let repository: YouTubeRawLogRepository

beforeAll(async () => {
  opened = await openRawLog(testMongoUri)
  repository = opened.repository
})

afterAll(async () => {
  await opened?.close()
  await admin.close()
})

const rawLogs = () => admin.db(RAW_LOG_DB).collection(RAW_LOG_COLLECTION)

describe('YouTube 원본 로그 저장소(MongoDB)', () => {
  it('fetchedAt TTL 인덱스(30일)와 entityIds 인덱스가 있다', async () => {
    const indexes = await rawLogs().listIndexes().toArray()
    const ttl = indexes.find((index) => index.key.fetchedAt === 1)
    expect(ttl?.expireAfterSeconds).toBe(RAW_LOG_TTL_SECONDS)
    expect(RAW_LOG_TTL_SECONDS).toBe(2592000)
    expect(indexes.some((index) => index.key.entityIds === 1)).toBe(true)
  })

  it('성공 응답을 원본으로 저장하고 키 문자열·헤더 없이 entityIds를 중복 없이 추출한다', async () => {
    const body = {
      kind: 'youtube#playlistItemListResponse',
      // 본문에 키 문자열이 섞여 와도 저장본에는 남지 않아야 한다
      note: `echo ${API_KEY}`,
      items: [
        { snippet: { channelId: 'UCsynthRaw01' }, contentDetails: { videoId: 'synthRawV01' } },
        { snippet: { channelId: 'UCsynthRaw01' }, contentDetails: { videoId: 'synthRawV02' } },
      ],
    }
    const client = new YouTubeDiscoveryClient(API_KEY, repository, async () => jsonResponse(body))

    const result = await client.getRecentUploads('UUsynthRaw01')

    expect(result.data.items).toHaveLength(2)
    const doc = await rawLogs().findOne({ 'params.playlistId': 'UUsynthRaw01' })
    expect(doc).not.toBeNull()
    expect(JSON.stringify(doc)).not.toContain(API_KEY)
    expect(JSON.stringify(doc)).not.toMatch(/x-synthetic-header|x-goog-api-key/i)
    expect(Object.keys(doc ?? {}).sort()).toEqual(
      [
        '_id',
        'body',
        'durationMs',
        'entityIds',
        'fetchedAt',
        'ok',
        'params',
        'resource',
        'status',
      ].sort(),
    )
    expect(doc).toMatchObject({
      resource: 'playlistItems',
      status: 200,
      ok: true,
      entityIds: ['synthRawV01', 'UCsynthRaw01', 'synthRawV02'],
      body: { ...body, note: 'echo [REDACTED]' },
    })
    expect(doc?.fetchedAt).toBeInstanceOf(Date)
    expect(typeof doc?.durationMs).toBe('number')
  })

  it('실패 응답도 ok:false·entityIds []로 저장한 뒤 기존 오류로 throw한다', async () => {
    const errorBody = { error: { code: 404, errors: [{ reason: 'playlistNotFound' }] } }
    const client = new YouTubeDiscoveryClient(API_KEY, repository, async () =>
      jsonResponse(errorBody, 404),
    )

    const error = await client.getRecentUploads('UUsynthMissing').catch((caught: Error) => caught)

    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(RawLogSaveError)
    expect((error as Error).message).toContain('404')
    const doc = await rawLogs().findOne({ 'params.playlistId': 'UUsynthMissing' })
    expect(doc).toMatchObject({ status: 404, ok: false, entityIds: [], body: errorBody })
  })

  it('URI의 DB 경로·w=0과 무관하게 aitube DB에 majority 확인 쓰기로 저장한다', async () => {
    const uri = variantUri((url) => {
      url.pathname = '/aitube_other'
      url.searchParams.set('w', '0')
    })
    // 실제로 서버에 보낸 insert 명령의 writeConcern을 기록한다
    const other = await openRawLog(uri, { monitorCommands: true })
    const inserts: CommandStartedEvent[] = []
    other.client.on('commandStarted', (event) => {
      if (event.commandName === 'insert') inserts.push(event)
    })
    try {
      const client = new YouTubeDiscoveryClient(API_KEY, other.repository, async () =>
        jsonResponse({ items: [{ id: 'UCsynthW0' }] }),
      )
      await client.getChannels(['UCsynthW0'])
    } finally {
      await other.close()
    }

    expect(inserts).toHaveLength(1)
    expect(inserts[0].databaseName).toBe(RAW_LOG_DB)
    expect(inserts[0].command.insert).toBe(RAW_LOG_COLLECTION)
    expect(inserts[0].command.writeConcern?.w).toBe('majority')
    expect(await rawLogs().findOne({ entityIds: 'UCsynthW0' })).toMatchObject({
      resource: 'channels',
    })
    const otherDb = admin.db('aitube_other')
    expect(await otherDb.listCollections({ name: RAW_LOG_COLLECTION }).toArray()).toEqual([])
  })

  it('insertOne 결과가 acknowledged=false면 저장 실패로 처리해 결과를 돌려주지 않는다', async () => {
    const spy = vi
      .spyOn(Collection.prototype, 'insertOne')
      .mockResolvedValueOnce({ acknowledged: false } as never)
    try {
      const client = new YouTubeDiscoveryClient(API_KEY, repository, async () =>
        jsonResponse({ items: [] }),
      )
      const error = await client.searchChannels('AI').catch((caught: Error) => caught)

      expect(error).toBeInstanceOf(RawLogSaveError)
      expect((error as Error).message).toContain('acknowledged=false')
    } finally {
      spy.mockRestore()
    }
  })

  it('연결 실패 오류는 URI 비밀번호 없이 정제된 메시지만 담고 cause가 없다', async () => {
    const uri = variantUri((url) => {
      url.password = 'synthWrongPw0001'
    })

    const error = await openRawLog(uri).catch((caught: Error) => caught)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/^MongoDB 연결 실패: /)
    expect((error as Error).message).not.toContain('synthWrongPw0001')
    expect((error as Error).cause).toBeUndefined()
  })

  it('fetchedAt에 다른 TTL 값의 인덱스가 이미 있으면 인덱스 확인(ensureIndexes)이 오류로 실패한다', async () => {
    const collection = rawLogs()
    await collection.dropIndex('fetchedAt_1')
    await collection.createIndex({ fetchedAt: 1 }, { expireAfterSeconds: 60 }, undefined)
    try {
      await expect(openRawLog(testMongoUri)).rejects.toThrow(
        /인덱스 생성 실패|TTL 인덱스가 정책 값/,
      )
    } finally {
      // 정책 값으로 되돌린다(다음 연결이 다시 만든다)
      await collection.dropIndex('fetchedAt_1')
      await (await openRawLog(testMongoUri)).close()
    }
  })

  it('인덱스 생성은 성공해도 목록에 fetchedAt 인덱스가 하나 더 있으면 TTL 정책 재검증에서 실패한다', async () => {
    const collection = rawLogs()
    // 정책 TTL 인덱스(fetchedAt_1)는 그대로 두어 createIndex는 충돌 없이 성공한다
    await collection.createIndex({ fetchedAt: -1 }, { name: 'synth_fetchedAt_desc' })
    try {
      const error = await openRawLog(testMongoUri).catch((caught: Error) => caught)

      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(
        /fetchedAt TTL 인덱스가 정책 값\(2592000초\)과 다릅니다/,
      )
      expect((error as Error).message).not.toContain('인덱스 생성 실패')
      expect((error as Error).message).toContain('synth_fetchedAt_desc')
    } finally {
      await collection.dropIndex('synth_fetchedAt_desc')
    }
    // 정리 후에는 다시 정상 통과한다
    await (await openRawLog(testMongoUri)).close()
  })

  it('TTL 인덱스 없이 읽고 식별자 일치·수집 시각/동률 정렬·50건 제한·목록 필드 투영을 지킨다', async () => {
    const collection = rawLogs()
    const entityId = `UC${'b'.repeat(22)}`
    const now = Date.now()
    const data: RawLogDocument = {
      entityIds: [entityId],
      resource: 'channels',
      status: 200,
      ok: true,
      params: { part: 'snippet' },
      body: { items: ['합성 원본'] },
      fetchedAt: new Date(now),
      durationMs: 1,
    }
    const ids = Array.from(
      { length: 53 },
      (_, i) => new ObjectId((i + 1).toString(16).padStart(24, '0')),
    )
    await collection.dropIndex('fetchedAt_1')
    try {
      await collection.insertMany([
        ...ids.map((_id, i) => ({
          ...data,
          _id,
          fetchedAt: new Date(now - Math.floor(i / 2) * 1000),
        })),
        { ...data, entityIds: ['다른 식별자'] },
      ])
      const client = new MongoClient(testMongoUri, { monitorCommands: true })
      const commands: string[] = []
      client.on('commandStarted', ({ commandName }) => commands.push(commandName))
      try {
        const reader = new YouTubeRawLogRepository(client, testMongoUri)
        const rows = await reader.listByEntityId(entityId)
        const sorted = Array.from({ length: ids.length / 2 }, (_, group) => {
          const first = ids[group * 2]
          const second = ids[group * 2 + 1]
          return [second, first].sort((left, right) =>
            right.toHexString().localeCompare(left.toHexString()),
          )
        })
          .flat()
          .slice(0, 50)
        expect(rows.map(({ _id }) => _id)).toEqual(sorted)
        for (const row of rows) {
          expect(row).not.toHaveProperty('body')
          expect(row).not.toHaveProperty('params')
          expect(row).not.toHaveProperty('entityIds')
        }

        const detail = await reader.findById(ids[0].toHexString().toUpperCase())
        expect(detail).toMatchObject({ _id: ids[0], params: data.params, body: data.body })
        expect(await reader.findById(new ObjectId().toHexString())).toBeNull()
        expect(commands).toEqual(['find', 'find', 'find'])
        expect((await collection.listIndexes().toArray()).some((i) => i.key.fetchedAt)).toBe(false)
      } finally {
        await client.close()
      }
    } finally {
      await collection.deleteMany({ entityIds: { $in: [entityId, '다른 식별자'] } })
      await (await openRawLog(testMongoUri)).close()
    }
  })
})
