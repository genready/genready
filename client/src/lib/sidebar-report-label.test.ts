import { describe, it, expect } from 'vitest';
import { reportRowLabel } from './sidebar-report-label';

describe('reportRowLabel', () => {
  it('splits a page url into its path and domain', () => {
    expect(reportRowLabel('https://www.hdrobots.com/profession/lawyer')).toEqual({
      path: '/profession/lawyer',
      domain: 'hdrobots.com',
    });
  });

  it('never shortens the path - the row fades it out instead', () => {
    const long = '/profession/financial-advisors/financial-analyst-tools-for-small-firms';
    expect(reportRowLabel(`https://a.com${long}`).path).toBe(long);
  });

  it('keeps the query string and drops a trailing slash', () => {
    expect(reportRowLabel('https://a.com/search?q=x').path).toBe('/search?q=x');
    expect(reportRowLabel('https://a.com/blog/').path).toBe('/blog');
  });

  it('has no path for a homepage', () => {
    expect(reportRowLabel('https://hdrobots.com/')).toEqual({ path: null, domain: 'hdrobots.com' });
  });

  it('survives an unparsable url', () => {
    expect(reportRowLabel('not a url')).toEqual({ path: null, domain: 'not a url' });
  });
});
