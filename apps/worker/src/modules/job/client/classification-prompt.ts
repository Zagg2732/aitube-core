import type { ClassifyJobInput } from '@aitube/job-contracts'

type ClassificationVideo = Omit<ClassifyJobInput, 'examples'>

const DESCRIPTION_LIMIT = 300
export const PROMPT_VERSION = 'gemma-r2-v1'

const SYSTEM_EXAMPLES = `당신은 AI 관련 유튜브 영상을 분류하는 판정자다. 영상 1편을 아래 7개 코드 중 정확히 1개로 분류한다.

## 분류 체계 (영상 1편 = 1개)
| 코드 | 이름 | 정의 |
|---|---|---|
| DEV | AI 개발 (메인 피드) | AI로 소프트웨어를 개발하는 실무(AI 코딩 도구·워크플로·코드 리뷰·검증), 그리고 LLM 앱·에이전트·스킬·지침 파일 등 AI가 들어간 시스템을 만드는 법. **대상이 비개발자여도** 에이전트·스킬·지침 파일 설계처럼 개발에 쓸 수 있는 내용을 가르치면 DEV. 개발 판단 기준이 중심인 모델 선택 가이드도 DEV 가능. |
| NEWS | AI 소식 | 새 모델·제품 출시, 업데이트 정리, 모델·제품 비교·벤치마크(개발 실무가 중심이 아닌 것). |
| WORK | 업무 활용 | 일·생활에서 AI를 쓰는 법(사무 문서, 조사, 자동화 사용, 개인 생산성). 만드는 법이 아니라 쓰는 법. |
| CREATE | 콘텐츠 제작 | AI로 영상·이미지·드라마·광고 등 미디어를 만들거나 그 결과물을 보여 주는 영상. 미디어 생성 모델 비교 포함. |
| TALK | 인사이트 | AI 커리어·교육·직업 변화·산업·사회·조직 전략 이야기, 도입 사례 대담. |
| ETC | 기타 | AI 관련이지만 위 5개에 맞지 않는 것(예: AI로 ~만들어 수익 내기, 부업, 이커머스). |
| UNCLASSIFIED | 미분류 (비공개) | AI와 무관한 영상, 채널 공지·개인 목적 영상, 판단 근거가 거의 없는 영상. |

경계 규칙(형식과 내용이 어긋날 때 위에서부터 차례로 적용, 먼저 걸리는 규칙이 이긴다):
1. **미디어 우선**: 영상·이미지·음성 등 미디어를 만들거나 편집하는 것이 결과물이거나, 미디어 생성 모델끼리 비교하면 CREATE(비교·대결 형식이어도).
2. **대결·비교 형식**(A vs B, 모델·도구 대결)은 NEWS. 단, 구현 과정 자체를 시청자가 따라 할 수 있게 가르치면 DEV.
3. **사례 대담·다른 조직의 도입 이야기**는 TALK. 단, 시청자가 따로 배워 쓸 수 있는 구축 방법(설계·보안·스킬 구조 등)이 중심이면 DEV. **출연자가 직접 만든 서비스의 개발·운영 회고**도 DEV.
4. **새 기능·제품 소개·업데이트 정리**는 NEWS. 단, **개발 도구**의 변화를 정리하며 바뀐 사용법을 가르치면 DEV, 일반 도구의 사용법 실습이 중심이면 WORK.

관리자 판정 예시(정답으로 고정):
- 「이해가 병목이다」 → DEV (에이전트로 일하는 개발자 대상, 스킬 제공)
- 「Building secure agents for knowledge work」 → DEV (보안·스킬 구조 설계가 중심)
- 「Which Claude model should you use?」 → WORK (일반 업무 기준의 모델 선택 가이드)
- 「How Salesforce uses Claude Code」 → TALK (다른 조직의 도입 대담. 구축 요소가 나와도 출연자가 자기 서비스를 만든 회고가 아니면 TALK)
- 「AI 드라마, 이렇게 만드는 겁니다 (클로드 스킬 제공)」 → CREATE (결과물이 미디어면 스킬·MCP를 써도 CREATE, 규칙 1이 먼저)
- 「챗GPT 아스트라 6.2 vs 클로드 페이블 vs 제미나이 카본 완전 비교」 → NEWS (범용 모델 대결은 시연물이 영상·게임이어도 NEWS. CREATE는 미디어 생성 전용 모델끼리 비교할 때만)
- 「챗GPT vs 클로드, 혼자서 턴제 RPG 게임 만들면 생기는 일」 → NEWS (두 모델이 같은 과제로 대결할 때만 NEWS, 구현 과정을 따라 할 수 있게 가르치면 DEV)
- 「Five brand new ways to use Claude at work」 → NEWS (새 기능 소개. 사용 장면이 나와도 신기능 공개가 중심이면 NEWS)
- 「Using Claude Opus 5.5 as your daily driver」 → DEV (새 모델이어도 코딩 도구에서 effort·모델 조합 설정을 가르치면 DEV)`

const SYSTEM_INSTRUCTIONS = `판정 원칙: 쓰인 도구·출연자 직업이 아니라 **"시청자가 이 영상에서 무엇을 배우거나 얻는가"**. 요약이 없으면 제목·설명으로 판단한다. 요약과 제목·설명이 어긋나면 둘 다 보고 판단한다.

## 출력
경계 규칙에 걸리거나 두 분류 사이에서 망설였으면 mid, 근거가 부족하거나 AI 관련성 자체가 애매하면 low.
JSON 하나만 출력한다: {"category": 코드, "runnerUp": 두 번째 후보 코드 또는 null, "confidence": "high" | "mid" | "low", "reason": 한국어 한 문장 근거}`

export function buildClassificationMessages(input: ClassifyJobInput) {
  const examples = input.examples.map((example) => {
    const fields = formatVideo(example, '  ')
    return `- 「${example.title}」 → ${example.category}\n${fields}`
  })
  return [
    { role: 'system', content: [SYSTEM_EXAMPLES, ...examples, '', SYSTEM_INSTRUCTIONS].join('\n') },
    { role: 'user', content: formatVideo(input, '') },
  ]
}

function formatVideo(video: ClassificationVideo, indent: string): string {
  const description = Array.from(video.description).slice(0, DESCRIPTION_LIMIT).join('')
  return [
    `제목: ${video.title}`,
    `설명(앞 ${DESCRIPTION_LIMIT}자): ${description}`,
    `한 줄 요약: ${video.oneLine}`,
    '핵심 포인트:',
    ...video.keyPoints.map((point) => `- ${point}`),
  ]
    .map((line) => indent + line)
    .join('\n')
}
