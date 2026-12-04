import path from 'node:path'
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  output: 'standalone',
  // npm 워크스페이스 루트 기준으로 의존성을 추적해 standalone 산출물에 포함한다.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
}

export default nextConfig
