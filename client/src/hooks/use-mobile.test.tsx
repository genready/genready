// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { useIsMobile } from './use-mobile';

function Probe() {
  return <span>{useIsMobile() ? 'mobile' : 'desktop'}</span>;
}

const originalWidth = window.innerWidth;

afterEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
});

describe('useIsMobile', () => {
  // renderToString never runs effects, so it shows exactly what the first
  // render commits. Answering "desktop" there and correcting in an effect made
  // a phone paint the desktop report layout, then snap to mobile: a 0.35
  // layout shift once the report's data arrived before its first render.
  it('knows the width on the very first render', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    expect(renderToString(<Probe />)).toContain('mobile');

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    expect(renderToString(<Probe />)).toContain('desktop');
  });
});
