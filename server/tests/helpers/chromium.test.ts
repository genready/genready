import { describe, it, expect } from 'vitest';
import { chromiumAvailable } from './chromium';

describe('chromiumAvailable', () => {
  it('is true when the browser is installed, in CI or not', () => {
    expect(chromiumAvailable({ CI: 'true' }, true)).toBe(true);
    expect(chromiumAvailable({}, true)).toBe(true);
  });

  it('lets a local run without the browser skip the browser tests', () => {
    expect(chromiumAvailable({}, false)).toBe(false);
  });

  it('fails a CI run without the browser instead of skipping the SSRF guard tests', () => {
    expect(() => chromiumAvailable({ CI: 'true' }, false)).toThrow(/Chromium is not installed/);
  });
});
