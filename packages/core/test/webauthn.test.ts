import { describe, it, expect } from 'vitest';
import { defaultPasskeyName, deviceLabel, passkeyContext, splitHost } from '../src/webauthn';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

describe('passkeyContext', () => {
  it('uses the Tailscale https name behind tailscale serve', () => {
    const c = passkeyContext({
      host: 'localhost:3100',
      forwardedHost: 'mini.tail1234.ts.net',
      forwardedProto: 'https',
    });
    expect(c).toEqual({
      supported: true,
      rpId: 'mini.tail1234.ts.net',
      origins: ['https://mini.tail1234.ts.net'],
    });
  });

  it('works on localhost over http, keeping the port in the origin', () => {
    const c = passkeyContext({ host: 'localhost:3100' });
    expect(c).toMatchObject({
      supported: true,
      rpId: 'localhost',
      origins: ['http://localhost:3100', 'https://localhost:3100'],
    });
    expect(passkeyContext({ host: 'crm.localhost:3100' }).supported).toBe(true);
  });

  it('expects https when a proxy passes the Host but not the scheme', () => {
    expect(passkeyContext({ host: 'mini.tail1234.ts.net' })).toEqual({
      supported: true,
      rpId: 'mini.tail1234.ts.net',
      origins: ['https://mini.tail1234.ts.net'],
    });
    expect(passkeyContext({ host: 'mini.local:3100' })).toMatchObject({
      origins: ['https://mini.local:3100', 'https://mini.local'],
    });
  });

  it('declines plain http on a LAN name, and any IP address', () => {
    const lan = passkeyContext({ host: 'mac-mini.local:3100', forwardedProto: 'http' });
    expect(lan.supported).toBe(false);
    expect(!lan.supported && lan.reason).toMatch(/https/);
    const ip = passkeyContext({ host: '192.168.1.20:3100', forwardedProto: 'https' });
    expect(ip.supported).toBe(false);
    expect(!ip.supported && ip.reason).toMatch(/IP address/);
    expect(passkeyContext({ host: '[fd7a:115c::1]:3100' }).supported).toBe(false);
    expect(passkeyContext({ host: '100.101.102.103' }).supported).toBe(false);
  });

  it('takes the scheme from APP_URL when no proxy says', () => {
    expect(
      passkeyContext({ host: 'crm.example.com', appUrl: 'https://crm.example.com' }),
    ).toMatchObject({
      supported: true,
      origins: ['https://crm.example.com'],
    });
  });

  it('reads the first value of a forwarded list, any case', () => {
    expect(
      passkeyContext({
        forwardedHost: 'Mini.Tail1234.ts.net, other',
        forwardedProto: 'https, http',
      }),
    ).toMatchObject({ rpId: 'mini.tail1234.ts.net', supported: true });
  });
});

describe('names', () => {
  it('splits hosts', () => {
    expect(splitHost('a.b:3100')).toEqual({ hostname: 'a.b', port: '3100' });
    expect(splitHost('[::1]:80')).toEqual({ hostname: '::1', port: '80' });
  });

  it('labels devices and passkeys', () => {
    expect(deviceLabel(IPHONE)).toBe('iPhone · Safari');
    expect(deviceLabel(MAC_CHROME)).toBe('Mac · Chrome');
    expect(deviceLabel(null)).toBe('Unknown device');
    expect(defaultPasskeyName('fbfc3007-154e-4ecc-8c0b-6e020557d7bd', IPHONE)).toBe(
      'iCloud Keychain (iPhone)',
    );
    expect(defaultPasskeyName('00000000-0000-0000-0000-000000000000', MAC_CHROME)).toBe(
      'Mac · Chrome',
    );
  });
});
