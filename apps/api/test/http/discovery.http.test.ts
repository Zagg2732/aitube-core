import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import type { INestApplication } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { syntheticChannel } from '../fixtures/youtube/channels.js'

const savedSampleDir = process.env.YOUTUBE_SAMPLE_DIR
let app: INestApplication
let previewUrl: URL
let sampleDir: string

beforeAll(async () => {
  // 합성 샘플: 검색 4건(중복 1건) → 고유 3개 중 1개는 상세 누락
  sampleDir = await mkdtemp(path.join(tmpdir(), 'aitube-discovery-'))
  const searchIds = ['UCpass', 'UCreject', 'UCpass', 'UCmissing']
  await writeFile(
    path.join(sampleDir, '채널검색_response.json'),
    JSON.stringify({ items: searchIds.map((channelId) => ({ id: { channelId } })) }),
  )
  await writeFile(
    path.join(sampleDir, '채널상세_response.json'),
    JSON.stringify({
      items: [
        syntheticChannel({ id: 'UCreject', subscriberCount: '10' }),
        syntheticChannel({ id: 'UCpass' }),
      ],
    }),
  )

  app = await NestFactory.create(AppModule, { logger: false })
  await app.listen(0, '127.0.0.1')
  previewUrl = new URL('/admin/discovery/preview', await app.getUrl())
})

afterEach(() => {
  delete process.env.YOUTUBE_SAMPLE_DIR
})

afterAll(async () => {
  await app?.close()
  await rm(sampleDir, { recursive: true, force: true })
  if (savedSampleDir !== undefined) process.env.YOUTUBE_SAMPLE_DIR = savedSampleDir
})

describe('GET /admin/discovery/preview', () => {
  it('샘플을 중복 제거해 검색 순서대로 판정하고 summary를 집계해 200으로 반환한다', async () => {
    process.env.YOUTUBE_SAMPLE_DIR = sampleDir

    const response = await fetch(previewUrl)
    expect(response.status).toBe(200)

    const body = (await response.json()) as DiscoveryPreviewResponse
    expect(body).toMatchObject({
      ruleVersion: 'v1',
      totalSearchItems: 4,
      uniqueChannelCount: 3,
      duplicateChannelCount: 1,
      missingChannelIds: ['UCmissing'],
      summary: { total: 2, pass: 1, review: 0, reject: 1 },
    })
    expect(body.channels.map((channel) => [channel.channelId, channel.decision])).toEqual([
      ['UCpass', 'pass'],
      ['UCreject', 'reject'],
    ])
  })

  it('여러 스냅샷 누적: 채널 합집합, 같은 채널은 최신 통계', async () => {
    // 기존 무접미 파일(오래됨) + 시각별 파일(최신). sampleDir 하위라 afterAll에서 함께 지운다
    const dir = await mkdtemp(path.join(sampleDir, 'snapshots-'))
    const search = (ids: string[]) =>
      JSON.stringify({ items: ids.map((channelId) => ({ id: { channelId } })) })
    const detail = (items: unknown[]) => JSON.stringify({ items })
    await writeFile(path.join(dir, '채널검색_response.json'), search(['UCold', 'UCboth']))
    await writeFile(
      path.join(dir, '채널검색_response_20261204_120000.json'),
      search(['UCnew', 'UCboth']),
    )
    await writeFile(
      path.join(dir, '채널상세_response.json'),
      detail([
        syntheticChannel({ id: 'UCold' }),
        syntheticChannel({ id: 'UCboth', subscriberCount: '10' }),
      ]),
    )
    await writeFile(
      path.join(dir, '채널상세_response_20261204_120000.json'),
      detail([syntheticChannel({ id: 'UCnew' }), syntheticChannel({ id: 'UCboth' })]),
    )
    process.env.YOUTUBE_SAMPLE_DIR = dir

    const body = (await (await fetch(previewUrl)).json()) as DiscoveryPreviewResponse

    expect(body).toMatchObject({
      totalSearchItems: 4,
      uniqueChannelCount: 3,
      duplicateChannelCount: 1,
    })
    expect(body.channels.map((channel) => [channel.channelId, channel.decision])).toEqual([
      ['UCnew', 'pass'],
      ['UCboth', 'pass'],
      ['UCold', 'pass'],
    ])
  })

  it('영상 파일 2개 누적: 채널별로 묶고 같은 영상은 최신 파일, 게시일 내림차순 최대 10편', async () => {
    const dir = await mkdtemp(path.join(sampleDir, 'uploads-'))
    await writeFile(
      path.join(dir, '채널검색_response.json'),
      JSON.stringify({ items: [{ id: { channelId: 'UCa' } }, { id: { channelId: 'UCb' } }] }),
    )
    await writeFile(
      path.join(dir, '채널상세_response.json'),
      JSON.stringify({ items: [syntheticChannel({ id: 'UCa' }), syntheticChannel({ id: 'UCb' })] }),
    )
    // 합성 playlistItem (가짜 ID·제목). v1은 가장 최근 영상이고 두 파일에 모두 있다
    const video = (channelId: string, videoId: string, day: number, title = `합성 ${videoId}`) => ({
      id: `PLI${videoId}`,
      snippet: {
        channelId,
        title,
        description: `${videoId} 설명`,
        publishedAt: '2026-01-01T00:00:00Z',
        thumbnails: { default: { url: `https://example.invalid/${videoId}.jpg` } },
      },
      contentDetails: {
        videoId,
        videoPublishedAt: `2026-11-${String(day).padStart(2, '0')}T00:00:00Z`,
      },
    })
    const uploads = (items: unknown[]) => JSON.stringify({ items, failures: [] })
    await writeFile(
      path.join(dir, '채널동영상목록_response_20261205_000000.json'),
      uploads([
        video('UCa', 'v1', 30, '옛 제목'),
        ...[2, 3, 4, 5, 6].map((n) => video('UCa', `v${n}`, n)),
        video('UCb', 'vb1', 1),
      ]),
    )
    await writeFile(
      path.join(dir, '채널동영상목록_response_20261205_120000.json'),
      uploads([
        video('UCa', 'v1', 30, '새 제목'),
        ...[7, 8, 9, 10, 11, 12].map((n) => video('UCa', `v${n}`, n)),
      ]),
    )
    process.env.YOUTUBE_SAMPLE_DIR = dir

    const body = (await (await fetch(previewUrl)).json()) as DiscoveryPreviewResponse
    const [channelA, channelB] = body.channels

    expect(channelA.recentVideos.map((recent) => recent.videoId)).toEqual([
      'v1',
      'v12',
      'v11',
      'v10',
      'v9',
      'v8',
      'v7',
      'v6',
      'v5',
      'v4',
    ])
    expect(channelA.recentVideos[0]).toEqual({
      videoId: 'v1',
      title: '새 제목',
      description: 'v1 설명',
      publishedAt: '2026-11-30T00:00:00Z',
      thumbnailUrl: 'https://example.invalid/v1.jpg',
    })
    expect(channelB.recentVideos.map((recent) => recent.videoId)).toEqual(['vb1'])
  })

  it('REJECT 채널은 영상 파일에 그 채널 영상이 남아 있어도 recentVideos가 빈 배열이다', async () => {
    const dir = await mkdtemp(path.join(sampleDir, 'reject-'))
    await writeFile(
      path.join(dir, '채널검색_response.json'),
      JSON.stringify({ items: [{ id: { channelId: 'UCrejected' } }] }),
    )
    await writeFile(
      path.join(dir, '채널상세_response.json'),
      JSON.stringify({ items: [syntheticChannel({ id: 'UCrejected', subscriberCount: '10' })] }),
    )
    await writeFile(
      path.join(dir, '채널동영상목록_response_20261205_000000.json'),
      JSON.stringify({
        items: [
          {
            snippet: { channelId: 'UCrejected', title: '합성 영상' },
            contentDetails: { videoId: 'vrej1', videoPublishedAt: '2026-11-01T00:00:00Z' },
          },
        ],
      }),
    )
    process.env.YOUTUBE_SAMPLE_DIR = dir

    const body = (await (await fetch(previewUrl)).json()) as DiscoveryPreviewResponse

    expect(body.channels.map((channel) => [channel.decision, channel.recentVideos])).toEqual([
      ['reject', []],
    ])
  })

  it('YOUTUBE_SAMPLE_DIR가 없으면 503을 반환한다', async () => {
    const response = await fetch(previewUrl)
    expect(response.status).toBe(503)
  })

  it('샘플 파일이 없으면 내부 파일 경로를 노출하지 않고 503을 반환한다', async () => {
    process.env.YOUTUBE_SAMPLE_DIR = path.join(sampleDir, 'does-not-exist')

    const response = await fetch(previewUrl)
    const text = await response.text()

    expect(response.status).toBe(503)
    expect(text).not.toContain(sampleDir)
    expect(text).not.toMatch(/ENOENT|채널검색_response/)
  })
})
