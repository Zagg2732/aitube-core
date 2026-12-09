// 합성 fixture 로더. 매번 새 객체를 돌려줘 테스트가 서로의 변형에 영향받지 않는다.
import { readFileSync } from 'node:fs'

export const loadFixture = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
