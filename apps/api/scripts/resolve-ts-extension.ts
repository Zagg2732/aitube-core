// 수집 스크립트 전용 resolve 훅. 
// 모듈을 찾지 못했고(ERR_MODULE_NOT_FOUND) 가져오는 쪽과 대상이 모두 apps/api 소스(src/·scripts/) 안일 때만 같은 이름의 .ts로 다시 찾는다. 
// 사용: node --import ./apps/api/scripts/resolve-ts-extension.ts apps/api/scripts/<스크립트>.ts
import { registerHooks } from 'node:module'

const API_ROOT = new URL('../', import.meta.url).href
const SOURCE_DIRS = [`${API_ROOT}src/`, `${API_ROOT}scripts/`]
const inSource = (url: string) => SOURCE_DIRS.some((dir) => url.startsWith(dir))

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      const parent = context.parentURL
      if (
        (error as { code?: unknown }).code === 'ERR_MODULE_NOT_FOUND' &&
        parent?.endsWith('.ts') &&
        inSource(parent) &&
        specifier.startsWith('.') &&
        specifier.endsWith('.js')
      ) {
        const candidate = `${specifier.slice(0, -'.js'.length)}.ts`
        if (inSource(new URL(candidate, parent).href)) return nextResolve(candidate, context)
      }
      throw error
    }
  },
})
