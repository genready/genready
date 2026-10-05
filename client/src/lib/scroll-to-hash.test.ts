// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { scrollToHash } from './scroll-to-hash';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('scrollToHash', () => {
  it('scrolls to the element whose id is the hash, below the sticky header', () => {
    document.body.innerHTML = '<div id="reason-empty-body"></div>';
    const el = document.getElementById('reason-empty-body')!;
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 500 } as DOMRect);
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    expect(scrollToHash('#reason-empty-body')).toBe(true);
    expect(scroll).toHaveBeenCalledWith({ top: 420 });
  });

  it('decodes the hash', () => {
    document.body.innerHTML = '<h2 id="platform-guides"></h2>';
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    expect(scrollToHash('#platform%2Dguides')).toBe(true);
  });

  it.each(['', '#', '#missing', '#%E0%A4%A'])('does nothing for %s', (hash) => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    expect(scrollToHash(hash)).toBe(false);
    expect(scroll).not.toHaveBeenCalled();
  });
});
