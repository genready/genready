// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  readSidebarWidth,
  saveSidebarWidth,
  SIDEBAR_WIDTH,
  sidebarWidth,
  widestSidebar,
} from './sidebar-width';

const KEY = 'genready_sidebar_width';

describe('widestSidebar', () => {
  it.each([
    [1920, 480],
    [1200, 480],
    [1024, 304],
    [768, 248],
  ])('leaves room for the page in a window of %i px: %i', (viewport, widest) => {
    expect(widestSidebar(viewport)).toBe(widest);
  });
});

describe('sidebarWidth', () => {
  it('stays between the two limits, in whole pixels', () => {
    expect(sidebarWidth(300.6, 1440)).toBe(301);
    expect(sidebarWidth(10, 1440)).toBe(220);
    expect(sidebarWidth(900, 1440)).toBe(480);
    expect(sidebarWidth(400, 1024)).toBe(304);
  });
});

describe('the saved width', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('comes back', () => {
    expect(readSidebarWidth()).toBe(SIDEBAR_WIDTH);
    saveSidebarWidth(350);
    expect(readSidebarWidth()).toBe(350);
  });

  it.each(['', 'wide', '-5', '0', '1e999'])('ignores the broken text "%s"', (text) => {
    localStorage.setItem(KEY, text);
    expect(readSidebarWidth()).toBe(SIDEBAR_WIDTH);
  });

  it('does not stop the app when the browser refuses the storage', () => {
    const blocked = () => {
      throw new Error('SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    expect(() => saveSidebarWidth(350)).not.toThrow();
    expect(readSidebarWidth()).toBe(SIDEBAR_WIDTH);
  });
});
