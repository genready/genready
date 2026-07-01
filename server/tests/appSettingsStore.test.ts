import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { AppSettingsStore } from '../services/appSettingsStore';

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-settings-'));
  file = path.join(dir, 'nested', 'app-settings.json');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('AppSettingsStore', () => {
  it('upserts and reads back a setting', () => {
    const store = new AppSettingsStore(file);
    const saved = store.upsert({ id: 'upgrade_nudge_enabled', value: 'false' });
    expect(saved.value).toBe('false');
    expect(store.get('upgrade_nudge_enabled')?.value).toBe('false');
  });

  it('persists across instances (survives restart)', () => {
    new AppSettingsStore(file).upsert({ id: 'upgrade_nudge_enabled', value: 'false' });
    const reloaded = new AppSettingsStore(file);
    expect(reloaded.get('upgrade_nudge_enabled')?.value).toBe('false');
  });

  it('returns undefined for a missing file without throwing', () => {
    const store = new AppSettingsStore(path.join(dir, 'does-not-exist.json'));
    expect(store.get('anything')).toBeUndefined();
    expect(store.getAll()).toEqual([]);
  });

  it('falls back to empty on malformed file without throwing', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ not json', 'utf8');
    const store = new AppSettingsStore(file);
    expect(store.getAll()).toEqual([]);
  });

  it('preserves existing description when omitted on update', () => {
    const store = new AppSettingsStore(file);
    store.upsert({ id: 'x', value: '1', description: 'first' });
    const updated = store.upsert({ id: 'x', value: '2' });
    expect(updated.description).toBe('first');
    expect(updated.value).toBe('2');
  });
});
