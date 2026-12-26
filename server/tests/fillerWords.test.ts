import { describe, it, expect } from 'vitest';
import { analyzeDensity } from '../services/densityService';

/**
 * Filler detection feeds the Filler Words submetric, which is 45% of the
 * Density category and so roughly 15% of the whole content score. It also
 * names the offending words back to the author as "top offenders" to remove,
 * which makes a wrong match worse than a wrong number.
 *
 * The rule these tests encode: a word is filler because of what it is doing
 * in the sentence, not because its letters appear.
 */

const counted = async (text: string): Promise<string[]> =>
  (await analyzeDensity(text)).fluffWords.map((f) => f.word);

const countOf = async (text: string, word: string): Promise<number> =>
  (await analyzeDensity(text)).fluffWords.find((f) => f.word === word)?.count ?? 0;

describe('"rather than" is a comparison, not a hedge', () => {
  it('does not count the "rather" in "rather than"', async () => {
    const text =
      'The parser walks the token stream rather than building a full syntax tree. We chose that rather than the tree approach because the only consumer needs a streaming interface, rather than a document.';
    expect(await countOf(text, 'rather')).toBe(0);
  });

  it('still counts "rather" used as a hedge', async () => {
    expect(
      await countOf('The change is rather more involved than it first appears.', 'rather'),
    ).toBe(1);
  });

  it('counts only the hedge when both uses appear', async () => {
    const text = 'It is rather slow. We batch rather than stream, which helps.';
    expect(await countOf(text, 'rather')).toBe(1);
  });
});

describe('"just" in a compound term is not a hedge', () => {
  it('does not count just-in-time', async () => {
    expect(await countOf('The runtime uses just-in-time compilation for hot paths.', 'just')).toBe(
      0,
    );
  });

  it('does not count "just in case"', async () => {
    expect(await countOf('We keep a copy just in case the migration fails.', 'just')).toBe(0);
  });

  it('still counts "just" used as a minimiser', async () => {
    expect(await countOf('This is just a small configuration change.', 'just')).toBe(1);
  });
});

describe('technical register is not filler', () => {
  it('does not count "with respect to"', async () => {
    // Standard in mathematics and engineering: "the derivative with respect
    // to x" has no shorter equivalent that keeps the meaning.
    const text =
      'Memory stays flat with respect to input size, and we measure latency with respect to payload.';
    expect(await counted(text)).not.toContain('with respect to');
  });

  it('still counts the genuinely wordy variants', async () => {
    expect(await counted('With regard to the migration, we will proceed.')).toContain(
      'with regard to',
    );
    expect(await counted('In order to validate a document we need the schema.')).toContain(
      'in order to',
    );
  });
});

describe('the measured effect on real technical prose', () => {
  const TECHNICAL = `
The parser walks the token stream rather than building a full syntax tree, which keeps memory flat with respect to input size. We chose that rather than the tree approach because the only consumer needs a streaming interface.

In order to validate a document we need the schema, so validation runs after parsing rather than alongside it. The cost is one extra pass; the benefit is that a malformed document fails before we have allocated anything expensive.

Timing is measured with respect to the first byte, not the first parse event. That distinction matters: a slow network looks exactly like a slow parser if you measure the wrong boundary.

Errors are completely deterministic. Given the same input the parser produces the same error at the same offset, every time, which is what makes the regression suite useful.

The result is probably not the fastest possible implementation. It is, however, one we can reason about, and it is fast enough that parsing has not appeared in a profile since we shipped it.
`.trim();

  it('scores careful engineering prose well', async () => {
    // Measured before the fix: 9.42% filler, 7.14/10, with "rather" x3 and
    // "with respect to" x2 named as the top offenders to remove.
    const d = await analyzeDensity(TECHNICAL);
    expect(d.fluffScore).toBeGreaterThan(8.5);
    expect(d.fluffWords.map((f) => f.word)).not.toContain('rather');
    expect(d.fluffWords.map((f) => f.word)).not.toContain('with respect to');
  });

  it('still penalises genuinely padded prose', async () => {
    const padded =
      'It is important to note that, at this point in time, due to the fact that the vast majority ' +
      'of users are basically just very simply looking for what is essentially a really quite ' +
      'straightforward solution, it goes without saying that we should, needless to say, actually ' +
      'literally focus on what is important here.';
    const d = await analyzeDensity(padded);
    expect(d.fluffScore).toBeLessThan(7);
  });
});

describe('the sentence view follows the same exceptions', () => {
  const sentenceFillers = async (text: string) =>
    ((await analyzeDensity(text)).examples?.weakSentences ?? []).flatMap((s) => s.fillerWords);

  it('does not name "rather" in "rather than" as a word to remove', async () => {
    expect(
      await sentenceFillers('The team picked a plan rather than a vague idea for this.'),
    ).not.toContain('rather');
  });

  it('still names "rather" when it hedges', async () => {
    expect(await sentenceFillers('Acme is rather slow on product pages for buyers.')).toContain(
      'rather',
    );
  });
});
