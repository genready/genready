import { describe, expect, it } from 'vitest';
import { aiTrackingState, dbSizeAlertGb, llmSettings, spendLimits, workerMode } from './config';

describe('ai tracking config', () => {
  it('reads state, worker mode, limits and LLM settings from env', () => {
    expect(aiTrackingState({})).toBe('not_configured');
    expect(aiTrackingState({ CLORO_API_KEY: 'k' })).toBe('disabled');
    expect(aiTrackingState({ CLORO_API_KEY: 'k', AI_TRACKING_ENABLED: '1' })).toBe('enabled');
    expect(workerMode({})).toBe('inline');
    expect(workerMode({ AI_TRACKING_WORKER: 'off' })).toBe('off');
    expect(spendLimits({ CLORO_MONTHLY_CAP_USD: 'abc', CLORO_BILLING_DAY: '31' })).toMatchObject({
      capUsd: 100,
      billingDay: 28,
    });
    expect(llmSettings({})).toBeNull();
    expect(llmSettings({ OPENROUTER_API_KEY: 'k' })).toEqual({
      apiKey: 'k',
      model: 'deepseek/deepseek-v4.1-flash-1017',
    });
    expect(llmSettings({ OPENROUTER_API_KEY: 'k', AI_TRACKING_LLM_MODEL: 'x/y' })?.model).toBe(
      'x/y',
    );
  });

  it('is not configured for a blank key, and enabled only for exactly "1"', () => {
    expect(aiTrackingState({ CLORO_API_KEY: '   ', AI_TRACKING_ENABLED: '1' })).toBe(
      'not_configured',
    );
    expect(aiTrackingState({ CLORO_API_KEY: 'k', AI_TRACKING_ENABLED: 'true' })).toBe('disabled');
    expect(aiTrackingState({ CLORO_API_KEY: 'k', AI_TRACKING_ENABLED: '0' })).toBe('disabled');
  });

  it('treats an empty worker value, or anything but inline, as off', () => {
    expect(workerMode({ AI_TRACKING_WORKER: 'inline' })).toBe('inline');
    expect(workerMode({ AI_TRACKING_WORKER: '' })).toBe('off');
    expect(workerMode({ AI_TRACKING_WORKER: 'yes' })).toBe('off');
  });

  it('gives the default spend limits', () => {
    expect(spendLimits({})).toEqual({
      capUsd: 100,
      usdPer1k: 0.4,
      billingDay: 1,
      snapshotDailyCap: 25,
      snapshotMonthlyCapUsd: 10,
    });
  });

  it('reads valid spend values and falls back for invalid ones', () => {
    expect(
      spendLimits({
        CLORO_MONTHLY_CAP_USD: '250',
        CLORO_USD_PER_1K_CREDITS: '0.5',
        CLORO_BILLING_DAY: '15',
        AI_SNAPSHOT_DAILY_CAP: '40',
        AI_SNAPSHOT_MONTHLY_CAP_USD: '20.5',
      }),
    ).toEqual({
      capUsd: 250,
      usdPer1k: 0.5,
      billingDay: 15,
      snapshotDailyCap: 40,
      snapshotMonthlyCapUsd: 20.5,
    });
    const bad = spendLimits({
      CLORO_MONTHLY_CAP_USD: '0',
      CLORO_USD_PER_1K_CREDITS: '-1',
      AI_SNAPSHOT_DAILY_CAP: 'Infinity',
      AI_SNAPSHOT_MONTHLY_CAP_USD: '',
      CLORO_BILLING_DAY: 'NaN',
    });
    expect(bad).toEqual({
      capUsd: 100,
      usdPer1k: 0.4,
      billingDay: 1,
      snapshotDailyCap: 25,
      snapshotMonthlyCapUsd: 10,
    });
  });

  it('clamps the billing day to 1..28', () => {
    expect(spendLimits({ CLORO_BILLING_DAY: '28' }).billingDay).toBe(28);
    expect(spendLimits({ CLORO_BILLING_DAY: '29' }).billingDay).toBe(28);
    expect(spendLimits({ CLORO_BILLING_DAY: '0.5' }).billingDay).toBe(1);
    expect(spendLimits({ CLORO_BILLING_DAY: '0' }).billingDay).toBe(1);
    expect(spendLimits({ CLORO_BILLING_DAY: '-3' }).billingDay).toBe(1);
  });

  it('reads the database size alert', () => {
    expect(dbSizeAlertGb({})).toBe(10);
    expect(dbSizeAlertGb({ DB_SIZE_ALERT_GB: '25' })).toBe(25);
    expect(dbSizeAlertGb({ DB_SIZE_ALERT_GB: 'x' })).toBe(10);
    expect(dbSizeAlertGb({ DB_SIZE_ALERT_GB: '0' })).toBe(10);
  });

  it('trims the LLM env values and uses the default model for an empty one', () => {
    expect(llmSettings({ OPENROUTER_API_KEY: '  k  ' })).toEqual({
      apiKey: 'k',
      model: 'deepseek/deepseek-v4.1-flash-1017',
    });
    expect(llmSettings({ OPENROUTER_API_KEY: 'k', AI_TRACKING_LLM_MODEL: '' })?.model).toBe(
      'deepseek/deepseek-v4.1-flash-1017',
    );
    expect(llmSettings({ OPENROUTER_API_KEY: 'k', AI_TRACKING_LLM_MODEL: '   ' })?.model).toBe(
      'deepseek/deepseek-v4.1-flash-1017',
    );
    expect(llmSettings({ OPENROUTER_API_KEY: 'k', AI_TRACKING_LLM_MODEL: ' x/y ' })?.model).toBe(
      'x/y',
    );
    expect(llmSettings({ OPENROUTER_API_KEY: '   ' })).toBeNull();
  });
});
