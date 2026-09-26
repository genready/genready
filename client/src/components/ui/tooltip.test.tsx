// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip';

// Regression: the sidebar and its report rows are overflow-hidden. Rendered
// inline, the tooltip was clipped by them and the full URL never showed.
// Radix measures with ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('TooltipContent', () => {
  it('renders outside an overflow-hidden ancestor so it cannot be clipped', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() =>
      root!.render(
        <TooltipProvider>
          <div data-testid="clipper" style={{ overflow: 'hidden' }}>
            <Tooltip open>
              <TooltipTrigger>row</TooltipTrigger>
              <TooltipContent>https://example.com/blog/how-to-guides</TooltipContent>
            </Tooltip>
          </div>
        </TooltipProvider>,
      ),
    );

    const content = document.querySelector('[data-radix-popper-content-wrapper]');
    expect(content).not.toBeNull();
    expect(content!.textContent).toContain('https://example.com/blog/how-to-guides');
    expect(container.querySelector('[data-testid="clipper"]')!.contains(content)).toBe(false);
  });
});
