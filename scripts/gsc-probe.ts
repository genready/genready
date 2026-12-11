/**
 * One-off spike: check what the Search Console API accepts for the
 * `generativeAi` scope before the real client is written.
 *
 * Usage:
 *   GSC_ACCESS_TOKEN=... GSC_SITE_URL=sc-domain:genready.ai npx tsx scripts/gsc-probe.ts
 *
 * Runs 4 searchAnalytics queries over the 28 days that end 3 days before today
 * (UTC), with type "web" and scope "generativeAi":
 *   (a) no dimensions
 *   (b) dimensions: ["date"]
 *   (c) dimensions: ["page"]
 *   (d) no dimensions, page filter with includingRegex
 *
 * Prints the label, HTTP status, row count and first row of each (or the error
 * body, truncated). The access token is never printed.
 */

const token = process.env.GSC_ACCESS_TOKEN;
const siteUrl = process.env.GSC_SITE_URL;

if (!token || !siteUrl) {
  console.error('GSC_ACCESS_TOKEN and GSC_SITE_URL must both be set.');
  process.exit(1);
}

const DAY_MS = 24 * 60 * 60 * 1000;

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

const now = Date.now();
const endDate = isoDate(new Date(now - 3 * DAY_MS));
const startDate = isoDate(new Date(now - (3 + 27) * DAY_MS));

/** Host of the property: strips `sc-domain:`, the scheme, `www.` and any path. */
function hostOf(site: string): string {
  return site
    .replace(/^sc-domain:/, '')
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const pageRegex = `^https?://(www\\.)?${escapeRegex(hostOf(siteUrl))}/`;

const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;

const base = { startDate, endDate, type: 'web', scope: 'generativeAi' };

const probes: Array<{ label: string; body: Record<string, unknown> }> = [
  { label: '(a) no dimensions', body: { ...base } },
  { label: '(b) dimensions: date', body: { ...base, dimensions: ['date'] } },
  { label: '(c) dimensions: page', body: { ...base, dimensions: ['page'] } },
  {
    label: '(d) page includingRegex, no dimensions',
    body: {
      ...base,
      dimensionFilterGroups: [
        {
          filters: [{ dimension: 'page', operator: 'includingRegex', expression: pageRegex }],
        },
      ],
    },
  },
];

async function run(label: string, body: Record<string, unknown>): Promise<void> {
  console.log(`\n${label}`);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      console.log(`  status: ${res.status}`);
      console.log(`  error: ${text.slice(0, 500)}`);
      return;
    }
    const json = JSON.parse(text) as { rows?: unknown[] };
    const rows = json.rows ?? [];
    console.log(`  status: ${res.status}`);
    console.log(`  rows: ${rows.length}`);
    console.log(`  first row: ${rows.length ? JSON.stringify(rows[0]) : '(none)'}`);
  } catch (err) {
    console.log(`  request failed: ${String(err).slice(0, 500)}`);
  }
}

async function main(): Promise<void> {
  console.log(`site: ${siteUrl}`);
  console.log(`range: ${startDate} to ${endDate}`);
  console.log(`regex: ${pageRegex}`);
  for (const p of probes) {
    await run(p.label, p.body);
  }
}

main();
