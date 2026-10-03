// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useAfterFirstPaint } from './use-after-first-paint';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ active }: { active: boolean }) {
  return <span>{useAfterFirstPaint(active) ? 'rest' : 'top'}</span>;
}

describe('useAfterFirstPaint', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      setTimeout(() => cb(performance.now()), 16),
    );
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
    container = document.createElement('div');
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('renders the top first and the rest after the next frame', () => {
    act(() => root.render(<Probe active />));
    expect(container.textContent).toBe('top');
    act(() => vi.advanceTimersByTime(16));
    act(() => vi.runOnlyPendingTimers());
    expect(container.textContent).toBe('rest');
  });

  it('waits while inactive (report still loading)', () => {
    act(() => root.render(<Probe active={false} />));
    act(() => vi.advanceTimersByTime(1000));
    expect(container.textContent).toBe('top');
    act(() => root.render(<Probe active />));
    act(() => vi.advanceTimersByTime(16));
    act(() => vi.runOnlyPendingTimers());
    expect(container.textContent).toBe('rest');
  });
});
