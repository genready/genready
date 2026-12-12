import { describe, it, expect } from 'vitest';
import {
  callbackToast,
  fixReasonText,
  daysAfterText,
  formatDay,
  formatMonth,
  formatRuleName,
  propertyHost,
  propertyNote,
  stripCallbackParams,
} from './search-console';

describe('callbackToast', () => {
  it('says how many sites were linked and verified', () => {
    const t = callbackToast(new URLSearchParams('gsc=connected&linked=2&verified=1'));
    expect(t).toEqual({ title: 'Connected. 2 sites linked, 1 verified.' });
  });

  it('uses the singular for one site', () => {
    const t = callbackToast(new URLSearchParams('gsc=connected&linked=1&verified=0'));
    expect(t?.title).toBe('Connected. 1 site linked, 0 verified.');
  });

  it('asks for the Search Console scope after a scope refusal', () => {
    const t = callbackToast(new URLSearchParams('gsc=error&reason=scope'));
    expect(t).toEqual({
      title: 'Google did not give access to Search Console data.',
      description: 'Tick the box on the Google screen and try again.',
      variant: 'destructive',
      retry: true,
    });
  });

  it('gives the general error for the other reasons', () => {
    for (const reason of ['state', 'denied', 'exchange', 'sync', '']) {
      const t = callbackToast(new URLSearchParams(`gsc=error&reason=${reason}`));
      expect(t).toEqual({
        title: 'Could not connect Google Search Console.',
        variant: 'destructive',
      });
    }
  });

  it('is null without a gsc parameter', () => {
    expect(callbackToast(new URLSearchParams('tab=x'))).toBeNull();
  });
});

describe('stripCallbackParams', () => {
  it('removes only the callback parameters', () => {
    expect(stripCallbackParams('?gsc=connected&linked=2&verified=1&tab=x')).toBe('?tab=x');
    expect(stripCallbackParams('?gsc=error&reason=scope')).toBe('');
  });
});

describe('propertyHost', () => {
  it('reads domain and root URL-prefix properties', () => {
    expect(propertyHost('sc-domain:example.com')).toBe('example.com');
    expect(propertyHost('https://www.example.com/')).toBe('example.com');
    expect(propertyHost('http://blog.example.com/')).toBe('blog.example.com');
  });

  it('is null for a path property, which a domain cannot match', () => {
    expect(propertyHost('https://example.com/blog/')).toBeNull();
    expect(propertyHost('not a url')).toBeNull();
  });
});

describe('propertyNote', () => {
  it('names the property when the data is filtered to the site', () => {
    expect(
      propertyNote({ property: 'sc-domain:example.com', filtered: true }, 'blog.example.com'),
    ).toEqual(['Data from sc-domain:example.com, filtered to blog.example.com']);
  });

  it('says when the AI numbers cover the whole property', () => {
    expect(
      propertyNote(
        { property: 'sc-domain:example.com', filtered: true, aiScopeWholeProperty: true },
        'blog.example.com',
      ),
    ).toEqual([
      'Data from sc-domain:example.com, filtered to blog.example.com',
      'AI numbers cover the whole property sc-domain:example.com.',
    ]);
  });

  it('says nothing for an unfiltered property', () => {
    expect(propertyNote({ property: 'sc-domain:example.com' }, 'example.com')).toEqual([]);
  });
});

describe('fixReasonText', () => {
  it('words each reason', () => {
    expect(fixReasonText('before_ai_data')).toBe('AI data starts on 18 May 2026.');
    expect(fixReasonText('outside_window')).toBe(
      'Page numbers are not available for fixes older than 16 months.',
    );
    expect(fixReasonText('ai_page_unsupported')).toBe(
      'Google does not give AI numbers for a single page.',
    );
    expect(fixReasonText('history_incomplete')).toBe(
      'GenReady has not stored Google data for the whole window yet.',
    );
    expect(fixReasonText(undefined)).toBeNull();
  });
});

describe('daysAfterText', () => {
  it('says how many days have passed while the window is open', () => {
    expect(daysAfterText(10)).toBe('10 days after the fix so far.');
    expect(daysAfterText(1)).toBe('1 day after the fix so far.');
    expect(daysAfterText(28)).toBeNull();
  });

  it('says so when no final day after the fix has passed', () => {
    expect(daysAfterText(0)).toBe('Google has no final data after the fix yet.');
  });
});

describe('formatRuleName', () => {
  it('uses the display name of a known rule and the id otherwise', () => {
    expect(formatRuleName('content.entities.thin')).toBe('Facts & Details');
    expect(formatRuleName('no.such.rule')).toBe('no.such.rule');
  });
});

describe('formatDay and formatMonth', () => {
  it('reads an ISO day as a UTC day', () => {
    expect(formatDay('2026-11-05')).toBe('5 Nov 2026');
    expect(formatDay('2026-11-05', false)).toBe('5 Nov');
    expect(formatMonth('2025-08-17')).toBe('Aug 25');
  });
});
