import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'aitube',
  description: 'aitube 웹',
}

export default function RootLayout({ children }: LayoutProps<'/'>) {
  // 공개 화면 테마 스크립트가 첫 그림 전에 <html>의 data-theme·style을 바꾸므로 그 차이만 허용한다
  return (
    <html lang="ko" className="h-full antialiased" suppressHydrationWarning>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  )
}
