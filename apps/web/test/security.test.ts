import { describe, expect, it } from 'vitest';
import { clientKey, FailureLimiter, waitMessage } from '@/server/rate-limit';
import { sameOrigin } from '@/server/same-origin';

describe('FailureLimiter', () => {
  const setup = () => {
    let t = 0;
    const lim = new FailureLimiter(
      { max: 3, windowMs: 1000 },
      { max: 5, windowMs: 10_000 },
      () => t,
    );
    return { lim, tick: (ms: number) => (t += ms) };
  };

  it('refuses a client after too many failures, until the window passes', () => {
    const { lim, tick } = setup();
    for (let i = 0; i < 3; i++) {
      expect(lim.retryAfter('a')).toBe(0);
      lim.fail('a');
      tick(100);
    }
    expect(lim.retryAfter('a')).toBe(700);
    expect(lim.retryAfter('b')).toBe(0);
    tick(700);
    expect(lim.retryAfter('a')).toBe(0);
  });

  it('a success clears that client', () => {
    const { lim } = setup();
    lim.fail('a');
    lim.fail('a');
    lim.succeed('a');
    lim.fail('a');
    expect(lim.retryAfter('a')).toBe(0);
  });

  it('caps everyone together, so new addresses each try still stop', () => {
    const { lim } = setup();
    for (let i = 0; i < 5; i++) lim.fail(`ip${i}`);
    expect(lim.retryAfter('fresh')).toBeGreaterThan(0);
  });

  it('words the wait in minutes', () => {
    expect(waitMessage(10)).toBe('Too many tries. Try again in 1 minute.');
    expect(waitMessage(150_000)).toBe('Too many tries. Try again in 3 minutes.');
  });

  it('reads the first forwarded address', () => {
    expect(clientKey(new Headers({ 'x-forwarded-for': '100.1.2.3, 10.0.0.1' }))).toBe('100.1.2.3');
    expect(clientKey(new Headers())).toBe('direct');
  });
});

describe('sameOrigin', () => {
  const h = (init: Record<string, string>) => new Headers(init);
  it('allows the app’s own pages and non-browser clients', () => {
    expect(sameOrigin(h({ host: 'crm.local:3100', origin: 'http://crm.local:3100' }))).toBe(true);
    expect(sameOrigin(h({ host: 'crm.local:3100' }))).toBe(true);
    expect(
      sameOrigin(
        h({
          host: '127.0.0.1:3100',
          'x-forwarded-host': 'mini.tail1.ts.net',
          origin: 'https://mini.tail1.ts.net',
        }),
      ),
    ).toBe(true);
  });
  it('refuses other sites and other ports on the same machine', () => {
    expect(sameOrigin(h({ host: 'crm.local:3100', origin: 'https://evil.example' }))).toBe(false);
    expect(sameOrigin(h({ host: 'crm.local:3100', origin: 'http://crm.local:8080' }))).toBe(false);
    expect(sameOrigin(h({ host: 'crm.local:3100', 'sec-fetch-site': 'same-site' }))).toBe(false);
    expect(sameOrigin(h({ host: 'crm.local:3100', origin: 'null' }))).toBe(false);
  });
});
