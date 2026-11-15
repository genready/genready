import { describe, it, expect } from 'vitest';
import { rawWordCount, renderShowedThePage } from './renderCompleteness';

describe('did the render show the page?', () => {
  it('yes, when the browser keeps the text the server sent', () => {
    expect(renderShowedThePage(849, 849)).toBe(true);
  });

  it('yes, when the browser adds text: that is the JavaScript gap itself', () => {
    expect(renderShowedThePage(12, 66)).toBe(true);
  });

  it('yes, when the browser shows a little less than the raw HTML', () => {
    expect(renderShowedThePage(1776, 1700)).toBe(true);
    expect(renderShowedThePage(1000, 700)).toBe(true);
  });

  it('no, when the page crashed to an error screen (returnmytime.com, vibecodeapp.com on 2026-11-15)', () => {
    expect(renderShowedThePage(849, 13)).toBe(false);
    expect(renderShowedThePage(943, 16)).toBe(false);
  });

  it('draws the line at half of the raw HTML', () => {
    expect(renderShowedThePage(1000, 500)).toBe(true);
    expect(renderShowedThePage(1000, 499)).toBe(false);
  });

  it('has nothing to compare when the raw HTML has no text', () => {
    expect(renderShowedThePage(0, 0)).toBe(true);
  });
});

describe('rawWordCount', () => {
  it('counts the words of the markup, without script and style', () => {
    const html =
      '<html><head><style>p { color: red }</style><script>var hidden = "not counted";</script></head>' +
      '<body><h1>Application error</h1><p>client side exception</p></body></html>';
    expect(rawWordCount(html)).toBe(5);
  });
});
