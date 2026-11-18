import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { prerenderExitCode, staleAssets, manifestFiles } = require('./build-outcome.cjs');

const DAY = 24 * 60 * 60 * 1000;

describe('prerenderExitCode', () => {
  // Prerendered pages are only a fallback below SSR. A few slow pages on a
  // busy host must not stop a deploy after the build already replaced dist/.
  it('passes when a few pages fail', () => {
    expect(prerenderExitCode({ succeeded: 77, failed: 8 })).toBe(0);
    expect(prerenderExitCode({ succeeded: 85, failed: 0 })).toBe(0);
  });

  // Most pages failing means the new server does not serve pages: stop
  // before PM2 restarts into it.
  it('fails when more than half of the pages fail', () => {
    expect(prerenderExitCode({ succeeded: 40, failed: 45 })).toBe(1);
    expect(prerenderExitCode({ succeeded: 0, failed: 85 })).toBe(1);
  });

  it('fails when there were no pages to render', () => {
    expect(prerenderExitCode({ succeeded: 0, failed: 0 })).toBe(1);
  });
});

describe('manifestFiles', () => {
  it('collects entry files, css and assets', () => {
    const files = manifestFiles({
      'src/entry-client.tsx': { file: 'assets/index-A.js', css: ['assets/index-B.css'] },
      'src/pages/home.tsx': { file: 'assets/home-C.js', assets: ['assets/logo-D.png'] },
    });
    expect([...files].sort()).toEqual(['home-C.js', 'index-A.js', 'index-B.css', 'logo-D.png']);
  });
});

describe('staleAssets', () => {
  const now = Date.UTC(2026, 10, 18);
  const keep = new Set(['index-NEW.js']);

  it('keeps files of the old build for 7 days, for the running server and open tabs', () => {
    const files = [{ name: 'index-OLD.js', mtimeMs: now - 2 * DAY }];
    expect(staleAssets(files, keep, now)).toEqual([]);
  });

  it('deletes files older than 7 days that the new build does not use', () => {
    const files = [
      { name: 'index-OLD.js', mtimeMs: now - 8 * DAY },
      { name: 'index-OLD.js.gz', mtimeMs: now - 8 * DAY },
      { name: 'index-OLD.js.map', mtimeMs: now - 8 * DAY },
    ];
    expect(staleAssets(files, keep, now)).toEqual([
      'index-OLD.js',
      'index-OLD.js.gz',
      'index-OLD.js.map',
    ]);
  });

  it('never deletes a file the new build uses, or its compressed copy', () => {
    const files = [
      { name: 'index-NEW.js', mtimeMs: now - 30 * DAY },
      { name: 'index-NEW.js.br', mtimeMs: now - 30 * DAY },
    ];
    expect(staleAssets(files, keep, now)).toEqual([]);
  });
});

describe('build keeps the files the live server uses', () => {
  const { readFileSync } = require('node:fs');
  const root = new URL('..', import.meta.url);

  // An emptied dist/public broke every page when the #176 deploy failed
  // between the build and the PM2 restart (2026-11-18).
  it('does not empty dist/public before a build', () => {
    expect(readFileSync(new URL('vite.config.ts', root), 'utf8')).toContain('emptyOutDir: false');
  });

  it('prunes old assets right after the client build', () => {
    const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
    expect(pkg.scripts.build).toMatch(/^vite build && node scripts\/prune-assets\.cjs && /);
  });
});
