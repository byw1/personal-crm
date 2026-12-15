/**
 * Where passkeys can work, worked out from the address the browser used.
 *
 * A passkey is bound to a host name, its "RP ID". The CRM is reached under
 * several names (localhost on the Mac mini, a LAN name, the Tailscale name),
 * so the RP ID is always the host name of the current request: a passkey
 * made on `mini.tail1234.ts.net` works there, and one made on `localhost`
 * works there. Browsers only allow WebAuthn in a secure context, which means:
 *
 * - https on a real host name (Tailscale's `tailscale serve`, a domain), or
 * - plain http on `localhost` / `*.localhost`.
 *
 * Plain http on a LAN name or IP (`http://mini.local:3100`) is not a secure
 * context, and IP addresses are never valid RP IDs, so passkeys are offered
 * only where they will work and the password stays as the fallback.
 */

export type PasskeyContext =
  | {
      supported: true;
      rpId: string;
      /**
       * Origins the browser may report. One when the scheme is known; when no
       * proxy said (some don't send X-Forwarded-Proto), the https forms, and
       * the page checks `isSecureContext` before offering passkeys. Accepting
       * these is safe: the hostname is always the RP ID the passkey is bound to.
       */
      origins: string[];
    }
  | { supported: false; rpId: string; reason: string };

export type RequestAddress = {
  /** The `Host` header. */
  host?: string | null;
  /** `X-Forwarded-Host`, set by a proxy such as `tailscale serve`. */
  forwardedHost?: string | null;
  /** `X-Forwarded-Proto`. */
  forwardedProto?: string | null;
  /** `APP_URL`, when configured: decides the scheme when no proxy says. */
  appUrl?: string | null;
};

const first = (v?: string | null) => v?.split(',')[0]?.trim().toLowerCase() || undefined;

/** Split `host[:port]`, handling bracketed IPv6. */
export function splitHost(hostHeader: string): { hostname: string; port?: string } {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    const hostname = h.slice(1, end);
    const port = h.slice(end + 1).replace(/^:/, '') || undefined;
    return { hostname, port };
  }
  const colon = h.lastIndexOf(':');
  if (colon > -1 && h.indexOf(':') === colon) {
    return { hostname: h.slice(0, colon), port: h.slice(colon + 1) || undefined };
  }
  return { hostname: h };
}

export const isIpAddress = (hostname: string) =>
  /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':');

export const isLocalhost = (hostname: string) =>
  hostname === 'localhost' || hostname.endsWith('.localhost');

const NEEDS_HTTPS =
  'Passkeys need https. Open the CRM at its Tailscale https address (…ts.net) to use Touch ID or Face ID.';

export function passkeyContext(addr: RequestAddress): PasskeyContext {
  const hostHeader = first(addr.forwardedHost) ?? first(addr.host) ?? 'localhost';
  const { hostname } = splitHost(hostHeader);
  const rpId = hostname;
  const proto =
    first(addr.forwardedProto) ??
    (addr.appUrl?.toLowerCase().startsWith('https://') ? 'https' : undefined);

  if (isIpAddress(hostname)) {
    return {
      supported: false,
      rpId,
      reason:
        'Passkeys need a name, not an IP address. Open the CRM at its Tailscale address (…ts.net) to use Touch ID or Face ID.',
    };
  }
  if (isLocalhost(hostname)) {
    const origins = proto
      ? [`${proto}://${hostHeader}`]
      : [`http://${hostHeader}`, `https://${hostHeader}`];
    return { supported: true, rpId, origins };
  }
  if (proto === 'https') return { supported: true, rpId, origins: [`https://${hostHeader}`] };
  if (proto) return { supported: false, rpId, reason: NEEDS_HTTPS };
  // Scheme unknown: could be https through a proxy that doesn't say, or plain
  // http on a LAN name. Expect https; the page hides passkeys if it isn't.
  return {
    supported: true,
    rpId,
    origins: [...new Set([`https://${hostHeader}`, `https://${hostname}`])],
  };
}

/** Shown in the browser when the page turns out not to be https after all. */
export const PASSKEYS_NEED_HTTPS = NEEDS_HTTPS;

/** A short name for a browser, from its user agent: "iPhone · Safari". */
export function deviceLabel(userAgent: string | null | undefined): string {
  const ua = userAgent ?? '';
  const device = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Macintosh|Mac OS X/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\/|FxiOS\//.test(ua)
      ? 'Firefox'
      : /Chrome\/|CriOS\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : null;
  return browser ? `${device} · ${browser}` : device;
}

/**
 * Well-known passkey providers by AAGUID, for naming a passkey. Unknown ones
 * fall back to the device name.
 */
const PROVIDERS: Record<string, string> = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'iCloud Keychain',
  'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'iCloud Keychain',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
  'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome on Mac',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
};

export const passkeyProvider = (aaguid: string | null | undefined): string | null =>
  (aaguid && PROVIDERS[aaguid.toLowerCase()]) || null;

/** The default name for a new passkey: "iCloud Keychain (iPhone)" or "iPhone · Safari". */
export function defaultPasskeyName(aaguid: string | null | undefined, userAgent?: string | null) {
  const provider = passkeyProvider(aaguid);
  const device = deviceLabel(userAgent).split(' · ')[0]!;
  if (provider) return device === 'Unknown device' ? provider : `${provider} (${device})`;
  return deviceLabel(userAgent);
}
