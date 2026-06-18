import type { Metadata, Viewport } from 'next';
import './globals.css';
import { EnboxProvider } from '../lib/enbox-context';
import { TopBar } from '../components/TopBar';
import { RegisterServiceWorker } from '../components/RegisterServiceWorker';

export const metadata: Metadata = {
  title: 'DWN News',
  description: 'A sovereign, user-owned Hacker News built on Enbox DWNs with a tri-agent discovery swarm.',
  applicationName: 'DWN News',
  manifest: '/manifest.webmanifest',
};

export const viewport: Viewport = {
  themeColor: '#0b0e14',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-ink-950 font-sans text-[15px] antialiased">
        <EnboxProvider>
          <TopBar />
          <main className="mx-auto w-full max-w-4xl px-3 pb-24 pt-4 sm:px-6">{children}</main>
          <footer className="mx-auto max-w-4xl px-6 pb-10 text-center text-xs text-ink-400">
            Every post, comment and vote lives in its author&apos;s DWN.
            Discovery by the Voyager / Hermes / OpenClaw swarm.
          </footer>
        </EnboxProvider>
        <RegisterServiceWorker />
      </body>
    </html>
  );
}
