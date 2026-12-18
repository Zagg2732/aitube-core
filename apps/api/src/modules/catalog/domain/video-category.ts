import type { AdminVideoCategory, FinalVideoCategory } from '@aitube/contracts'

type Category = AdminVideoCategory['category']

export function resolveVideoCategory(admin: Category, model: Category): FinalVideoCategory {
  if (admin !== null) return { category: admin, source: 'admin' }
  if (model !== null) return { category: model, source: 'model' }
  return { category: null, source: null }
}
