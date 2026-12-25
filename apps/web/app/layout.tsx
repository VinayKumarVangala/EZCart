import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { DevPanel } from '@/components/dev-panel';
import { Header } from '@/components/header';
import { AppProvider } from '@/lib/state';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'EZ Cart: shop from stores near you', template: '%s | EZ Cart' },
  description: 'Find products in nearby stores and get them delivered.',
};
export const viewport: Viewport = { themeColor: '#14532d' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-IN">
      <body>
        <AppProvider>
          <a className="skip" href="#main">
            Skip to content
          </a>
          <Header />
          <main id="main" className="page">
            {children}
          </main>
          <DevPanel />
        </AppProvider>
      </body>
    </html>
  );
}
