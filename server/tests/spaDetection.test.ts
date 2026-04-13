import { describe, it, expect } from 'vitest';
import { detectSpaShell } from '../services/spaDetection';

describe('detectSpaShell', () => {
  it('flags an empty React root shell', () => {
    const html = '<html><body><div id="root"></div></body></html>';
    const result = detectSpaShell(html);
    expect(result.likelySpa).toBe(true);
    expect(result.reason).toBe('empty-root-shell');
  });

  it('flags an empty Vue app shell', () => {
    const html = '<html><body><div id="app"></div></body></html>';
    expect(detectSpaShell(html).likelySpa).toBe(true);
  });

  it('flags a Next.js __NEXT_DATA__ page with no anchors', () => {
    const html = `<html><body><script>window.__NEXT_DATA__ = {}</script></body></html>`;
    const result = detectSpaShell(html);
    expect(result.likelySpa).toBe(true);
    expect(result.reason).toBe('framework-fingerprint');
  });

  it('does not flag server-rendered HTML with many anchors', () => {
    const html = `<html><body>
      <a href="/a">a</a><a href="/b">b</a><a href="/c">c</a>
      <a href="/d">d</a><a href="/e">e</a>
    </body></html>`;
    expect(detectSpaShell(html).likelySpa).toBe(false);
  });

  it('ignores a root shell when the page has many anchors anyway', () => {
    const html = `<html><body>
      <div id="root"></div>
      <a href="/a">a</a><a href="/b">b</a><a href="/c">c</a>
      <a href="/d">d</a>
    </body></html>`;
    expect(detectSpaShell(html).likelySpa).toBe(false);
  });

  it('counts anchors case-insensitively', () => {
    const html = '<html><body><A HREF="/x">x</A><A HREF="/y">y</A><A HREF="/z">z</A></body></html>';
    expect(detectSpaShell(html).anchorCount).toBe(3);
  });
});
