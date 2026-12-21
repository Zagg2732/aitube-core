import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'aitube 어드민',
  description: 'aitube 관리자',
}

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  )
}
