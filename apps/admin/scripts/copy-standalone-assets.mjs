// standalone 서버는 .next/static·public을 포함하지 않으므로 빌드 직후 복사한다.
// https://nextjs.org/docs/app/api-reference/config/next-config-js/output#automatically-copying-traced-files
import { cpSync, existsSync, rmSync } from 'node:fs'
import path from 'node:path'

const appDir = path.resolve(import.meta.dirname, '..')
const standaloneAppDir = path.join(appDir, '.next/standalone/apps/admin')

if (!existsSync(path.join(standaloneAppDir, 'server.js'))) {
  console.error(
    `standalone 산출물이 없습니다: ${path.relative(appDir, standaloneAppDir)}/server.js`,
  )
  process.exit(1)
}

const copies = [
  [path.join(appDir, '.next/static'), path.join(standaloneAppDir, '.next/static')],
  [path.join(appDir, 'public'), path.join(standaloneAppDir, 'public')],
]

for (const [from, to] of copies) {
  if (!existsSync(from)) continue
  rmSync(to, { recursive: true, force: true })
  cpSync(from, to, { recursive: true })
  console.log(`복사: ${path.relative(appDir, from)} → ${path.relative(appDir, to)}`)
}
