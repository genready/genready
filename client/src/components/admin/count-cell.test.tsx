import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { CountCell } from './count-cell';

const text = (k: number, n: number) =>
  renderToString(<CountCell k={k} n={n} />).replace(/<[^>]*>/g, '');

describe('CountCell', () => {
  it('shows a percentage only from 20 accounts on', () => {
    expect(text(3, 8)).toBe('3 of 8');
    expect(text(5, 20)).toBe('5 of 20 (25%)');
    expect(text(0, 0)).toBe('0 of 0');
  });

  it('is a button only when it opens a list', () => {
    expect(renderToString(<CountCell k={1} n={5} />)).not.toContain('<button');
    expect(renderToString(<CountCell k={1} n={5} onOpen={() => {}} />)).toContain('<button');
    const named = renderToString(<CountCell k={1} n={5} label="Show the week" onOpen={() => {}} />);
    expect(named).toContain('aria-label="1 of 5. Show the week"');
    // An empty list is not worth a click.
    expect(renderToString(<CountCell k={0} n={5} onOpen={() => {}} />)).not.toContain('<button');
  });
});
