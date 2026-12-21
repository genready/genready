/** Brand name match on plain text. Pure: no database, so the reply rules can use it. */
const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * True when the text holds a brand name as a whole word, case ignored. The
 * edge of a name can be a symbol ("C++", "AT&T"), where `\b` fails, so the
 * test is "no letter or digit next to it".
 */
export function namesBrand(text: string, brandNames: readonly string[]): boolean {
  return brandNames.some((name) => {
    const clean = name.trim();
    if (clean === '') return false;
    return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(clean)}(?![\\p{L}\\p{N}])`, 'iu').test(
      text,
    );
  });
}
