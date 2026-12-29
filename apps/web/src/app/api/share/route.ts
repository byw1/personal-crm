export const runtime = 'nodejs';

/**
 * Where Android's Share menu posts (see manifest.ts). The service worker
 * normally answers this itself and the post never gets here. If it isn't
 * running yet, the post arrives without the session cookie (it counts as
 * coming from another site), so nothing is read or saved: /share asks to try
 * again, and by then the service worker is there.
 */
export async function POST() {
  return new Response(null, {
    status: 303,
    headers: { location: '/share?problem=read', 'cache-control': 'no-store' },
  });
}
