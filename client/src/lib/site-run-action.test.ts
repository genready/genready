import { describe, it, expect } from 'vitest';
import { siteRunActionLabel } from './site-run-action';

describe('siteRunActionLabel', () => {
  it('hides the button while the user picks sections, because nothing runs yet', () => {
    expect(siteRunActionLabel('awaiting_curation', false)).toBeNull();
  });

  it('says the crawl is finding pages during discovery', () => {
    expect(siteRunActionLabel('discovering', false)).toBe('Finding pages…');
  });

  it('says Running only while pages are queued or scored', () => {
    expect(siteRunActionLabel('queued', false)).toBe('Running…');
    expect(siteRunActionLabel('analyzing', false)).toBe('Running…');
  });

  it('labels the other states', () => {
    expect(siteRunActionLabel('paused', false)).toBe('Paused');
    expect(siteRunActionLabel('complete', false)).toBe('Scan again');
    expect(siteRunActionLabel('failed', false)).toBe('Run a site scan');
    expect(siteRunActionLabel(null, false)).toBe('Run a site scan');
  });

  it('says Starting while the start request is in flight', () => {
    expect(siteRunActionLabel('complete', true)).toBe('Starting…');
  });
});
