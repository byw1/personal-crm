import { ImageResponse } from 'next/og';
import { BRAND } from '@crm/brand';

/**
 * App icons for the home screen, drawn from the brand name so a rename needs
 * no new artwork: /icons/192.png, /icons/512.png, /icons/maskable-512.png,
 * /icons/apple-180.png.
 */

export const dynamic = 'force-static';

const SPECS: Record<string, { size: number; inset: number }> = {
  '192.png': { size: 192, inset: 0 },
  '512.png': { size: 512, inset: 0 },
  // Maskable icons get cropped to a circle or squircle: keep the mark in the middle 80%.
  'maskable-512.png': { size: 512, inset: 0.1 },
  'apple-180.png': { size: 180, inset: 0 },
};

export function generateStaticParams() {
  return Object.keys(SPECS).map((name) => ({ name }));
}

const monogram = () =>
  BRAND.name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const spec = SPECS[(await params).name];
  if (!spec) return new Response('Not found', { status: 404 });
  const { size, inset } = spec;
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#171717',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: size * (1 - inset * 2),
          height: size * (1 - inset * 2),
          color: '#fafafa',
          fontSize: size * (1 - inset * 2) * 0.42,
          fontWeight: 700,
          letterSpacing: -size * 0.01,
        }}
      >
        {monogram()}
      </div>
    </div>,
    { width: size, height: size },
  );
}
