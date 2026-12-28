// 공개 검색 api 부하 시험(k6, 운영 서버에서 docker run --rm으로 내부 compose 네트워크의 api를 직접 부른다. Caddy·web은 거치지 않는다).
// 사용자마다 검색 → 결과를 읽는 시간 → 다음 검색을 되풀이한다. 검색어는 목록을 사용자마다 다른 자리에서 돌려 같은 질의가 몰리지 않게 한다.
// 실행 방법·변수는 infra/README.md 「부하 시험」.
//
// 검색 IP 제한: api(apps/api search-rate-limit.guard.ts)는 x-aitube-client-ip가 없으면 소켓 IP로 센다. 이 시험은 그 헤더를
// 기본으로 보내지 않으므로 모든 요청이 k6 컨테이너 IP 하나로 세어져 분당 30회를 넘으면 429가 된다(search_rate_limited와 오류율에 듦).
// SIMULATE_CLIENTS=1(시험 전용)이면 사용자(VU)마다 RFC 2544 시험용 대역(198.18.0.0/15)의 다른 IP를 이 헤더로 보내
// web이 방문자 IP를 넣는 것과 같은 모양으로 사용자별로 세어지게 한다. 내부 api 주소(compose 내부망 http://api:3001)에만 쓴다.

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

/** SLO 3: 검색 p95 1.5초 */
const SEARCH_P95_MS = 1500
const ENDPOINTS = { search: SEARCH_P95_MS }
const EXTRA_RATES = ['search_keyword_mode', 'search_rate_limited']
const HTTP_OK = 200
const HTTP_TOO_MANY_REQUESTS = 429
/** 결과를 읽는 시간(초). THINK_SCALE로 늘리고 줄인다 */
const THINK_SECONDS = { min: 4, max: 10 }
const REQUEST_TIMEOUT = '10s'
/** 사용자마다 검색어 목록의 시작 자리를 이만큼 띄운다(목록 길이와 서로소) */
const VU_QUERY_OFFSET = 7
/** api가 클라이언트 IP로 믿는 헤더(apps/api search-rate-limit.guard.ts) */
const CLIENT_IP_HEADER = 'x-aitube-client-ip'
/** RFC 2544 시험용 대역 198.18.0.0/15의 둘째 칸 시작값과 한 칸의 크기 */
const TEST_NET_SECOND_OCTET = 18
const OCTET_SIZE = 256
/** 방문자가 실제로 칠 만한 질문형 검색어 */
const QUERIES = [
  '클로드 코드로 리팩터링 하는 방법',
  '커서랑 클로드 코드 차이가 뭐야',
  'MCP 서버는 어떻게 만들어',
  'RAG 검색 품질 높이는 법',
  '에이전트가 도구를 고르는 기준',
  '프롬프트 캐싱으로 비용 줄이는 방법',
  '로컬에서 LLM 돌리려면 GPU가 얼마나 필요해',
  '파인튜닝이랑 RAG 중에 뭐가 나아',
  '벡터 데이터베이스 고르는 기준',
  '코딩 에이전트에게 테스트 먼저 짜게 하려면',
  '새로 나온 모델 성능 비교',
  '오픈소스 모델이 상용 모델을 따라잡았나',
  'AI로 회의록 정리하는 방법',
  '엑셀 업무를 AI로 자동화하려면',
  '이메일 답장을 AI로 쓰는 법',
  'AI로 유튜브 썸네일 만드는 과정',
  '이미지 생성 AI로 일관된 캐릭터 만들기',
  'AI로 게임 만드는 영상',
  '영상 편집을 AI로 줄이는 방법',
  'AI 때문에 개발자 일자리가 줄어들까',
  '주니어 개발자는 AI 시대에 뭘 공부해야 해',
  'AI 스타트업은 어떻게 돈을 벌어',
  '컨텍스트 창이 길면 뭐가 좋아',
  '환각을 줄이는 프롬프트 작성법',
  '멀티 에이전트 구조는 언제 써',
  '음성 인식 모델로 자막 만드는 법',
  'AI 코드 리뷰를 팀에 도입한 후기',
  '임베딩 모델은 어떻게 고르나',
  '토큰 비용 계산하는 방법',
  'AI 에이전트 보안에서 조심할 점',
  '바이브 코딩이 뭐야',
]

const API_URL = readRequiredEnv('API_URL')
const PLAN = readStagePlan()
const THINK_SCALE = Number(__ENV.THINK_SCALE || 1)
const isClientSimulated = __ENV.SIMULATE_CLIENTS === '1'
const keywordMode = new Rate('search_keyword_mode')
const rateLimited = new Rate('search_rate_limited')

export const options = {
  scenarios: {
    searchers: { executor: 'ramping-vus', startVUs: 0, stages: buildStages(PLAN) },
  },
  thresholds: buildThresholds(PLAN, ENDPOINTS, EXTRA_RATES),
  summaryTrendStats: SUMMARY_TREND_STATS,
  userAgent: 'aitube-load-test (k6)',
}

export default function searchVideos() {
  const query = QUERIES[(__VU * VU_QUERY_OFFSET + __ITER) % QUERIES.length]
  const tags = { endpoint: 'search', stage: currentStageTag(PLAN) }
  const response = http.get(`${API_URL}/search?q=${encodeURIComponent(query)}`, {
    headers: isClientSimulated ? { [CLIENT_IP_HEADER]: toTestClientIp(__VU) } : {},
    tags,
    timeout: REQUEST_TIMEOUT,
  })
  recordResponse(response, tags)
  rateLimited.add(response.status === HTTP_TOO_MANY_REQUESTS, tags)
  if (response.status === HTTP_OK) keywordMode.add(response.json('mode') === 'keyword', tags)
  sleep((THINK_SECONDS.min + Math.random() * (THINK_SECONDS.max - THINK_SECONDS.min)) * THINK_SCALE)
}

export function handleSummary(data) {
  return buildSummary(data, {
    title: '공개 검색 api',
    plan: PLAN,
    endpoints: ENDPOINTS,
    extraRates: EXTRA_RATES,
  })
}

/** VU 번호로 정해지는 시험용 IP(198.18.0.1부터). 같은 VU는 늘 같은 IP다 */
function toTestClientIp(vu) {
  const third = Math.floor(vu / OCTET_SIZE)
  const second = TEST_NET_SECOND_OCTET + Math.floor(third / OCTET_SIZE)
  return `198.${second}.${third % OCTET_SIZE}.${vu % OCTET_SIZE}`
}
