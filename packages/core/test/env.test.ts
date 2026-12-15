import { describe, it, expect } from 'vitest';
import { getEnv, configuredPublicUrl } from '../src/env';

describe('env', () => {
  it('needs nothing but has sensible defaults', () => {
    const env = getEnv({});
    expect(env.PORT).toBe(3100);
    expect(configuredPublicUrl(env)).toBeNull();
  });

  it('prefers APP_URL, then Railway', () => {
    expect(configuredPublicUrl(getEnv({ APP_URL: 'https://crm.example.com/' }))).toBe(
      'https://crm.example.com',
    );
    expect(configuredPublicUrl(getEnv({ RAILWAY_PUBLIC_DOMAIN: 'x.up.railway.app' }))).toBe(
      'https://x.up.railway.app',
    );
  });
});
