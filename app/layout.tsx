import type { Metadata, Viewport } from 'next'
import { Atkinson_Hyperlegible_Next } from 'next/font/google'
import './globals.css'

const font = Atkinson_Hyperlegible_Next({ subsets: ['latin', 'latin-ext'], variable: '--font', display: 'swap', adjustFontFallback: false })

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? 'http://localhost:3100'),
  title: { default: 'LostAck: failure tests for AI booking agents', template: '%s | LostAck' },
  description: 'A test calendar that fails on purpose. See whether your AI booking agent double-books, or says “booked” when nothing was saved.',
}
export const viewport: Viewport = { themeColor: '#FFD21F' }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={font.variable}>
      <body>{children}</body>
    </html>
  )
}
