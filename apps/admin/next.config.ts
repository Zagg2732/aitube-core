import path from 'node:path'
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  output: 'standalone',
  // npm 워크스페이스 루트 기준으로 의존성을 추적해 standalone 산출물에 포함한다.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  // 공용 웹 패키지는 빌드 산출물 없이 TS·TSX 소스를 export하므로 Next가 함께 컴파일한다
  transpilePackages: ['@aitube/web-shared'],
}

export default nextConfig
