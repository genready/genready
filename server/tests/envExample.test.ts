import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTING_NAMES } from '../selfHost/settingNames';

const ROOT = path.resolve(import.meta.dirname, '../..');
const lines = (file: string) => readFileSync(path.join(ROOT, file), 'utf8').split('\n');

const SETTING = /^(?:# )?([A-Z][A-Z0-9_]*)=/;
const settings = (file: string) => lines(file).flatMap((line) => SETTING.exec(line)?.[1] ?? []);

const own = settings('.env.example');
const cloud = settings('.env.cloud.example');

describe('.env.example', () => {
  it('changes nothing for Docker Compose when a person copies it as .env', () => {
    const active = lines('.env.example').filter((line) => line && !line.startsWith('#'));
    // docker-compose.yml sets the same value.
    expect(active).toEqual(['SELF_HOSTED=1']);
  });

  it('has the same names as the list of the setup check', () => {
    expect([...SETTING_NAMES].sort()).toEqual([...own].sort());
  });

  it('starts with the key that helps most', () => {
    expect(own[0]).toBe('GEMINI_API_KEY');
  });

  it('explains each setting in the line above it', () => {
    const all = lines('.env.example');
    for (const [i, line] of all.entries()) {
      if (!SETTING.test(line)) continue;
      expect(all[i - 1], line).toMatch(/^# (?!──)\S.*[^=]$/);
      expect(all[i - 1], line).not.toMatch(SETTING);
    }
  });
});

describe('both example files', () => {
  it('have each name one time', () => {
    const names = [...own, ...cloud.filter((name) => name !== 'SELF_HOSTED')];
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  });

  it('name only settings that the code or Docker Compose reads', () => {
    const files = execFileSync('git', ['ls-files', 'server', 'shared', 'client/src'], {
      cwd: ROOT,
      encoding: 'utf8',
    })
      .split('\n')
      .filter(
        (file) =>
          /\.tsx?$/.test(file) && !/\.test\.tsx?$|^server\/tests\/|\/settingNames\.ts$/.test(file),
      );
    const code = [...files, 'docker-compose.yml']
      .map((file) => readFileSync(path.join(ROOT, file), 'utf8'))
      .join('\n');
    const words = new Set(code.match(/\b[A-Z][A-Z0-9_]+\b/g));
    expect([...own, ...cloud].filter((name) => !words.has(name))).toEqual([]);
  });

  it('have no em dash', () => {
    for (const file of ['.env.example', '.env.cloud.example']) {
      expect(lines(file).join('\n')).not.toContain('\u2014');
    }
  });
});
