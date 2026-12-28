// 공개 사이트 부하 시험(k6, Mac에서 공개 주소로: Caddy → web → api). 방문자 한 명의 흐름을 사용자마다 되풀이한다:
// 메인 피드 → 분류 탭 하나 → 피드에서 고른 영상 상세. 사이마다 읽는 시간(think time)을 둔다.
// 정적 자원(/_next/static)은 기본으로 받지 않는다(INCLUDE_STATIC=1이면 페이지가 가리키는 것을 사용자마다 한 번씩 받는다).
// web은 api 조회가 실패해도 HTTP 200으로 실패 안내(FailureAlert)를 그리므로, 그 마크업(role="alert" section 바로 안의 h2 제목)을 보고
// 실패로 센다. 영상 제목·요약에 같은 문구가 있어도 이 마크업이 아니면 정상이다.
// 상세 404(공개 아님)도 오류로 센다: id는 방금 받은 공개 피드에서 고르므로 정상이면 0건에 가깝고, 생기면 링크 추출·캐시 불일치 신호다.
// 실행 방법·변수는 infra/README.md 「부하 시험」.

import { sleep } from 'k6'
import http from 'k6/http'
import { Rate } from 'k6/metrics'
import {
  buildStages,
  buildSummary,
  buildThresholds,
  currentStageTag,
  readRequiredEnv,
  readStagePlan,
  recordResponse,
  SUMMARY_TREND_STATS,
} from './load-common.js'

/** SLO 4: 피드·상세 p95 0.5초 */
const PAGE_P95_MS = 500
const ENDPOINTS = { feed: PAGE_P95_MS, category: PAGE_P95_MS, detail: PAGE_P95_MS }
/** web 실패 화면 비율(오류율에도 듦) */
const EXTRA_RATES = ['page_failures']
/** 메인 피드 밖의 분류 탭(apps/web features/public-video/model/category.ts) */
const CATEGORY_TABS = ['NEWS', 'WORK', 'CREATE', 'TALK']
/** 피드·분류 화면을 훑는 시간과 상세를 읽는 시간(초). THINK_SCALE로 늘리고 줄인다 */
const FEED_THINK_SECONDS = { min: 2, max: 6 }
const DETAIL_THINK_SECONDS = { min: 5, max: 15 }
const REQUEST_TIMEOUT = '10s'
const VIDEO_LINK_PATTERN = /\/videos\/([A-Za-z0-9_-]{11})/g
/**
 * web 조회 실패 안내(packages/web-shared FailureAlert.tsx)가 그리는 HTML: <section role="alert" …><h2 …>제목</h2>.
 * 제목은 FAILURE_TITLES 중 공개 화면에 나오는 두 가지다
 */
const PAGE_FAILURE_PATTERN =
  /<section(?=[^>]*\srole="alert")[^>]*>\s*<h2[^>]*>(?:API에 연결할 수 없습니다|API가 오류 상태를 반환했습니다)<\/h2>/
const STATIC_ASSET_PATTERN = /\/_next\/static\/[A-Za-z0-9_./-]+\.(?:js|css)/g

const BASE_URL = readRequiredEnv('BASE_URL')
const PLAN = readStagePlan()
const THINK_SCALE = Number(__ENV.THINK_SCALE || 1)
const isStaticIncluded = __ENV.INCLUDE_STATIC === '1'
/** 이 사용자(VU)가 이미 받은 정적 자원. 브라우저 캐시처럼 같은 파일은 다시 받지 않는다 */
const fetchedAssets = new Set()
const pageFailures = new Rate('page_failures')

export const options = {
  scenarios: {
    visitors: { executor: 'ramping-vus', startVUs: 0, stages: buildStages(PLAN) },
  },
  thresholds: buildThresholds(PLAN, ENDPOINTS, EXTRA_RATES),
  summaryTrendStats: SUMMARY_TREND_STATS,
  userAgent: 'aitube-load-test (k6)',
}

export default function visitSite() {
  const feedVideoIds = getPage('/', 'feed')
  thinkFor(FEED_THINK_SECONDS)
  const category = CATEGORY_TABS[Math.floor(Math.random() * CATEGORY_TABS.length)]
  const categoryVideoIds = getPage(`/?c=${category}`, 'category')
  thinkFor(FEED_THINK_SECONDS)
  const videoIds = [...feedVideoIds, ...categoryVideoIds]
  if (videoIds.length === 0) return
  getPage(`/videos/${videoIds[Math.floor(Math.random() * videoIds.length)]}`, 'detail')
  thinkFor(DETAIL_THINK_SECONDS)
}

export function handleSummary(data) {
  return buildSummary(data, {
    title: '공개 사이트(피드·분류·상세)',
    plan: PLAN,
    endpoints: ENDPOINTS,
    extraRates: EXTRA_RATES,
  })
}

/** 페이지 하나를 받고 그 안의 영상 링크 id를 돌려준다 */
function getPage(path, endpoint) {
  const tags = { endpoint, stage: currentStageTag(PLAN) }
  const response = http.get(`${BASE_URL}${path}`, { tags, timeout: REQUEST_TIMEOUT })
  const html = typeof response.body === 'string' ? response.body : ''
  const isPageFailure = PAGE_FAILURE_PATTERN.test(html)
  pageFailures.add(isPageFailure, tags)
  recordResponse(response, tags, { isPageFailure })
  if (isStaticIncluded) getStaticAssets(html, tags.stage)
  return [...new Set([...html.matchAll(VIDEO_LINK_PATTERN)].map((match) => match[1]))]
}

/** 페이지가 가리키는 정적 JS·CSS 중 아직 안 받은 것을 브라우저처럼 한꺼번에 받는다(SLO 대상이 아니라 오류율에만 들고 5xx 비율에는 안 듦) */
function getStaticAssets(html, stage) {
  const tags = { endpoint: 'static', stage }
  const paths = [
    ...new Set([...html.matchAll(STATIC_ASSET_PATTERN)].map((match) => match[0])),
  ].filter((path) => !fetchedAssets.has(path))
  for (const path of paths) fetchedAssets.add(path)
  const responses = http.batch(
    paths.map((path) => ['GET', `${BASE_URL}${path}`, null, { tags, timeout: REQUEST_TIMEOUT }]),
  )
  for (const response of responses) recordResponse(response, tags, { isStatic: true })
}

function thinkFor({ min, max }) {
  sleep((min + Math.random() * (max - min)) * THINK_SCALE)
}
