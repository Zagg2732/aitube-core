// 임베딩 모델을 로컬 모델 폴더에서만 읽어 토큰 수 계산·임베딩을 맡는다(@huggingface/transformers의 유일한 사용처).
// 모델 설정(이름·revision·sha256·차원·접두사·토큰 한도·pooling)은 apps/embedder/model-manifest.json 한 곳에 있고,
// scripts/fetch-model.mjs가 모델 루트에 복사한 그 파일을 읽는다. 원격 다운로드는 끈다(빌드 때 고정 revision·sha256으로 받아 둔다).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { env, type FeatureExtractionPipeline, pipeline } from '@huggingface/transformers'
import type { TextKind } from '../domain/embedding-limits.js'

/** model-manifest.json 중 실행에 쓰는 부분(files는 받기 스크립트만 쓴다) */
export interface ModelSettings {
  readonly repository: string
  readonly revision: string
  readonly dtype: 'q8'
  readonly dimensions: number
  readonly pooling: 'mean' | 'cls'
  readonly normalize: boolean
  /** 모델이 학습된 질의·문서 접두사. 서버가 붙인다(호출자는 원문만 보낸다) */
  readonly prefixes: Readonly<Record<TextKind, string>>
  /** 접두사·특수 토큰을 포함한 토큰 상한. 넘으면 자르지 않고 거절한다 */
  readonly maxTokens: Readonly<Record<TextKind, number>>
}

export interface EmbeddingModel {
  /** 응답에 싣는 모델 식별자: <repository>@<revision>:<dtype> */
  readonly id: string
  readonly settings: ModelSettings
  /** 특수 토큰을 포함한 토큰 수. 접두사는 호출자가 붙인 문자열 그대로 센다 */
  countTokens(texts: readonly string[]): number[]
  /** pooling·정규화는 설정대로. 모든 입력이 토큰 상한 안이어야 한다(호출자가 토큰 수로 먼저 거절) */
  embed(texts: readonly string[]): Promise<number[][]>
}

export type LoadEmbeddingModel = (modelDir: string) => Promise<EmbeddingModel>

const MANIFEST_FILE = 'model-manifest.json'
/**
 * ONNX 세션 옵션: t4g.small(2 vCPU)에서 다른 컨테이너와 CPU를 나눠 쓰므로 스레드를 2로 묶는다.
 * CPU 메모리 아레나를 끄면 추론이 끝난 뒤 큰 버퍼를 놓아 RSS가 최고치에 머무르지 않는다
 */
const SESSION_OPTIONS = { intraOpNumThreads: 2, interOpNumThreads: 1, enableCpuMemArena: false }

/** 모델 루트의 설정과 모델 파일을 읽어 추론 세션을 만든다 */
export async function loadEmbeddingModel(modelDir: string): Promise<EmbeddingModel> {
  // 우리 빌드가 고정 revision과 함께 넣은 파일이라 형식을 다시 검사하지 않는다
  const settings = JSON.parse(
    await readFile(path.join(modelDir, MANIFEST_FILE), 'utf8'),
  ) as ModelSettings
  env.allowRemoteModels = false
  env.allowLocalModels = true
  env.localModelPath = modelDir
  const extractor: FeatureExtractionPipeline = await pipeline(
    'feature-extraction',
    settings.repository,
    { dtype: settings.dtype, device: 'cpu', session_options: SESSION_OPTIONS },
  )
  return {
    id: `${settings.repository}@${settings.revision}:${settings.dtype}`,
    settings,
    countTokens: (texts) => texts.map((text) => extractor.tokenizer.encode(text).length),
    embed: async (texts) => {
      // 한 텍스트씩 돌린다: 배치 추론은 attention 활성값이 개수×길이²로 커져(32×480토큰 약 1GB) 패딩 낭비까지 있고,
      // 실측에서 한 개씩이 더 빠르고 메모리 최고치도 가장 낮았다(AGENTS.md 「측정」)
      const embeddings: number[][] = []
      for (const text of texts) {
        const output = await extractor(text, {
          pooling: settings.pooling,
          normalize: settings.normalize,
        })
        embeddings.push((output.tolist() as number[][])[0])
      }
      return embeddings
    },
  }
}
