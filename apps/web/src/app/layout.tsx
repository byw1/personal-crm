import type { Metadata, Viewport } from 'next';
import { BRAND, SURFACE } from '@crm/brand';
import { ComfortScript } from '@/components/brand/comfort';
import { ThemeScript } from '@/components/brand/theme';
import '@fontsource-variable/inter/opsz.css';
import './globals.css';

export const metadata: Metadata = {
  title: { default: BRAND.name, template: `%s · ${BRAND.name}` },
  description: BRAND.tagline,
  applicationName: BRAND.name,
  appleWebApp: { capable: true, title: BRAND.name, statusBarStyle: 'default' },
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/icons/192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/icons/apple-180.png',
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Lets the layout reach under the iPhone notch and home bar; the shell pads
  // with env(safe-area-inset-*).
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: SURFACE.light },
    { media: '(prefers-color-scheme: dark)', color: SURFACE.dark },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ThemeScript />
        <ComfortScript />
      </head>
      <body className="min-h-screen bg-neutral-50 text-neutral-900 antialiased dark:bg-neutral-950 dark:text-neutral-100">
        {children}
      </body>
    </html>
  );
}
