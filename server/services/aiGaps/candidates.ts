/** The cited places of one site over the last 28 days, and their score (phase 3b). */
import { pool } from '../../db';
import { GAP_WINDOW_DAYS, PLATFORM_EXAMPLES, type GapKind } from '../../../shared/aiGaps';
import { addDays, todayUtc } from '../aiTracking/schedule';
import { isOwnHost, ownSiteByText, placeKeyOf, platformOf } from './places';

/** One cited URL in one answer. */
export interface CitedRow {
  url: string;
  host: string;
  label: string | null;
  runId: string;
  promptId: string;
  /** True when the answer names the brand. */
  mentioned: boolean;
  runDate: string;
}

export interface Candidate {
  placeKey: string;
  kind: GapKind;
  title: string | null;
  /** Citing answers that do not name the brand. */
  answers: number;
  promptIds: string[];
  exampleUrls: string[];
  lastCited: string;
  score: number;
  /** A short line of the card (phase 3d: the fit of a thread, the question of a topic). */
  note?: string | null;
  /**
   * Article: the ids of all window runs that cite its URL, also those that name the brand
   * (sorted). Platform: empty. `applyOwnSite` reads the answers of these runs.
   */
  citingRunIds: string[];
}

interface CitedDbRow {
  url: string;
  host: string;
  label: string | null;
  run_id: string;
  prompt_id: string;
  mentioned: boolean;
  run_date: string;
}

/**
 * Every (answer, URL) pair of the last 28 days of done `track` runs of the
 * non-branded prompts. Day TODAY-27 is in, TODAY-28 is out. A URL cited at two
 * positions of one answer comes back once. No answer text: see `readAnswerFacts`.
 */
export async function readCitedRows(domainId: string, now: Date): Promise<CitedRow[]> {
  const after = addDays(todayUtc(now), -GAP_WINDOW_DAYS);
  const { rows } = await pool.query<CitedDbRow>(
    `SELECT DISTINCT u.url, u.host, u.first_label AS label, r.id AS run_id,
            r.prompt_id, COALESCE(r.mentioned, FALSE) AS mentioned,
            r.run_date::text AS run_date
       FROM ai_tracking_runs r
       JOIN ai_tracking_prompts p ON p.id = r.prompt_id
       JOIN ai_answer_sources s ON s.run_id = r.id
       JOIN ai_source_urls u ON u.id = s.source_url_id
      WHERE r.domain_id = $1
        AND r.kind = 'track'
        AND r.status = 'done'
        AND p.branded = FALSE
        AND r.run_date > $2::date`,
    [domainId, after],
  );
  return rows.map((row) => ({
    url: row.url,
    host: row.host,
    label: row.label ?? null,
    runId: row.run_id,
    promptId: row.prompt_id,
    mentioned: row.mentioned === true,
    runDate: row.run_date,
  }));
}

export interface AnswerFacts {
  text: string | null;
  entities: string[];
}

/** The text and the entities of the given runs. A run without a stored text has `text: null`. */
export async function readAnswerFacts(
  runIds: readonly string[],
): Promise<Map<string, AnswerFacts>> {
  const facts = new Map<string, AnswerFacts>();
  if (runIds.length === 0) return facts;
  const { rows } = await pool.query<{ id: string; text: string | null; entities: string[] | null }>(
    `SELECT r.id, t.text, r.entities
       FROM ai_tracking_runs r
       LEFT JOIN ai_answer_texts t ON t.run_id = r.id
      WHERE r.id = ANY($1::uuid[])`,
    [runIds],
  );
  for (const row of rows)
    facts.set(row.id, { text: row.text ?? null, entities: row.entities ?? [] });
  return facts;
}

interface Place {
  placeKey: string;
  host: string;
  label: string | null;
  urls: Map<string, Set<string>>;
  runs: Set<string>;
  prompts: Set<string>;
  lastCited: string;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Groups the rows into places and scores them. Best first. Kind is `article` or `platform`. */
export function groupCandidates(rows: readonly CitedRow[], siteHost: string): Candidate[] {
  const foreign = rows.filter((row) => !isOwnHost(row.host, siteHost));
  // All window runs of each URL, also the ones that name the brand.
  const runsOfUrl = new Map<string, Set<string>>();
  for (const row of foreign) {
    const runs = runsOfUrl.get(row.url) ?? new Set<string>();
    runs.add(row.runId);
    runsOfUrl.set(row.url, runs);
  }
  const places = new Map<string, Place>();

  for (const row of foreign) {
    if (row.mentioned) continue;
    const key = placeKeyOf(row.url, row.host);
    let place = places.get(key);
    if (!place) {
      place = {
        placeKey: key,
        host: row.host,
        label: row.label,
        urls: new Map(),
        runs: new Set(),
        prompts: new Set(),
        lastCited: '',
      };
      places.set(key, place);
    }
    const urlRuns = place.urls.get(row.url) ?? new Set<string>();
    urlRuns.add(row.runId);
    place.urls.set(row.url, urlRuns);
    place.runs.add(row.runId);
    place.prompts.add(row.promptId);
    if (row.runDate > place.lastCited) place.lastCited = row.runDate;
  }

  const out: Candidate[] = [];
  for (const place of places.values()) {
    const platform = platformOf(place.host) !== null;
    // A non-platform place is one URL, so its key is that URL.
    const exampleUrls = platform
      ? [...place.urls.entries()]
          .sort((a, b) => b[1].size - a[1].size || compare(a[0], b[0]))
          .slice(0, PLATFORM_EXAMPLES)
          .map(([url]) => url)
      : [place.placeKey];
    const answers = place.runs.size;
    out.push({
      placeKey: place.placeKey,
      kind: platform ? 'platform' : 'article',
      title: platform ? null : place.label,
      answers,
      promptIds: [...place.prompts],
      exampleUrls,
      lastCited: place.lastCited,
      score: answers * place.prompts.size,
      citingRunIds: platform ? [] : [...(runsOfUrl.get(place.placeKey) ?? [])].sort(compare),
    });
  }

  return out.sort(
    (a, b) =>
      b.score - a.score ||
      b.answers - a.answers ||
      compare(b.lastCited, a.lastCited) ||
      compare(a.placeKey, b.placeKey),
  );
}

function hostOfUrl(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * Turns an article into `own_site` when the answers that cite it name its brand
 * (texts and entities of all its citing runs, also those that name the site's brand).
 * Returns new objects. A platform never changes.
 */
export function applyOwnSite(
  candidates: readonly Candidate[],
  facts: ReadonlyMap<string, AnswerFacts>,
): Candidate[] {
  return candidates.map((candidate) => {
    if (candidate.kind !== 'article') return { ...candidate };
    const host = hostOfUrl(candidate.placeKey);
    if (!host) return { ...candidate };
    const texts: string[] = [];
    const entities: string[] = [];
    for (const runId of candidate.citingRunIds) {
      const fact = facts.get(runId);
      if (!fact) continue;
      if (fact.text) texts.push(fact.text);
      entities.push(...fact.entities);
    }
    return ownSiteByText(host, texts, entities)
      ? { ...candidate, kind: 'own_site' }
      : { ...candidate };
  });
}
