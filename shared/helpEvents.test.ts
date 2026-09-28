import { checkHelpEventData, redactSearchQuery } from './helpEvents';

describe('redactSearchQuery', () => {
  it('redacts email addresses and long digit runs, and normalises', () => {
    expect(redactSearchQuery('  Refund for Jane.Doe@example.com  order 12345678 ')).toBe(
      'refund for [email] order [number]',
    );
  });

  it('keeps short numbers such as status codes', () => {
    expect(redactSearchQuery('403 error')).toBe('403 error');
  });

  it('caps the stored length', () => {
    expect(redactSearchQuery('a'.repeat(300))).toHaveLength(100);
  });
});

describe('checkHelpEventData', () => {
  it('passes other events through untouched', () => {
    expect(checkHelpEventData('page_view', { anything: true })).toEqual({
      kind: 'not-a-help-event',
    });
  });

  it('accepts and sanitises a search event', () => {
    expect(checkHelpEventData('help_search', { query: 'Me@x.io robots', results: 0 })).toEqual({
      kind: 'valid',
      data: { query: '[email] robots', results: 0 },
    });
  });

  it('rejects malformed search events', () => {
    expect(checkHelpEventData('help_search', { query: '', results: 1 }).kind).toBe('invalid');
    expect(checkHelpEventData('help_search', { query: 'x', results: -1 }).kind).toBe('invalid');
    expect(checkHelpEventData('help_search', { query: 'x', results: 1, extra: 1 }).kind).toBe(
      'invalid',
    );
    expect(checkHelpEventData('help_search', 'robots').kind).toBe('invalid');
  });

  it('accepts a feedback vote and rejects a bad slug or value', () => {
    expect(checkHelpEventData('help_feedback', { slug: 'llms-txt-file', helpful: false })).toEqual({
      kind: 'valid',
      data: { slug: 'llms-txt-file', helpful: false },
    });
    expect(checkHelpEventData('help_feedback', { slug: '../etc', helpful: true }).kind).toBe(
      'invalid',
    );
    expect(checkHelpEventData('help_feedback', { slug: 'a', helpful: 'yes' }).kind).toBe('invalid');
  });
});
