import { execFile } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { existsSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import { promisify } from 'node:util';
import QRCode from 'qrcode';
import { installConfig } from './runtime';

const run = promisify(execFile);

/**
 * The ways to reach this CRM from a phone or laptop: the LAN address, the
 * `crm.local` name the Mac mini supervisor announces over Bonjour, and an
 * https address on the owner's tailnet through `tailscale serve`.
 */
export interface AccessUrl {
  url: string;
  label: string;
  note: string;
  works: boolean | null;
  qr: string | null;
}

export interface TailscaleInfo {
  installed: boolean;
  running: boolean;
  dnsName: string | null;
  serving: boolean;
  /** Shared with the internet through Funnel (for Claude on the web and phone). */
  funnel: boolean;
  /** New enough to mark requests from the internet, which `middleware.ts` relies on. */
  marksInternet: boolean;
  url: string | null;
  error: string | null;
}

/**
 * Tailscale adds `Tailscale-Funnel-Request` from 1.74. Before that, internet
 * requests look like ones from your own network, so Funnel would open every
 * page. A version we can't read counts as too old.
 */
export function marksInternetRequests(version: string | undefined): boolean {
  const m = /^(\d+)\.(\d+)\./.exec(version ?? '');
  if (!m) return false;
  const [major, minor] = [Number(m[1]), Number(m[2])];
  return major > 1 || (major === 1 && minor >= 74);
}

export function port(): number {
  return installConfig().port;
}

/** IPv4 addresses on real network interfaces, Ethernet and Wi-Fi first. */
export function lanAddresses(): { name: string; address: string }[] {
  const out: { name: string; address: string }[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (/^(utun|bridge|awdl|llw|lo|docker|veth|br-|tailscale|ts\d)/.test(name)) continue;
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('100.')) {
        out.push({ name, address: i.address });
      }
    }
  }
  const rank = (n: string) => (/^en\d/.test(n) ? Number(n.slice(2)) : /^eth/.test(n) ? 10 : 50);
  return out.sort((a, b) => rank(a.name) - rank(b.name));
}

async function resolves(name: string): Promise<boolean> {
  try {
    await Promise.race([
      lookup(name, { family: 4 }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500)),
    ]);
    return true;
  } catch {
    return false;
  }
}

export function tailscaleBin(): string | null {
  const candidates = [
    process.env.CRM_TAILSCALE_BIN,
    '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
    '/opt/homebrew/bin/tailscale',
    '/usr/local/bin/tailscale',
    '/usr/bin/tailscale',
  ];
  return candidates.find((c): c is string => !!c && existsSync(c)) ?? null;
}

interface ServeConfig {
  TCP?: Record<string, { HTTPS?: boolean }>;
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
  AllowFunnel?: Record<string, boolean>;
}

export async function tailscaleInfo(): Promise<TailscaleInfo> {
  const bin = tailscaleBin();
  const none: TailscaleInfo = {
    installed: !!bin,
    running: false,
    dnsName: null,
    serving: false,
    funnel: false,
    marksInternet: false,
    url: null,
    error: null,
  };
  if (!bin) return none;
  try {
    const { stdout } = await run(bin, ['status', '--json'], { timeout: 5000 });
    const status = JSON.parse(stdout) as {
      Version?: string;
      BackendState?: string;
      Self?: { DNSName?: string };
    };
    const dnsName = status.Self?.DNSName?.replace(/\.$/, '') || null;
    if (status.BackendState !== 'Running' || !dnsName) {
      return { ...none, error: `Tailscale is ${status.BackendState ?? 'not connected'}.` };
    }
    let serving = false;
    let funnel = false;
    try {
      const serve = await run(bin, ['serve', 'status', '--json'], { timeout: 5000 });
      const cfg = JSON.parse(serve.stdout || '{}') as ServeConfig;
      const p = port();
      serving = Object.values(cfg.Web ?? {}).some((site) =>
        Object.values(site.Handlers ?? {}).some((h) =>
          new RegExp(`(127\\.0\\.0\\.1|localhost):${p}/?$`).test(h.Proxy ?? ''),
        ),
      );
      funnel = cfg.AllowFunnel?.[`${dnsName}:443`] === true;
    } catch {
      /* older clients: treat as not serving */
    }
    return {
      installed: true,
      running: true,
      dnsName,
      serving,
      funnel,
      marksInternet: marksInternetRequests(status.Version),
      url: `https://${dnsName}`,
      error: null,
    };
  } catch (err) {
    return { ...none, error: (err as Error).message.split('\n')[0] ?? 'Tailscale didn’t answer.' };
  }
}

/** `tailscale serve --bg <port>`: https on the tailnet, proxied to this app. Also ends Funnel. */
export const enableTailscaleServe = () => tailscaleShare('serve');

/**
 * `tailscale funnel --bg <port>`: the same address, reachable from the
 * internet too. Only used for Claude on the web; `middleware.ts` refuses
 * everything else that comes in this way.
 */
export const enableTailscaleFunnel = () => tailscaleShare('funnel');

async function tailscaleShare(how: 'serve' | 'funnel'): Promise<string | null> {
  const bin = tailscaleBin();
  if (!bin) return 'Tailscale isn’t installed on this Mac.';
  try {
    await run(bin, [how, '--bg', String(port())], { timeout: 30000 });
    return null;
  } catch (err) {
    const e = err as { stderr?: string; message: string };
    const text = (e.stderr || e.message).trim();
    if (how === 'funnel' && /funnel/i.test(text)) {
      return `Tailscale needs Funnel allowed for this computer first. ${text}`;
    }
    if (/https|cert/i.test(text)) {
      return `${text} Turn on MagicDNS and HTTPS Certificates at login.tailscale.com/admin/dns, then try again.`;
    }
    return text;
  }
}

export async function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
}

export async function accessUrls(): Promise<{ urls: AccessUrl[]; tailscale: TailscaleInfo }> {
  const p = port();
  const urls: AccessUrl[] = [];
  const tailscale = await tailscaleInfo();
  if (tailscale.serving && tailscale.url) {
    urls.push({
      url: tailscale.url,
      label: 'Anywhere (Tailscale)',
      note: 'https, on any device signed in to your tailnet, at home or away.',
      works: true,
      qr: await qrSvg(tailscale.url),
    });
  }
  const mdns = installConfig().mdnsName;
  if (mdns) {
    const ok = await resolves(`${mdns}.local`);
    const url = `http://${mdns}.local:${p}`;
    urls.push({
      url,
      label: 'Home network name',
      note: ok
        ? 'Works on Macs, iPhones and iPads on the same Wi-Fi.'
        : 'Not answering yet. It is announced while the CRM runs on the Mac mini.',
      works: ok,
      qr: await qrSvg(url),
    });
  }
  for (const { address, name } of lanAddresses()) {
    const url = `http://${address}:${p}`;
    urls.push({
      url,
      label: 'Home network address',
      note: `Any device on the same network (${name}). The address can change if the router restarts.`,
      works: true,
      qr: await qrSvg(url),
    });
  }
  const host = hostname().replace(/\.local$/, '');
  urls.push({
    url: `http://${host}.local:${p}`,
    label: 'This Mac’s own name',
    note: 'Bonjour name of the machine itself.',
    works: null,
    qr: null,
  });
  return { urls, tailscale };
}
