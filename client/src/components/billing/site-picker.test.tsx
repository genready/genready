// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, pageText, render } from '../search-console/test-utils';
import { makeSites } from './test-fixtures';
import { SitePicker, oldestSiteIds } from './site-picker';

const sites = makeSites(5);

function Harness({ limit, onChange }: { limit: number; onChange: (ids: string[]) => void }) {
  const [value, setValue] = useState(oldestSiteIds(sites, limit));
  return (
    <SitePicker
      sites={sites}
      limit={limit}
      value={value}
      onChange={(ids) => {
        setValue(ids);
        onChange(ids);
      }}
    />
  );
}

const boxes = () => [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];

afterEach(cleanup);

describe('oldestSiteIds', () => {
  it('returns the limit oldest sites by creation date, whatever the list order', () => {
    const shuffled = [sites[3], sites[0], sites[4], sites[2], sites[1]];
    expect(oldestSiteIds(shuffled, 3)).toEqual(['d1', 'd2', 'd3']);
  });
});

describe('SitePicker', () => {
  it('is a fieldset with a legend and one native checkbox for each site', async () => {
    await render(<Harness limit={3} onChange={vi.fn()} />);
    const fieldset = document.querySelector('fieldset');
    expect(fieldset?.querySelector('legend')?.textContent).toBe('Keep 3 of your 5 sites');
    expect(boxes()).toHaveLength(5);
    expect(boxes().map((b) => b.checked)).toEqual([true, true, true, false, false]);
  });

  it('names each box by its hostname and marks a paused site', async () => {
    await render(<Harness limit={3} onChange={vi.fn()} />);
    expect(pageText()).toContain('site2.example.com');
    expect(pageText()).toContain('Paused');
    expect(document.querySelector('label')?.textContent).toContain('site1.example.com');
  });

  it('reports the new list when a box changes, and counts the picks', async () => {
    const onChange = vi.fn();
    await render(<Harness limit={3} onChange={onChange} />);
    await act(async () => boxes()[3].click());
    expect(onChange).toHaveBeenLastCalledWith(['d1', 'd2', 'd3', 'd4']);
    expect(pageText()).toContain('4 of 3 selected');
    await act(async () => boxes()[0].click());
    expect(onChange).toHaveBeenLastCalledWith(['d2', 'd3', 'd4']);
    expect(pageText()).toContain('3 of 3 selected');
  });
});
