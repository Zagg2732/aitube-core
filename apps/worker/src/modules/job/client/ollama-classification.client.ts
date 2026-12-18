import { type ClassificationResult, classificationDecisionSchema } from '@aitube/job-contracts'
import { createOllamaModelCheck, OLLAMA_URL } from 'yt2script'
import { buildClassificationMessages, PROMPT_VERSION } from './classification-prompt.js'
import type { JobChildRequest } from './job-process.client.js'
import type { ReportJobProgress } from './job-progress.js'

type ClassifyChildRequest = Extract<JobChildRequest, { kind: 'classify' }>
type ClassificationMessages = ReturnType<typeof buildClassificationMessages>

const CLASSIFICATION_ATTEMPTS = 3
const CHAT_TIMEOUT_MS = 600_000
const CHAT_URL = new URL('/api/chat', OLLAMA_URL)
const DECISION_FORMAT = classificationDecisionSchema.toJSONSchema()

export class ClassificationError extends Error {}

export async function createClassificationResult(
  request: ClassifyChildRequest,
  report: ReportJobProgress,
): Promise<ClassificationResult> {
  const model = request.params.classificationModel
  report({ type: 'stage', stage: 'check-model' })
  await createOllamaModelCheck()(model)

  const messages = buildClassificationMessages(request.input)
  report({ type: 'stage', stage: 'classify' })
  for (let attempts = 1; attempts <= CLASSIFICATION_ATTEMPTS; attempts += 1) {
    report({
      type: 'attempt',
      stage: 'classify',
      attempt: attempts,
      attempts: CLASSIFICATION_ATTEMPTS,
    })
    const reply = await fetchClassificationReply(model, messages, request.summaryContextLength)
    const decision = parseClassificationReply(reply)
    if (decision !== null) return { model, promptVersion: PROMPT_VERSION, ...decision, attempts }
  }
  throw new ClassificationError('Ollama 분류 응답이 결과 계약을 충족하지 않았습니다.')
}

async function fetchClassificationReply(
  model: string,
  messages: ClassificationMessages,
  contextLength: number,
): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(CHAT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        format: DECISION_FORMAT,
        stream: false,
        think: false,
        truncate: false,
        options: { temperature: 0, num_ctx: contextLength },
      }),
      signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
    })
  } catch {
    throw new ClassificationError('Ollama 분류 요청에 실패했습니다.')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new ClassificationError('Ollama 분류 요청이 거절됐습니다.')
  }
  try {
    return await response.json()
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw new ClassificationError('Ollama 분류 응답을 읽을 수 없습니다.')
  }
}

function parseClassificationReply(reply: unknown) {
  const content = (reply as { message?: { content?: unknown } } | null)?.message?.content
  if (typeof content !== 'string') return null

  let decision: unknown
  try {
    decision = JSON.parse(content)
  } catch {
    return null
  }
  const parsed = classificationDecisionSchema.safeParse(decision)
  return parsed.success ? parsed.data : null
}
