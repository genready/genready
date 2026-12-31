import { describe, expect, it } from 'vitest';
import {
  BROWSER_EVENTS,
  SERVER_EVENTS,
  isBrowserEvent,
  pickEventData,
  type BrowserEvent,
} from './analyticsEvents';

const ID = '3f2b8c1e-5a47-4d0b-9c36-7e1f0a2b4c5d';

describe('pickEventData', () => {
  it('keeps the named fields and nothing else', () => {
    const data = { reportId: ID, url: 'https://x.test/a?token=1', note: 'free text' };
    expect(pickEventData('report_viewed', data)).toEqual({ reportId: ID });
  });

  it.each<[string, BrowserEvent, unknown, Record<string, unknown>]>([
    ['a value outside the list', 'upgrade_prompt_shown', { feature: 'unknown' }, {}],
    ['a value of the list', 'upgrade_prompt_shown', { feature: 'pdf' }, { feature: 'pdf' }],
    ['a report id that is no UUID', 'report_viewed', { reportId: 'abc' }, {}],
    [
      'a path with a query',
      'page_view',
      { path: '/pricing?x=1', referrer: 'https://news.example/' },
      { referrer: 'https://news.example/' },
    ],
    ['a path with a hash', 'page_view', { path: '/pricing#a' }, {}],
    ['a path that is an address', 'page_view', { path: 'https://x.test/' }, {}],
    ['a path that is too long', 'page_view', { path: `/${'p'.repeat(200)}` }, {}],
    ['a plain path', 'page_view', { path: '/pricing' }, { path: '/pricing' }],
    ['an address that is too long', 'page_view', { referrer: 'a'.repeat(501) }, {}],
    ['a tab name', 'report_tab_viewed', { tab: 'fixes' }, { tab: 'fixes' }],
    ['a tab name that is too long', 'report_tab_viewed', { tab: 'a'.repeat(41) }, {}],
    ['a tab name with markup', 'report_tab_viewed', { tab: '<b>' }, {}],
    [
      'a list of names',
      'urgency_panel_shown',
      { reportId: ID, triggers: 'a,b_c' },
      { reportId: ID, triggers: 'a,b_c' },
    ],
    [
      'a list with markup',
      'urgency_panel_shown',
      { reportId: ID, triggers: 'a b <script>' },
      { reportId: ID },
    ],
    ['an object as value', 'report_tab_viewed', { tab: { a: 1 } }, {}],
    ['a help event, which has its own check', 'help_search', { query: 'x' }, {}],
  ])('handles %s', (_name, event, data, stored) => {
    expect(pickEventData(event, data)).toEqual(stored);
  });

  it.each([[null], ['text'], [[ID]], [undefined], [7]])('gives nothing for %j', (data) => {
    expect(pickEventData('report_viewed', data)).toEqual({});
  });
});

describe('isBrowserEvent', () => {
  it.each([
    ...SERVER_EVENTS,
    'signup_completed',
    'pricing_viewed',
    'scan_completed',
    'report_shared',
    'plan_viewed',
    'recommendation_clicked',
    'ai_visibility_upgrade_prompt_seen',
    'toString',
    '__proto__',
    '',
  ])('refuses "%s"', (name) => {
    expect(isBrowserEvent(name)).toBe(false);
  });

  it.each(Object.keys(BROWSER_EVENTS))('accepts %s', (name) => {
    expect(isBrowserEvent(name)).toBe(true);
  });
});

describe('the catalog', () => {
  it('has no kind for free text', () => {
    const kinds = ['uuid', 'bool', 'path', 'address', 'name', 'list'];
    for (const fields of Object.values(BROWSER_EVENTS)) {
      for (const kind of Object.values(fields ?? {})) {
        expect(Array.isArray(kind) || kinds.includes(kind as string)).toBe(true);
      }
    }
  });
});
