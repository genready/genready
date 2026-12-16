import { describe, expect, it } from 'vitest';
import type { AiEngine } from '../../../shared/aiTracking';
import {
  isBrandedPrompt,
  isCited,
  isMentioned,
  sourceHost,
  summarizeWeek,
  weekStartOf,
  type RunFact,
} from './analysis';

describe('isMentioned', () => {
  it('matches brand names across case and accents, as whole words', () => {
    expect(isMentioned('Try CAFE NOIR today', ['Café Noir'])).toBe(true);
    expect(isMentioned('GenReady helps', ['genready'])).toBe(true);
    expect(isMentioned('Check your Inbox', ['Box'])).toBe(false);
    expect(isMentioned('see https://genready.ai/pricing', ['genready.ai'])).toBe(true);
    expect(isMentioned('X marks', ['X'])).toBe(false);
  });

  it('matches any name in the list and ignores an empty list', () => {
    expect(isMentioned('We love Acme', ['Other', 'acme'])).toBe(true);
    expect(isMentioned('We love Acme', [])).toBe(false);
    expect(isMentioned('', ['Acme'])).toBe(false);
  });

  it('matches non-Latin scripts by Unicode letters, not by \\w', () => {
    expect(isMentioned('Използвайте Генерейди днес', ['Генерейди'])).toBe(true);
    expect(isMentioned('Използвайте Генерейдиx днес', ['Генерейди'])).toBe(false);
    expect(isMentioned('ПриГенерейди', ['Генерейди'])).toBe(false);
    expect(isMentioned('我们推荐 小米 手机', ['小米'])).toBe(true);
  });

  it('counts a brand that touches letters of a script written without spaces', () => {
    expect(isMentioned('おすすめはGenReadyです', ['GenReady'])).toBe(true);
    expect(isMentioned('おすすめはGenReadyー', ['GenReady'])).toBe(true);
    expect(isMentioned('推荐GenReady这个工具', ['GenReady'])).toBe(true);
    expect(isMentioned('GenReady는 좋은 도구입니다', ['GenReady'])).toBe(true);
    expect(isMentioned('GenReadyเป็นเครื่องมือที่ดี', ['GenReady'])).toBe(true);
    expect(isMentioned('ใช้GenReadyวันนี้', ['GenReady'])).toBe(true);
    expect(isMentioned('GenReadyはとても便利', ['genready'])).toBe(true);
    expect(isMentioned('我们推荐小米手机', ['小米'])).toBe(true);
    expect(isMentioned('今日はジェンレディがおすすめです', ['ジェンレディ'])).toBe(true);
    expect(isMentioned('ジェンレディー', ['ジェンレディ'])).toBe(true);
    expect(isMentioned('សូមប្រើGenReadyថ្ងៃនេះ', ['GenReady'])).toBe(true);
  });

  it('still blocks on Latin, Cyrillic, Greek, Arabic, Hebrew, Devanagari and digit neighbors', () => {
    expect(isMentioned('Check your Inbox', ['Box'])).toBe(false);
    expect(isMentioned('おすすめはInboxです', ['Box'])).toBe(false);
    expect(isMentioned('おすすめはGenReadyxです', ['GenReady'])).toBe(false);
    expect(isMentioned('おすすめはЖGenReadyです', ['GenReady'])).toBe(false);
    expect(isMentioned('GenReadyЖ', ['GenReady'])).toBe(false);
    expect(isMentioned('GenReadyα', ['GenReady'])).toBe(false);
    expect(isMentioned('GenReadyع', ['GenReady'])).toBe(false);
    expect(isMentioned('GenReadyא', ['GenReady'])).toBe(false);
    expect(isMentioned('GenReadyक', ['GenReady'])).toBe(false);
    expect(isMentioned('おすすめはGenReady2です', ['GenReady'])).toBe(false);
    expect(isMentioned('2GenReadyです', ['GenReady'])).toBe(false);
  });

  it('treats digits as part of a word', () => {
    expect(isMentioned('model 3000', ['300'])).toBe(false);
    expect(isMentioned('use web3 now', ['web'])).toBe(false);
    expect(isMentioned('use Web 3 now', ['web'])).toBe(true);
  });

  it('escapes regex characters in brand names', () => {
    expect(isMentioned('I code in C++ daily', ['C++'])).toBe(true);
    expect(isMentioned('I code in C daily', ['C++'])).toBe(false);
    expect(isMentioned('Search with Yahoo! today', ['Yahoo!'])).toBe(true);
    expect(isMentioned('Search with Yahoo today', ['Yahoo!'])).toBe(false);
    expect(isMentioned('anything at all', ['.*'])).toBe(false);
    expect(isMentioned('a(b', ['a(b'])).toBe(true);
    expect(isMentioned('x [ y', ['[', '('])).toBe(false);
  });

  it('matches on the normalized text when normalization changes the length', () => {
    // U+FB01 (fi ligature) becomes "fi" under NFKD, the text gets longer.
    expect(isMentioned('The ﬁnder app', ['finder'])).toBe(true);
    expect(isMentioned('The ﬁnder app', ['ﬁnder'])).toBe(true);
    // Combining marks vanish, the text gets shorter.
    expect(isMentioned('Café Noir', ['cafe noir'])).toBe(true);
    // Full-width Latin letters fold to plain letters.
    expect(isMentioned('Ｇｅｎｒｅａｄｙ rocks', ['genready'])).toBe(true);
  });

  it('never matches a name shorter than 2 characters, also after normalization', () => {
    expect(isMentioned('a b c', ['a'])).toBe(false);
    expect(isMentioned('é is here', ['́'])).toBe(false);
    expect(isMentioned('  ', ['  '])).toBe(false);
    expect(isMentioned('go go', ['go'])).toBe(true);
  });

  it('trims the brand name', () => {
    expect(isMentioned('Try Acme now', ['  Acme  '])).toBe(true);
  });

  it('finds a later occurrence when an earlier one is inside another word', () => {
    expect(isMentioned('Inbox and Box', ['Box'])).toBe(true);
  });

  it('stays fast on long answers and hostile brand names', () => {
    const long = 'a'.repeat(200_000);
    const hostile = `${'a'.repeat(79)}!`;
    const start = Date.now();
    expect(isMentioned(long, [hostile, 'a'.repeat(80), '(a+)+$', '(?:a|aa)+b'])).toBe(false);
    expect(isMentioned(`${long} acme`, ['acme'])).toBe(true);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe('isBrandedPrompt', () => {
  it('uses the same matcher as isMentioned', () => {
    expect(isBrandedPrompt('Is Café Noir any good?', ['cafe noir'])).toBe(true);
    expect(isBrandedPrompt('best coffee shops', ['Box'])).toBe(false);
    expect(isBrandedPrompt('Is Inbox any good?', ['Box'])).toBe(false);
  });
});

describe('sourceHost', () => {
  it('returns the lowercase host without www', () => {
    expect(sourceHost('https://WWW.GenReady.ai/blog/x')).toBe('genready.ai');
    expect(sourceHost('http://docs.genready.ai:8080/a?b=c#d')).toBe('docs.genready.ai');
  });

  it('returns null for anything that is not an absolute http(s) URL, and never throws', () => {
    expect(sourceHost('/relative/path')).toBeNull();
    expect(sourceHost('not a url')).toBeNull();
    expect(sourceHost('')).toBeNull();
    expect(sourceHost('ftp://genready.ai/file')).toBeNull();
    expect(sourceHost('javascript:alert(1)')).toBeNull();
    expect(sourceHost('mailto:a@genready.ai')).toBeNull();
    expect(sourceHost('https://')).toBeNull();
    expect(sourceHost(undefined as unknown as string)).toBeNull();
    expect(sourceHost(null as unknown as string)).toBeNull();
    expect(sourceHost(42 as unknown as string)).toBeNull();
  });

  it('drops a trailing dot', () => {
    expect(sourceHost('https://genready.ai./x')).toBe('genready.ai');
  });
});

describe('isCited', () => {
  const s = (url: string) => [{ url }];

  it('counts a citation on the host or a subdomain, never on a bad URL', () => {
    expect(isCited(s('https://www.genready.ai/blog/x'), 'genready.ai')).toBe(true);
    expect(isCited(s('https://docs.genready.ai/'), 'genready.ai')).toBe(true);
    expect(isCited(s('https://notgenready.ai/'), 'genready.ai')).toBe(false);
    expect(isCited(s('/relative/path'), 'genready.ai')).toBe(false);
    expect(isCited(s('not a url'), 'genready.ai')).toBe(false);
  });

  it('accepts a hostname that starts with www. or has other case', () => {
    expect(isCited(s('https://genready.ai/'), 'www.genready.ai')).toBe(true);
    expect(isCited(s('https://www.genready.ai/'), 'WWW.GenReady.ai')).toBe(true);
    expect(isCited(s('https://docs.genready.ai/'), 'www.genready.ai')).toBe(true);
    expect(isCited(s('https://evil.com/genready.ai'), 'genready.ai')).toBe(false);
    expect(isCited(s('https://genready.ai.evil.com/'), 'genready.ai')).toBe(false);
  });

  it('is false for an empty hostname or no sources, and finds a match in any source', () => {
    expect(isCited(s('https://genready.ai/'), '')).toBe(false);
    expect(isCited(s('https://genready.ai/'), 'www.')).toBe(false);
    expect(isCited([], 'genready.ai')).toBe(false);
    expect(
      isCited([{ url: 'https://a.com' }, { url: 'https://genready.ai/x' }], 'genready.ai'),
    ).toBe(true);
  });
});

describe('weekStartOf', () => {
  it('returns the UTC Monday', () => {
    expect(weekStartOf('2026-12-20')).toBe('2026-12-14');
    expect(weekStartOf('2026-12-14')).toBe('2026-12-14');
  });

  it('accepts a Date and uses UTC', () => {
    expect(weekStartOf(new Date('2026-12-20T23:59:59Z'))).toBe('2026-12-14');
    expect(weekStartOf(new Date('2026-12-21T00:00:00Z'))).toBe('2026-12-21');
    expect(weekStartOf(new Date('2026-12-14T02:00:00+05:00'))).toBe('2026-12-07');
  });

  it('crosses month and year borders', () => {
    expect(weekStartOf('2027-01-03')).toBe('2026-12-28');
  });
});

describe('summarizeWeek', () => {
  const f = (o: Partial<RunFact>): RunFact => ({
    engine: 'chatgpt',
    branded: false,
    runDate: '2026-12-14',
    status: 'done',
    emptyAnswer: false,
    aioPresent: null,
    mentioned: false,
    cited: false,
    ...o,
  });

  it('does not count a missing AI Overview, and takes the range from run days', () => {
    const rows = summarizeWeek([
      f({ mentioned: true }),
      f({}), // Mon
      f({ runDate: '2026-12-16', mentioned: true }), // Wed 100%
      f({ engine: 'aioverview', aioPresent: false }), // not counted
      f({ engine: 'aioverview', aioPresent: true, mentioned: true }), // Mon, counted
      f({ status: 'failed' }),
      f({ branded: true, mentioned: true }),
    ]);
    const all = rows.find((r) => r.engine === 'all' && !r.branded)!;
    expect([all.answers, all.mentioned, all.runDays]).toEqual([4, 3, 2]);
    expect(all.lowPct).toBeCloseTo(66.67, 1);
    expect(all.highPct).toBe(100);
    const aio = rows.find((r) => r.engine === 'aioverview' && !r.branded)!;
    expect([aio.aioQueries, aio.aioPresent, aio.answers]).toEqual([2, 1, 1]);
    expect(rows.find((r) => r.engine === 'all' && r.branded)!.answers).toBe(1);
  });

  it('returns one row per engine and branded flag that has a fact, plus the all rows', () => {
    const rows = summarizeWeek([
      f({}),
      f({ engine: 'gemini' }),
      f({ engine: 'gemini', branded: true }),
    ]);
    const keys = rows.map((r) => `${r.engine}:${r.branded}`).sort();
    expect(keys).toEqual(['all:false', 'all:true', 'chatgpt:false', 'gemini:false', 'gemini:true']);
  });

  it('returns no rows without facts', () => {
    expect(summarizeWeek([])).toEqual([]);
  });

  it('keeps a row for facts that count no answer', () => {
    const rows = summarizeWeek([f({ status: 'failed' }), f({ status: 'skipped' })]);
    const all = rows.find((r) => r.engine === 'all')!;
    expect([all.answers, all.mentioned, all.cited, all.runDays]).toEqual([0, 0, 0, 0]);
    expect([all.lowPct, all.highPct]).toEqual([null, null]);
  });

  it('skips empty answers and counts cited', () => {
    const rows = summarizeWeek([
      f({ emptyAnswer: true, mentioned: true, cited: true }),
      f({ emptyAnswer: null, cited: true }),
      f({ cited: false }),
    ]);
    const all = rows.find((r) => r.engine === 'all')!;
    expect([all.answers, all.mentioned, all.cited]).toEqual([2, 0, 1]);
  });

  it('counts a null mentioned or cited as not mentioned or cited', () => {
    const rows = summarizeWeek([f({ mentioned: null, cited: null })]);
    const all = rows.find((r) => r.engine === 'all')!;
    expect([all.answers, all.mentioned, all.cited]).toEqual([1, 0, 0]);
  });

  it('gives no range with fewer than 2 run days', () => {
    const rows = summarizeWeek([f({ mentioned: true }), f({})]);
    const all = rows.find((r) => r.engine === 'all')!;
    expect(all.runDays).toBe(1);
    expect([all.lowPct, all.highPct]).toEqual([null, null]);
  });

  it('ignores a day with no counted answer in the range', () => {
    const rows = summarizeWeek([
      f({ mentioned: true }),
      f({ runDate: '2026-12-16', mentioned: false }),
      f({ runDate: '2026-12-18', status: 'failed' }),
    ]);
    const all = rows.find((r) => r.engine === 'all')!;
    expect(all.runDays).toBe(2);
    expect([all.lowPct, all.highPct]).toEqual([0, 100]);
  });

  it('counts aioQueries as done aioverview rows even for an empty answer', () => {
    const aio = (o: Partial<RunFact>) => f({ engine: 'aioverview', aioPresent: true, ...o });
    const rows = summarizeWeek([aio({ emptyAnswer: true }), aio({}), aio({ status: 'failed' })]);
    const r = rows.find((x) => x.engine === 'aioverview')!;
    expect([r.aioQueries, r.aioPresent, r.answers]).toEqual([2, 2, 1]);
  });

  it('does not mutate the input', () => {
    const facts: RunFact[] = [f({ mentioned: true }), f({ engine: 'gemini' as AiEngine })];
    const copy = JSON.parse(JSON.stringify(facts));
    summarizeWeek(facts);
    expect(facts).toEqual(copy);
  });
});
