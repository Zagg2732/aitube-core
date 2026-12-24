// 검색 청킹 규칙(순수, 결정적): 같은 세그먼트·같은 토크나이저면 같은 청크가 나온다. 토큰 수는 embedder /tokenize(passage,
// 접두사·특수 토큰 포함)로 센다. 색인 흐름은 docs/standards/backend-structure.md §7.2.

/** passage 토큰 수를 센다(texts는 TOKENIZE_BATCH_SIZE개 이하, 각 MAX_TEXT_LENGTH자 이하) */
export type CountPassageTokens = (texts: string[]) => Promise<number[]>

export type SearchChunkKind = 'transcript' | 'meta'

/** 전사 세그먼트(정수 ms) */
export interface TranscriptSegment {
  startMs: number
  endMs: number
  text: string
}

/** 영상 제목·요약 청크에 넣는 요약 필드(정규화한 요약의 일부) */
export interface MetaSummary {
  oneLine: string
  keyPoints: readonly string[]
  details: readonly { content: string }[]
}

/** 저장할 청크(임베딩·토큰 수는 embedder /embed 응답이 채운다). meta는 시각이 없다 */
export interface SearchChunkDraft {
  kind: SearchChunkKind
  chunkIndex: number
  startMs: number | null
  endMs: number | null
  text: string
}

/** 청크를 만드는 단위: 세그먼트, 또는 한도를 넘어 문자 기준으로 나눈 세그먼트 조각(원본 시각 그대로) */
interface ChunkUnit {
  startMs: number | null
  endMs: number | null
  text: string
}

/** embedder의 문서 토큰 한도(apps/embedder/model-manifest.json maxTokens.passage). 넘으면 422라 이 안으로 나눈다 */
export const PASSAGE_MAX_TOKENS = 480
/** 청크 목표 상한(스펙 200~320): 다음 세그먼트를 더하면 넘을 때 끊는다 */
export const TARGET_MAX_TOKENS = 320
/** embedder 요청 한 번의 텍스트 수 상한(apps/embedder MAX_BATCH_SIZE) */
export const TOKENIZE_BATCH_SIZE = 32
/** embedder가 받는 텍스트 한 개의 글자 수 상한(apps/embedder MAX_TEXT_LENGTH) */
export const MAX_TEXT_LENGTH = 8192

const UNIT_SEPARATOR = ' '
const META_LINE_SEPARATOR = '\n'

/**
 * 전사 청크. 세그먼트를 순서대로 묶어 passage 토큰 TARGET_MAX_TOKENS 안에서 최대로 채우고, 다음 청크는 앞 청크의 마지막
 * 세그먼트부터 시작한다(1세그먼트 겹침). 혼자 PASSAGE_MAX_TOKENS를 넘는 세그먼트는 문자 기준으로 나눈다(드묾)
 */
export async function buildTranscriptChunks(
  segments: readonly TranscriptSegment[],
  countTokens: CountPassageTokens,
): Promise<SearchChunkDraft[]> {
  const units = await fitUnitsToTokenLimit(toUnits(segments), countTokens)
  const drafts: SearchChunkDraft[] = []
  let start = 0
  while (start < units.length) {
    const end = await findChunkEnd(units, start, countTokens)
    drafts.push(toDraft('transcript', drafts.length, units.slice(start, end)))
    if (end === units.length) break
    // 한 단위짜리 청크에서 겹치면 같은 청크가 되풀이되므로 다음 단위로 넘어간다
    start = end - start > 1 ? end - 1 : end
  }
  return drafts
}

/** 영상 제목·요약 청크. 보통 1개이고, PASSAGE_MAX_TOKENS를 넘으면 전사 세그먼트와 같은 규칙으로 나눈다 */
export async function buildMetaChunks(
  title: string,
  summary: MetaSummary,
  countTokens: CountPassageTokens,
): Promise<SearchChunkDraft[]> {
  const text = [
    title,
    summary.oneLine,
    ...summary.keyPoints,
    ...summary.details.map(({ content }) => content),
  ]
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(META_LINE_SEPARATOR)
  if (text === '') return []
  const units = await fitUnitsToTokenLimit([{ startMs: null, endMs: null, text }], countTokens)
  return units.map((unit, index) => toDraft('meta', index, [unit]))
}

function toUnits(segments: readonly TranscriptSegment[]): ChunkUnit[] {
  return segments
    .map(({ startMs, endMs, text }) => ({ startMs, endMs, text: text.trim() }))
    .filter((unit) => unit.text !== '')
}

/** 모든 단위가 PASSAGE_MAX_TOKENS 이하가 되도록 넘는 단위만 반으로 나눈다(글자 상한을 넘는 단위는 세기 전에 나눈다) */
async function fitUnitsToTokenLimit(
  units: readonly ChunkUnit[],
  countTokens: CountPassageTokens,
): Promise<ChunkUnit[]> {
  const countable = units.flatMap(splitToTextLengthLimit)
  const counts: number[] = []
  for (let offset = 0; offset < countable.length; offset += TOKENIZE_BATCH_SIZE) {
    const batch = countable.slice(offset, offset + TOKENIZE_BATCH_SIZE)
    counts.push(...(await countTokens(batch.map(({ text }) => text))))
  }
  const fitted: ChunkUnit[] = []
  for (const [index, unit] of countable.entries()) {
    if (counts[index] <= PASSAGE_MAX_TOKENS) {
      fitted.push(unit)
      continue
    }
    fitted.push(...(await fitUnitsToTokenLimit(splitUnitInHalf(unit), countTokens)))
  }
  return fitted
}

/**
 * start에서 시작하는 청크의 끝(제외) 위치. 앞에서부터 한 단위씩 늘린 묶음의 실제 토큰 수를 한 번에 세어(합으로 어림하지 않는다)
 * TARGET_MAX_TOKENS를 처음 넘는 묶음 직전에서 끊는다. 첫 단위는 혼자 넘어도(PASSAGE_MAX_TOKENS 이하) 청크가 된다
 */
async function findChunkEnd(
  units: readonly ChunkUnit[],
  start: number,
  countTokens: CountPassageTokens,
): Promise<number> {
  let end = start + 1
  while (end < units.length) {
    const candidates = buildGrowingTexts(units, start, end)
    if (candidates.length === 0) return end
    const counts = await countTokens(candidates)
    const overIndex = counts.findIndex((count) => count > TARGET_MAX_TOKENS)
    if (overIndex !== -1) return end + overIndex
    end += candidates.length
  }
  return end
}

/** units[start..end+i] 묶음 텍스트들(i = 0부터, 요청 한 번 상한·글자 상한 안에서) */
function buildGrowingTexts(units: readonly ChunkUnit[], start: number, end: number): string[] {
  const texts: string[] = []
  let text = joinUnitTexts(units.slice(start, end))
  for (const unit of units.slice(end, end + TOKENIZE_BATCH_SIZE)) {
    text = `${text}${UNIT_SEPARATOR}${unit.text}`
    if (text.length > MAX_TEXT_LENGTH) break
    texts.push(text)
  }
  return texts
}

function splitToTextLengthLimit(unit: ChunkUnit): ChunkUnit[] {
  if (unit.text.length <= MAX_TEXT_LENGTH) return [unit]
  return splitUnitInHalf(unit).flatMap(splitToTextLengthLimit)
}

/** 글자(코드 포인트) 가운데에서, 앞쪽 절반의 뒷부분에 공백이 있으면 그 공백에서 나눈다. 조각은 원본 시각을 그대로 갖는다 */
function splitUnitInHalf(unit: ChunkUnit): ChunkUnit[] {
  const characters = [...unit.text]
  const firstHalf = characters.slice(0, Math.floor(characters.length / 2)).join('')
  const spaceAt = firstHalf.lastIndexOf(UNIT_SEPARATOR)
  const cut = spaceAt > firstHalf.length / 2 ? spaceAt : firstHalf.length
  return [unit.text.slice(0, cut), unit.text.slice(cut)]
    .map((text) => ({ startMs: unit.startMs, endMs: unit.endMs, text: text.trim() }))
    .filter((piece) => piece.text !== '')
}

function toDraft(
  kind: SearchChunkKind,
  chunkIndex: number,
  units: readonly ChunkUnit[],
): SearchChunkDraft {
  // 세그먼트는 시작 시각 순이지만 끝 시각은 앞 세그먼트가 더 늦을 수 있다(계약 허용). meta 조각은 시각이 없다
  const endTimes = units.flatMap(({ endMs }) => (endMs === null ? [] : [endMs]))
  return {
    kind,
    chunkIndex,
    startMs: units[0].startMs,
    endMs: endTimes.length === 0 ? null : Math.max(...endTimes),
    text: joinUnitTexts(units),
  }
}

function joinUnitTexts(units: readonly ChunkUnit[]): string {
  return units.map(({ text }) => text).join(UNIT_SEPARATOR)
}
