import { z } from 'zod'
import { summaryModelSchema } from './job.js'

export type ClassificationCategory = (typeof CLASSIFICATION_CATEGORIES)[number]
export type PublicVideoCategory = (typeof PUBLIC_VIDEO_CATEGORIES)[number]
export type ClassifyJobInput = z.infer<typeof classifyJobInputSchema>
export type ClassificationResult = z.infer<typeof classificationResultSchema>

export const PUBLIC_VIDEO_CATEGORIES = ['DEV', 'NEWS', 'WORK', 'CREATE', 'TALK', 'ETC'] as const
export const CLASSIFICATION_CATEGORIES = [...PUBLIC_VIDEO_CATEGORIES, 'UNCLASSIFIED'] as const

const classificationCategorySchema = z.enum(CLASSIFICATION_CATEGORIES)
const classificationText = {
  title: z.string(),
  description: z.string(),
  oneLine: z.string(),
  keyPoints: z.array(z.string()),
}

export const classifyJobInputSchema = z.strictObject({
  ...classificationText,
  examples: z.array(
    z.strictObject({ ...classificationText, category: classificationCategorySchema }),
  ),
})

/** Ollama의 모델 응답. 모델 이름·프롬프트 버전·시도 횟수는 워커가 채운다. */
export const classificationDecisionSchema = z
  .strictObject({
    category: classificationCategorySchema,
    runnerUp: classificationCategorySchema.nullable(),
    confidence: z.enum(['high', 'mid', 'low']),
    reason: z.string().trim().min(1),
  })
  .refine((decision) => decision.category !== decision.runnerUp, {
    path: ['runnerUp'],
    message: '2순위는 판정한 분류와 달라야 합니다.',
  })

export const classificationResultSchema = classificationDecisionSchema.safeExtend({
  model: summaryModelSchema,
  promptVersion: z.string().min(1),
  attempts: z.number().int().min(1),
})
