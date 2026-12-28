import type { Metadata, Viewport } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import localFont from 'next/font/local'
import './globals.css'

// Newsreader, cut down to the one weight we use, which makes it a third of the size. How, and its licence: app/fonts/README.md
const serif = localFont({
  src: './fonts/newsreader-300.woff2',
  weight: '300',
  variable: '--font-serif',
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
})
// Downloaded when the app is built, and served by us. Nothing is requested from Google while somebody reads the page.
// Letters like ő are in a file of their own, which is only fetched when a name needs it.
const sans = Geist({ subsets: ['latin'], variable: '--font-sans', display: 'swap' })
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap', preload: false })

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? 'http://localhost:3100'),
  title: { default: 'LostAck: failure tests for AI booking agents', template: '%s | LostAck' },
  description: 'Lose the reply, and see if your AI agent books twice. LostAck saves the booking, goes quiet, and then checks a real Postgres database.',
}
export const viewport: Viewport = { themeColor: '#191a19' }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <a href="#main" className="button signal skip">
          Skip to the content
        </a>
        {children}
      </body>
    </html>
  )
}
