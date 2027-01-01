// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, click, pageText, render } from '../search-console/test-utils';
import { SetupPagePicker } from './setup-page-picker';
import { setValue } from './test-fixtures';

const pagesOf = (count: number) =>
  Array.from({ length: count }, (_, i) => `https://example.com/p${i + 1}`);
const onChange = vi.fn();

function Harness(props: { pages: string[]; start: string[]; disabled?: boolean }) {
  const [selected, setSelected] = useState(props.start);
  return (
    <SetupPagePicker
      hostname="example.com"
      pages={props.pages}
      selected={selected}
      day="2026-12-12"
      disabled={props.disabled ?? false}
      onChange={(next) => {
        onChange(next);
        setSelected(next);
      }}
    />
  );
}
const show = (count: number, selected = 10, disabled = false) => {
  const pages = pagesOf(count);
  return render(<Harness pages={pages} start={pages.slice(0, selected)} disabled={disabled} />);
};
const boxes = () => [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const box = (label: string) =>
  boxes().find((b) => b.closest('label')?.textContent?.trim() === label)!;
const search = () => document.querySelector<HTMLInputElement>('input[type="search"]');

afterEach(() => {
  cleanup();
  onChange.mockReset();
});

describe('SetupPagePicker', () => {
  it('at 10 selected pages the other boxes are disabled, and a line says why', async () => {
    await show(12);
    const group = document.querySelector('fieldset')!;
    expect(group.querySelector('legend')?.textContent).toBe('Pages to get questions from');
    expect(boxes()).toHaveLength(12);
    expect(boxes().filter((b) => b.checked)).toHaveLength(10);
    expect(
      boxes()
        .filter((b) => b.disabled)
        .map((b) => b.checked),
    ).toEqual([false, false]);
    expect(pageText()).toContain('10 of 10 selected');
    const hint = document.getElementById(group.getAttribute('aria-describedby')!);
    expect(hint?.textContent).toContain('Remove a page to add another one.');
    expect(pageText()).toContain('From your site scan of 12 Dec.');
  });

  it('a removed page makes a place, and the choice keeps the order of the list', async () => {
    await show(12);
    await click(box('/p3'));
    expect(pageText()).toContain('9 of 10 selected');
    expect(pageText()).not.toContain('Remove a page');
    expect(boxes().some((b) => b.disabled)).toBe(false);
    await click(box('/p12'));
    await click(box('/p1'));
    await click(box('/p1'));
    const names = (onChange.mock.lastCall![0] as string[]).map((url) => new URL(url).pathname);
    expect(names).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10, 12].map((n) => `/p${n}`));
  });

  it('without a selected page a line asks for one', async () => {
    await show(2, 0);
    expect(pageText()).toContain('Select at least 1 page.');
  });

  it('a search does not change the choice', async () => {
    await show(12);
    await setValue(search(), 'p12');
    expect(boxes()).toHaveLength(1);
    expect(pageText()).toContain('10 of 10 selected');
    await setValue(search(), '');
    expect(boxes().filter((b) => b.checked)).toHaveLength(10);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('says that no page matches', async () => {
    await show(12);
    await setValue(search(), 'nothing');
    expect(pageText()).toContain('No page matches your search.');
  });

  it('has a search field only for more than 10 pages', async () => {
    await show(10);
    expect(search()).toBeNull();
    cleanup();
    await show(11);
    expect(search()?.getAttribute('aria-label')).toBe('Search pages');
  });

  it('draws 100 rows of a long list and names the number of the others', async () => {
    await show(150);
    expect(boxes()).toHaveLength(100);
    expect(pageText()).toContain('50 more pages are not shown. Search to find them.');
  });

  it('a page past the first 100 keeps its row when its box is cleared', async () => {
    await show(150, 9);
    expect(box('/p140')).toBeUndefined();
    await setValue(search(), 'p140');
    await click(box('/p140'));
    await setValue(search(), '');
    expect(box('/p140').checked).toBe(true);
    await click(box('/p140'));
    expect(box('/p140')?.checked).toBe(false);
    expect(pageText()).toContain('9 of 10 selected');
    await click(box('/p140'));
    expect(onChange.mock.lastCall![0]).toContain('https://example.com/p140');
    expect(boxes()).toHaveLength(101);
  });

  it('two addresses of one page have different labels', async () => {
    const pages = ['http://example.com/a', 'https://example.com/a', 'https://example.com/b'];
    await render(<Harness pages={pages} start={[]} />);
    await click(box('http://example.com/a'));
    expect(onChange).toHaveBeenCalledWith(['http://example.com/a']);
    expect(box('https://example.com/a').checked).toBe(false);
    expect(box('/b')).toBeDefined();
  });

  it('locks every box and the search', async () => {
    await show(12, 5, true);
    expect(boxes().every((b) => b.disabled)).toBe(true);
    expect(search()?.disabled).toBe(true);
  });

  it('has the full address in the title of the row', async () => {
    await show(1);
    expect(box('/p1').closest('label')?.title).toBe('https://example.com/p1');
  });
});
