import { describe, it, expect } from 'vitest';
import { decideScanGuardrail } from '../services/scanGuardrails';

describe('decideScanGuardrail', () => {
  it('anonymous under cap → allowed', () => {
    expect(
      decideScanGuardrail({
        isAuthenticated: false,
        anonScansToday: 4,
        userScansToday: 0,
        dailyCap: null,
      }),
    ).toEqual({ allowed: true });
  });
  it('anonymous at cap → blocked', () => {
    expect(
      decideScanGuardrail({
        isAuthenticated: false,
        anonScansToday: 5,
        userScansToday: 0,
        dailyCap: null,
      }),
    ).toEqual({ allowed: false, reason: 'anon_daily_cap' });
  });
  it('signed-in free under 30 → allowed', () => {
    expect(
      decideScanGuardrail({
        isAuthenticated: true,
        anonScansToday: 0,
        userScansToday: 29,
        dailyCap: 30,
      }),
    ).toEqual({ allowed: true });
  });
  it('signed-in free at 30 → blocked', () => {
    expect(
      decideScanGuardrail({
        isAuthenticated: true,
        anonScansToday: 0,
        userScansToday: 30,
        dailyCap: 30,
      }),
    ).toEqual({ allowed: false, reason: 'user_daily_cap' });
  });
  it('paid (null cap) → always allowed', () => {
    expect(
      decideScanGuardrail({
        isAuthenticated: true,
        anonScansToday: 0,
        userScansToday: 9999,
        dailyCap: null,
      }),
    ).toEqual({ allowed: true });
  });
});
