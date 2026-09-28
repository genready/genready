import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { preloadTags, readManifest, type ViteManifest } from './assetManifest';

// Shaped like Vite 6's .vite/manifest.json: keys are source paths relative to
// the Vite root (client/), `imports` are other manifest keys.
const manifest: ViteManifest = {
  'index.html': {
    file: 'assets/index-main.js',
    isEntry: true,
    imports: ['_vendor.js'],
    dynamicImports: ['src/pages/pricing.tsx', 'src/pages/report.tsx'],
    css: ['assets/index-main.css'],
  },
  '_vendor.js': { file: 'assets/vendor.js' },
  '_header.js': { file: 'assets/header.js', imports: ['index.html', '_vendor.js'] },
  'src/pages/pricing.tsx': {
    file: 'assets/pricing.js',
    imports: ['index.html', '_header.js'],
    isDynamicEntry: true,
  },
  'src/pages/report.tsx': {
    file: 'assets/report.js',
    imports: ['index.html', '_header.js', '_charts.js'],
    dynamicImports: ['src/print/heavy.tsx'],
    css: ['assets/report.css'],
    isDynamicEntry: true,
  },
  '_charts.js': { file: 'assets/charts.js', imports: ['_vendor.js'] },
  'src/print/heavy.tsx': { file: 'assets/heavy.js', isDynamicEntry: true },
};

describe('preloadTags', () => {
  it("preloads a page chunk and the shared chunks it imports, but not the entry's", () => {
    const html = preloadTags(manifest, 'src/pages/pricing.tsx');
    expect(html).toContain('<link rel="modulepreload" crossorigin href="/assets/pricing.js">');
    expect(html).toContain('href="/assets/header.js"');
    // Already loaded by the entry's own <script> and its static imports.
    expect(html).not.toContain('index-main.js');
    expect(html).not.toContain('vendor.js');
  });

  it('follows imports transitively, adds page CSS, and skips dynamic imports', () => {
    const html = preloadTags(manifest, 'src/pages/report.tsx');
    expect(html).toContain('href="/assets/charts.js"');
    expect(html).toContain('<link rel="stylesheet" crossorigin href="/assets/report.css">');
    expect(html).not.toContain('heavy.js');
    expect(html).not.toContain('index-main.css');
  });

  it('lists each file once', () => {
    const html = preloadTags(manifest, 'src/pages/report.tsx');
    expect(html.match(/header\.js/g)).toHaveLength(1);
  });

  it('returns nothing without a manifest or for an unknown module', () => {
    expect(preloadTags(null, 'src/pages/pricing.tsx')).toBe('');
    expect(preloadTags(manifest, 'src/pages/nope.tsx')).toBe('');
  });
});

describe('readManifest', () => {
  it('reads .vite/manifest.json from the built client directory', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'genready-manifest-'));
    fs.mkdirSync(path.join(dir, '.vite'));
    fs.writeFileSync(path.join(dir, '.vite', 'manifest.json'), JSON.stringify(manifest));
    expect(readManifest(dir)?.['src/pages/pricing.tsx']?.file).toBe('assets/pricing.js');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('returns null when there is no manifest (dev server, or an old build)', () => {
    expect(readManifest(path.join(os.tmpdir(), 'genready-no-such-dir'))).toBeNull();
  });
});
