import { ImageResponse } from 'next/og';
import { appIconSvg } from '@crm/brand';

/**
 * App icons for the home screen, drawn from the brand mark in @crm/brand (the
 * same source as the Mac app icon), so a rename needs no new artwork:
 * /icons/192.png, /icons/512.png, /icons/maskable-512.png,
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

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const spec = SPECS[(await params).name];
  if (!spec) return new Response('Not found', { status: 404 });
  const { size, inset } = spec;
  const svg = appIconSvg(size, inset > 0 ? 'maskable' : 'square');
  const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} width={size} height={size} alt="" />,
    { width: size, height: size },
  );
}
