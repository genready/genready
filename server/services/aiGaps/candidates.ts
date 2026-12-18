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
  text: string | null;
  entities: string[];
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
}

/**
 * Every (answer, URL) pair of the last 28 days of done `track` runs of the
 * non-branded prompts. Day TODAY-27 is in, TODAY-28 is out. A URL cited at two
 * positions of one answer comes back once.
 */
export async function readCitedRows(domainId: string, now: Date): Promise<CitedRow[]> {
  const after = addDays(todayUtc(now), -GAP_WINDOW_DAYS);
  const { rows } = await pool.query(
    `SELECT DISTINCT u.url, u.host, u.first_label AS label, r.id AS run_id,
            r.prompt_id, COALESCE(r.mentioned, FALSE) AS mentioned,
            r.run_date::text AS run_date, t.text, COALESCE(r.entities, '{}') AS entities
       FROM ai_tracking_runs r
       JOIN ai_tracking_prompts p ON p.id = r.prompt_id
       JOIN ai_answer_sources s ON s.run_id = r.id
       JOIN ai_source_urls u ON u.id = s.source_url_id
       LEFT JOIN ai_answer_texts t ON t.run_id = r.id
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
    text: row.text ?? null,
    entities: row.entities ?? [],
  }));
}

interface UrlFacts {
  host: string;
  label: string | null;
  texts: string[];
  entities: string[];
}

function byUrl(rows: readonly CitedRow[]): Map<string, UrlFacts> {
  const facts = new Map<string, UrlFacts>();
  for (const row of rows) {
    let f = facts.get(row.url);
    if (!f) {
      f = { host: row.host, label: row.label, texts: [], entities: [] };
      facts.set(row.url, f);
    }
    if (row.text) f.texts.push(row.text);
    f.entities.push(...row.entities);
  }
  return facts;
}

interface Place {
  placeKey: string;
  urls: Map<string, Set<string>>;
  runs: Set<string>;
  prompts: Set<string>;
  lastCited: string;
}

/** Groups the rows into places and scores them. Best first. */
export function groupCandidates(rows: readonly CitedRow[], siteHost: string): Candidate[] {
  const foreign = rows.filter((row) => !isOwnHost(row.host, siteHost));
  const facts = byUrl(foreign);
  const places = new Map<string, Place>();

  for (const row of foreign) {
    if (row.mentioned) continue;
    const key = placeKeyOf(row.url, row.host);
    let place = places.get(key);
    if (!place) {
      place = {
        placeKey: key,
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
    const first = [...place.urls.keys()][0] as string;
    const f = facts.get(first) as UrlFacts;
    const platform = platformOf(f.host) !== null;
    let kind: GapKind = 'article';
    if (platform) kind = 'platform';
    else if (ownSiteByText(f.host, f.texts, f.entities)) kind = 'own_site';

    const exampleUrls = platform
      ? [...place.urls.entries()]
          .sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
          .slice(0, PLATFORM_EXAMPLES)
          .map(([url]) => url)
      : [first];
    const answers = place.runs.size;
    out.push({
      placeKey: place.placeKey,
      kind,
      title: platform ? null : f.label,
      answers,
      promptIds: [...place.prompts],
      exampleUrls,
      lastCited: place.lastCited,
      score: answers * place.prompts.size,
    });
  }

  return out.sort(
    (a, b) =>
      b.score - a.score ||
      b.answers - a.answers ||
      (a.lastCited < b.lastCited ? 1 : a.lastCited > b.lastCited ? -1 : 0) ||
      (a.placeKey < b.placeKey ? -1 : a.placeKey > b.placeKey ? 1 : 0),
  );
}
