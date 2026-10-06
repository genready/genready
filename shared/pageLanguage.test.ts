import { describe, it, expect } from 'vitest';
import { pageLanguageFromHtml, isNonEnglish, englishOnlyNote } from './pageLanguage';

describe('page language', () => {
  it('reads the primary subtag from <html lang>', () => {
    expect(pageLanguageFromHtml('<!doctype html><html class="x" lang="fr-FR" dir="ltr">')).toBe(
      'fr',
    );
    expect(pageLanguageFromHtml("<html lang='en'>")).toBe('en');
    expect(pageLanguageFromHtml('<html lang=de>')).toBe('de');
  });

  it('returns null when the page does not say', () => {
    expect(pageLanguageFromHtml('<html><body>hi</body></html>')).toBeNull();
    expect(pageLanguageFromHtml(null)).toBeNull();
  });

  it('treats only a declared other language as non-English', () => {
    expect(isNonEnglish('fr')).toBe(true);
    expect(isNonEnglish('en')).toBe(false);
    expect(isNonEnglish(null)).toBe(false);
  });

  it('names the language in the note', () => {
    expect(englishOnlyNote('fr')).toBe(
      'This page is in French. Filler Words and AI Text are measured on English text only, so they are left out of the content score.',
    );
  });
});
