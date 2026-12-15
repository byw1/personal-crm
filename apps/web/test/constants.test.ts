import { describe, it, expect } from 'vitest';
import { MIN_PASSWORD_LENGTH } from '@crm/core';
import { MIN_PASSWORD_LENGTH_UI } from '../src/components/constants';

describe('password length shown on the setup form', () => {
  it('matches the server rule', () => {
    expect(MIN_PASSWORD_LENGTH_UI).toBe(MIN_PASSWORD_LENGTH);
  });
});
