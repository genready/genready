import { describe, it, expect } from 'vitest';
import { loadHtml } from './htmlDepth';
import { expectLinearGrowth } from '../tests/helpers/growth';
import { decodeHtmlEntities } from './pageText';

describe('decodeHtmlEntities', () => {
  it('gives what the parser gives', () => {
    const parts =
      '&amp; &lt; &gt; &nbsp; &quot; & &amp &copy; &#8364; ; amp; nbsp; lt a < <b> \0 \r \n x'
        .split(' ')
        .concat(' ', '\u00a0');
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647) % parts.length;
    for (let i = 0; i < 3_000; i++) {
      // Every other text has only the simple entities.
      const text = Array.from({ length: 8 }, () => parts[i % 2 ? next() : next() % 5]).join('');
      expect(decodeHtmlEntities(text)).toBe(loadHtml(text, null, false).root().text());
    }
  });

  it('takes linear time for a text of entities', () =>
    expectLinearGrowth((n) => '&nbsp;'.repeat(n), decodeHtmlEntities, 300_000));
});
