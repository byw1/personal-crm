'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { db } from './db';
import { noteSecurity } from './security-context';
import { requireUser } from './session';
import { qrSvg, tailscaleInfo } from './ops/access';
import { pairDevice, revokeDevice } from './model/mobile';

export interface Pairing {
  server: string;
  /** `personalcrm://pair?…`: opens the iPhone app and pairs it. */
  link: string;
  qr: string;
  /** For pasting by hand, if the camera won't cooperate. */
  code: string;
}

/**
 * The address the phone should use: the private Tailscale https name when the
 * CRM is served there (it works at home and away), else the one this page is
 * open on.
 */
async function serverAddress(): Promise<string> {
  const ts = await tailscaleInfo().catch(() => null);
  if (ts?.serving && ts.url) return ts.url;
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3100';
  const proto =
    h.get('x-forwarded-proto')?.split(',')[0] ??
    (/^(localhost|127\.|\[::1\])/.test(host) || /:\d+$/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

/** Make a device token and the QR code that hands it to the iPhone app. */
export async function pairIphoneAction(): Promise<Pairing> {
  await requireUser();
  const server = await serverAddress();
  const { token } = pairDevice(db(), 'iPhone');
  await noteSecurity({ kind: 'phone_paired' });
  const link = `personalcrm://pair?${new URLSearchParams({ server, token }).toString()}`;
  revalidatePath('/settings/iphone');
  return { server, link, qr: await qrSvg(link), code: `${server} ${token}` };
}

export async function unpairIphoneAction(id: string): Promise<void> {
  await requireUser();
  revokeDevice(db(), id);
  await noteSecurity({ kind: 'phone_unpaired' });
  revalidatePath('/settings/iphone');
}
