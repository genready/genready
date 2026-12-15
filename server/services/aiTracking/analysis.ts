/** Mention and citation analysis, and the weekly totals of AI visibility tracking. Pure. */
import { AI_ENGINES, type AiEngine, type AiRunStatus } from '../../../shared/aiTracking';
import { addDays, dayToMs } from './schedule';

const MIN_NAME_CHARS = 2;
/**
 * A letter or digit that is not in a script written without spaces. Han, Hiragana, Katakana, Hangul,
 * Thai, Lao, Khmer and Myanmar neighbors do not block a match: in those languages a brand name almost
 * always touches other letters ("GenReadyです"). Script_Extensions makes the long vowel mark "ー" (Common
 * script, used in Hiragana and Katakana) count as Japanese. NFKD turns Hangul syllables into jamo, which
 * are still Hangul.
 */
const BLOCKING_NEIGHBOR =
  /^(?![\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}])[\p{L}\p{N}]/u;

/**
 * Case, accents, compatibility forms (full-width letters, ligatures) and runs of white space are folded.
 * Both sides of a match go through this, so the match works on the folded text only.
 */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function hasWordBoundaries(text: string, start: number, end: number): boolean {
  const before = [...text.slice(Math.max(0, start - 2), start)].pop();
  if (before !== undefined && BLOCKING_NEIGHBOR.test(before)) return false;
  return !BLOCKING_NEIGHBOR.test(text.slice(end, end + 2));
}

/**
 * Plain substring search, no regex: a brand name is user input, so characters like "+" or "(" stay literal
 * and a hostile name cannot make the match slow. A name matches when no letter or digit sits directly
 * before or after it, except letters of the scripts written without spaces (see BLOCKING_NEIGHBOR). A name with a dot ("genready.ai") passes the same test inside a URL.
 */
function containsName(text: string, name: string): boolean {
  if ([...name].length < MIN_NAME_CHARS) return false;
  let from = 0;
  for (;;) {
    const at = text.indexOf(name, from);
    if (at === -1) return false;
    if (hasWordBoundaries(text, at, at + name.length)) return true;
    from = at + 1;
  }
}

export function isMentioned(text: string, brandNames: readonly string[]): boolean {
  const folded = normalize(text);
  if (!folded) return false;
  return brandNames.some((brand) => containsName(folded, normalize(brand)));
}

/** A prompt is branded when it names the brand: same matcher as isMentioned. */
export function isBrandedPrompt(text: string, brandNames: readonly string[]): boolean {
  return isMentioned(text, brandNames);
}

/** Lowercase host without a leading "www." and without a trailing dot, or null. */
function cleanHost(hostname: string): string | null {
  const host = hostname
    .toLowerCase()
    .replace(/\.+$/, '')
    .replace(/^www\./, '');
  return host === '' ? null : host;
}

/** Host of an absolute http(s) URL, or null. Never throws. */
export function sourceHost(url: string): string | null {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return cleanHost(parsed.hostname);
  } catch {
    return null;
  }
}

/** The same cleaning for the site's own hostname, which can start with "www." or be an IDN. */
function siteHost(hostname: string): string | null {
  if (typeof hostname !== 'string') return null;
  try {
    return cleanHost(new URL(`http://${hostname.trim()}`).hostname);
  } catch {
    return null;
  }
}

/** True when a source is on the hostname or a subdomain of it. */
export function isCited(sources: readonly { url: string }[], hostname: string): boolean {
  const site = siteHost(hostname);
  if (!site) return false;
  return sources.some((source) => {
    const host = sourceHost(source.url);
    return host !== null && (host === site || host.endsWith(`.${site}`));
  });
}

/** Monday (UTC) of the week that holds the day, as YYYY-MM-DD. */
export function weekStartOf(day: string | Date): string {
  let ymd: string;
  if (day instanceof Date) {
    if (Number.isNaN(day.getTime())) throw new RangeError('Invalid date');
    ymd = day.toISOString().slice(0, 10);
  } else {
    ymd = day;
  }
  const weekday = new Date(dayToMs(ymd)).getUTCDay(); // 0 = Sunday
  return addDays(ymd, -((weekday + 6) % 7));
}

export interface RunFact {
  engine: AiEngine;
  branded: boolean;
  runDate: string;
  status: AiRunStatus;
  emptyAnswer: boolean | null;
  aioPresent: boolean | null;
  mentioned: boolean | null;
  cited: boolean | null;
}

export interface WeekSummary {
  engine: AiEngine | 'all';
  branded: boolean;
  answers: number;
  mentioned: number;
  cited: number;
  aioQueries: number;
  aioPresent: number;
  runDays: number;
  lowPct: number | null;
  highPct: number | null;
}

/** The same rule as isCounted, in SQL on the columns of ai_tracking_runs. Keep the two in step. */
export const COUNTED_RUN_SQL = `(status = 'done' AND empty_answer IS NOT TRUE
  AND (engine <> 'aioverview' OR aio_present IS TRUE))`;

/** A counted answer is a finished, non-empty answer. An AI Overview counts only when one was shown. */
function isCounted(fact: RunFact): boolean {
  if (fact.status !== 'done' || fact.emptyAnswer === true) return false;
  return fact.engine !== 'aioverview' || fact.aioPresent === true;
}

function summarizeGroup(
  engine: AiEngine | 'all',
  branded: boolean,
  facts: readonly RunFact[],
): WeekSummary {
  const days = new Map<string, { answers: number; mentioned: number }>();
  let answers = 0;
  let mentioned = 0;
  let cited = 0;
  let aioQueries = 0;
  let aioPresent = 0;
  for (const fact of facts) {
    if (fact.engine === 'aioverview' && fact.status === 'done') {
      aioQueries += 1;
      if (fact.aioPresent === true) aioPresent += 1;
    }
    if (!isCounted(fact)) continue;
    const isMention = fact.mentioned === true;
    answers += 1;
    if (isMention) mentioned += 1;
    if (fact.cited === true) cited += 1;
    const day = days.get(fact.runDate) ?? { answers: 0, mentioned: 0 };
    days.set(fact.runDate, {
      answers: day.answers + 1,
      mentioned: day.mentioned + (isMention ? 1 : 0),
    });
  }
  const percents = [...days.values()].map((d) => (d.mentioned / d.answers) * 100);
  const hasRange = percents.length >= 2;
  return {
    engine,
    branded,
    answers,
    mentioned,
    cited,
    aioQueries,
    aioPresent,
    runDays: days.size,
    lowPct: hasRange ? Math.min(...percents) : null,
    highPct: hasRange ? Math.max(...percents) : null,
  };
}

/** One row per (engine or "all") x branded that has at least one fact. */
export function summarizeWeek(facts: readonly RunFact[]): WeekSummary[] {
  const rows: WeekSummary[] = [];
  for (const branded of [false, true]) {
    const inBranch = facts.filter((f) => f.branded === branded);
    if (inBranch.length === 0) continue;
    rows.push(summarizeGroup('all', branded, inBranch));
    for (const engine of AI_ENGINES) {
      const own = inBranch.filter((f) => f.engine === engine);
      if (own.length > 0) rows.push(summarizeGroup(engine, branded, own));
    }
  }
  return rows;
}
