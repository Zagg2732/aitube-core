// 요청 형식 한도(모델과 무관). 모델별 값(접두사·토큰 한도·차원)은 model-manifest.json에 있다. 근거는 AGENTS.md 「한도」.

export type TextKind = 'query' | 'passage'

export const TEXT_KINDS: readonly TextKind[] = ['query', 'passage']

/** 요청 하나의 텍스트 개수 상한. 추론은 한 개씩 돌아 메모리 최고치는 개수와 무관하고, 개수는 대기 시간만 늘린다 */
export const MAX_BATCH_SIZE = 32
/** 텍스트 하나의 글자 수 상한: 토큰화 전에 큰 입력을 막는다. 480토큰 문서보다 충분히 크다 */
export const MAX_TEXT_LENGTH = 8192
/** 추론 요청은 한 번에 하나만 돈다. 실행 중을 포함해 받아 둘 수 있는 추론 요청 수(실행 1 + 대기 7), 넘으면 503 */
export const MAX_PENDING_REQUESTS = 8
