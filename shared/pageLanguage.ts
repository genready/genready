/**
 * The language a page declares, and which metrics only work in English.
 *
 * The filler-word list and the AI-text tells are English. On a French
 * Wikipedia article they found nothing to flag and scored a clean 10, which
 * says nothing about the page (launch QA ACC-11). On a page that says it is
 * in another language they are left out of the score instead.
 */

/** Primary language subtag from <html lang="..."> ("fr-FR" -> "fr"), or null. */
export function pageLanguageFromHtml(html: string | null | undefined): string | null {
  if (!html) return null;
  const m = html
    .slice(0, 5000)
    .match(/<html\b[^>]*\blang\s*=\s*["']?([A-Za-z]{2,3})(?:[-_][A-Za-z0-9-]+)?/i);
  return m ? m[1].toLowerCase() : null;
}

/** True only when the page says it is in a language other than English. */
export function isNonEnglish(language: string | null | undefined): boolean {
  return !!language && language !== 'en';
}

const LANGUAGE_NAMES: Record<string, string> = {
  bg: 'Bulgarian',
  de: 'German',
  es: 'Spanish',
  fr: 'French',
  it: 'Italian',
  nl: 'Dutch',
  pl: 'Polish',
  pt: 'Portuguese',
  ro: 'Romanian',
  ru: 'Russian',
  ja: 'Japanese',
  zh: 'Chinese',
};

export function languageName(language: string): string {
  return LANGUAGE_NAMES[language] ?? `"${language}"`;
}

/** The note shown with the content scores of a non-English page. */
export function englishOnlyNote(language: string): string {
  return `This page is in ${languageName(language)}. Filler Words and AI Text are measured on English text only, so they are left out of the content score.`;
}
