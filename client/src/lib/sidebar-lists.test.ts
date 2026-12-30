// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { isListOpen, readChoices, saveChoices, withOpenItem } from './sidebar-lists';

const items = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `${i + 1}` }));
const ids = (list: { id: string }[]) => list.map(({ id }) => id);

describe('withOpenItem', () => {
  it('has at most 10 items, and always the open one', () => {
    expect(withOpenItem(items(3))).toHaveLength(3);
    expect(ids(withOpenItem(items(12)))).toEqual(ids(items(10)));
    expect(ids(withOpenItem(items(12), { id: '4' }))).toEqual(ids(items(10)));
    expect(ids(withOpenItem(items(12), { id: '12' }))).toEqual([...ids(items(9)), '12']);
    expect(ids(withOpenItem(items(2), { id: '40' }))).toEqual(['1', '2', '40']);
  });
});

describe('isListOpen', () => {
  it.each([
    ['/dashboard/domains', true, false],
    ['/Dashboard/Domains/7/issues/', true, false],
    ['/dashboard/scans/', false, true],
    ['/dashboard/report/a', false, true],
    ['/profile', false, false],
  ])('on %s opens sites: %s, page scans: %s', (location, sites, scans) => {
    expect([isListOpen('sites', location, {}), isListOpen('scans', location, {})]).toEqual([
      sites,
      scans,
    ]);
  });

  it('follows the person after a choice', () => {
    expect(isListOpen('sites', '/dashboard/domains', { sites: false })).toBe(false);
    expect(isListOpen('scans', '/profile', { scans: true })).toBe(true);
  });
});

describe('the saved choices', () => {
  beforeEach(() => localStorage.clear());

  it('come back', () => {
    expect(readChoices()).toEqual({});
    saveChoices({ scans: true });
    expect(readChoices()).toEqual({ scans: true });
  });

  it.each(['{', 'null', '7', '{"sites":"yes"}'])('ignore the broken text %s', (text) => {
    localStorage.setItem('genready_sidebar_lists', text);
    expect(readChoices()).toEqual({});
  });
});
