// 고정 revision의 모델 파일을 받아 sha256을 확인한다(이미지 빌드·CI·로컬 시험 공용). 실행 중인 embedder는 원격에서 받지 않는다.
//   node scripts/fetch-model.mjs <모델 루트>
// <모델 루트>/<repository>/ 아래에 파일을 두고 <모델 루트>/model-manifest.json을 복사한다(embedder가 모델 이름·revision을 여기서 읽는다).
// 이미 있고 sha256이 맞는 파일은 다시 받지 않는다. 하나라도 받지 못하거나 sha256이 다르면 0이 아닌 코드로 끝난다.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const MANIFEST_PATH = fileURLToPath(new URL('../model-manifest.json', import.meta.url))
const HUB_URL = 'https://huggingface.co'

const modelRoot = process.argv[2]
if (!modelRoot) {
  console.error('사용법: node scripts/fetch-model.mjs <모델 루트>')
  process.exit(2)
}

const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'))
const modelDir = resolve(modelRoot, manifest.repository)
for (const file of manifest.files) {
  await fetchVerifiedFile(file)
}
await copyFile(MANIFEST_PATH, join(modelRoot, 'model-manifest.json'))
console.log(
  `모델 준비 완료: ${manifest.repository}@${manifest.revision} (${manifest.files.length}개 파일)`,
)

async function fetchVerifiedFile(file) {
  const target = join(modelDir, file.path)
  if ((await sha256Of(target)) === file.sha256) {
    return
  }
  const url = `${HUB_URL}/${manifest.repository}/resolve/${manifest.revision}/${file.path}`
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`${file.path} 다운로드 실패(HTTP ${response.status})`)
  }
  await mkdir(dirname(target), { recursive: true })
  const partial = `${target}.partial`
  await writeFile(partial, response.body)
  const actual = await sha256Of(partial)
  if (actual !== file.sha256) {
    await rm(partial)
    throw new Error(`${file.path} sha256 불일치(기대 ${file.sha256}, 실제 ${actual})`)
  }
  await rename(partial, target)
}

async function sha256Of(path) {
  const hash = createHash('sha256')
  try {
    for await (const chunk of createReadStream(path)) {
      hash.update(chunk)
    }
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  }
  return hash.digest('hex')
}
