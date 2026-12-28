/**
 * What a pull request gets blocked for.
 *
 * The whole value of a CI check is that people trust it. A check that fails on
 * a judgement call ("this reads like AI wrote it") teaches a team to add
 * `continue-on-error` and stop reading it, and then it catches nothing at all.
 *
 * So the gate is deliberately narrow: only findings a machine can prove, only
 * the severities worth stopping a merge for, and by default only the ones that
 * were confirmed fixed and came back. Everything else is reported, never
 * blocking.
 *
 * Plain ESM with no dependencies, so the published Action needs no bundler and
 * no install step.
 */

/** Severities worth stopping a merge for. Anything below is informational. */
const BLOCKING_SEVERITIES = new Set(['critical', 'high']);

/**
 * Only deterministic findings can block. A heuristic or judgement rule can be
 * wrong about a page, and being wrong here costs a team its trust in the check.
 */
function canBlock(finding) {
  return (
    finding.determinism === 'deterministic' &&
    BLOCKING_SEVERITIES.has(String(finding.severity).toLowerCase())
  );
}

/**
 * `regressed` (the default): only fixes that were confirmed and then broke
 * again. This is the strongest signal there is - somebody proved it worked and
 * this change undid it - and it cannot fire on a repo's first run.
 *
 * `high`: any deterministic high or critical finding, whether or not it was
 * ever fixed. Stricter, and a reasonable choice once a site is clean.
 *
 * `never`: report only.
 */
export function selectBlocking(findings, failOn = 'regressed') {
  if (failOn === 'never') return [];
  const candidates = (findings ?? []).filter(canBlock);

  if (failOn === 'high') return candidates;
  return candidates.filter((f) => f.state?.status === 'regressed');
}

/**
 * True when it is not known whether a finding that could block came back. That
 * is no proof that nothing came back.
 *
 * A page was scanned just now. Each finding then has a state, and "verified"
 * (confirmed fixed) is the state from before the scan: the comparison with the
 * earlier scans did not run. A site analysis is older. A later check can have
 * verified a finding, and a new rule can add one without a state.
 */
export function cameBackUnknown(findings, isSite = false) {
  const candidates = findings.filter(canBlock);
  if (isSite) return candidates.length > 0 && !findings.some((f) => f.state);
  return candidates.some((f) => !f.state || f.state.status === 'verified');
}

export const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** The first version of a self-hosted copy that this check can rely on. */
const MIN_VERSION = '0.1.3';

/** One day more than a week, so that a weekly analysis has time to end. */
const MAX_AGE_DAYS = 8;

function siteLimits({ analyzedAt, failedPages, completedPages, blockedRun }, now) {
  const gaps = [];
  const notes = [];

  const time = Date.parse(analyzedAt ?? '');
  if (Number.isNaN(time)) {
    gaps.push(
      `GenReady did not say how old the site analysis is. A self-hosted copy needs version ${MIN_VERSION} or later.`,
    );
  } else {
    const analysis = `Site analysis of ${new Date(time).toISOString().slice(0, 10)}`;
    if (now - time > MAX_AGE_DAYS * 86_400_000) {
      gaps.push(`${analysis}, which is older than ${MAX_AGE_DAYS} days. Start a new one.`);
    } else {
      notes.push(`${analysis}.`);
    }
  }

  if (completedPages === 0) gaps.push('No page of the site could be read.');
  else if (failedPages > 0) {
    notes.push(`${count(failedPages, 'page')} could not be read. They are not in this result.`);
  }
  if (blockedRun) {
    notes.push(
      `The newest site analysis could not scan the site: ${blockedRun.error} This result is from an earlier one.`,
    );
  }
  return { gaps, notes };
}

/**
 * What a result does not cover. `gaps` are parts that were not checked, so the
 * result is no "all is well". `notes` are only to know.
 *
 * @param {Record<string, any>} data
 * @param {{ isSite: boolean, failOn: string, now?: number }} input
 * @returns {{ gaps: string[], notes: string[] }}
 */
export function limitsOf(data, { isSite, failOn, now = Date.now() }) {
  const { gaps, notes } = isSite ? siteLimits(data, now) : { gaps: [], notes: [] };
  if (data.accessUnverified || data.scores?.details?.robots_txt?.accessUnverified) {
    gaps.push(
      'GenReady could not check robots.txt, so it does not know if AI crawlers may read the site.',
    );
  }
  if (failOn !== 'high' && cameBackUnknown(data.findings, isSite)) {
    gaps.push(
      'GenReady found high or critical problems, but not whether they were fixed before and came back. Run the check again.',
    );
  }
  return { gaps, notes };
}

export const OLD_SERVER = `This self-hosted copy of GenReady is older than ${MIN_VERSION} and can show the result of the scan before. Update the copy.`;

const NO_BREAK = '&#8203;';

function short(value, maxLength) {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 3)}...` : text;
}

/**
 * Text from the API or the scanned page, as plain text in markdown and in a
 * table cell. The invisible character keeps @name from notifying a person, and
 * #1 from linking to an issue.
 */
function cell(value, maxLength = 120) {
  return short(value, maxLength)
    .replace(/&/g, '&amp;')
    .replace(/[\\`*_[\]<>|~]/g, '\\$&')
    .replace(/[@#]/g, `$&${NO_BREAK}`);
}

/** The same in backticks, where GitHub reads no markdown. A table still ends a cell at a pipe. */
function code(value, maxLength) {
  const text = short(value, maxLength).replace(/`/g, "'").replace(/\|/g, '\\|');
  return text && `\`${text}\``;
}

function firstUrl(finding) {
  const urls = finding.scope?.urls;
  return Array.isArray(urls) && urls.length > 0 ? urls[0] : '';
}

/** The verdict when nothing blocks and everything was checked. */
function passed(findings, failOn) {
  if (findings.length === 0) {
    return ['### ✅ GenReady: no findings', '', 'The scan found nothing to report.'];
  }
  const total = `${count(findings.length, 'finding')} to look at`;
  if (failOn === 'never') {
    return [`### ℹ️ GenReady: ${count(findings.length, 'finding')}, report only`, '', `${total}.`];
  }
  return [
    '### ✅ GenReady: nothing blocking',
    '',
    `${total}, none of them ${failOn === 'high' ? 'a machine-checkable problem at high or critical severity' : 'a regression a machine can prove'}.`,
  ];
}

function blocked(blocking, failOn) {
  return [
    `### ❌ GenReady: ${count(blocking.length, 'blocking problem')}`,
    '',
    failOn === 'regressed'
      ? 'These were confirmed fixed before and are failing again.'
      : 'These are machine-checkable problems at high or critical severity.',
    '',
    '| Severity | Problem | Rule | Page |',
    '| --- | --- | --- | --- |',
    ...blocking.map(
      (f) =>
        `| ${cell(f.severity, 12)} | ${cell(f.metric, 60)} | ${code(f.ruleId, 60)} | ${code(firstUrl(f), 80)} |`,
    ),
  ];
}

/** With `never`, a problem that came back does not block. It must still be seen. */
function cameBackLine(findings) {
  const cameBack = selectBlocking(findings, 'regressed').length;
  if (cameBack === 0) return [];
  return [
    '',
    `⚠️ ${cameBack} of them ${cameBack === 1 ? 'was' : 'were'} fixed before and came back. This check only reports, so it does not fail the job.`,
  ];
}

/**
 * The comment and the job summary, which are the same markdown. It states the
 * verdict first, because that is the only line most people read.
 *
 * `notChecked` is the reason why there is no result at all. For `gaps` and
 * `notes`, see limitsOf.
 *
 * @param {{ findings?: object[], blocking?: object[], url?: string, reportUrl?: string, failOn?: string, notChecked?: string, gaps?: string[], notes?: string[] }} input
 * @returns {string}
 */
export function summarize({
  findings,
  blocking = [],
  url,
  reportUrl,
  failOn = 'regressed',
  notChecked,
  gaps = [],
  notes = [],
}) {
  const lines = [];

  if (notChecked || !Array.isArray(findings)) {
    lines.push(
      '### ⚠️ GenReady: not checked',
      '',
      cell(notChecked || 'The answer has no list of findings.', 1000),
    );
  } else if (blocking.length > 0) {
    lines.push(...blocked(blocking, failOn));
  } else if (gaps.length > 0) {
    lines.push('### ⚠️ GenReady: a part was not checked');
    if (findings.length > 0) lines.push('', `${count(findings.length, 'finding')} to look at.`);
  } else {
    lines.push(...passed(findings, failOn));
  }

  if (failOn === 'never') lines.push(...cameBackLine(findings));
  for (const gap of gaps) lines.push('', `Not checked: ${cell(gap, 1000)}`);
  for (const note of notes) lines.push('', cell(note, 1000));

  const advisory = (findings ?? []).filter((f) => !blocking.includes(f));
  if (advisory.length > 0) {
    const label = blocking.length > 0 ? 'more, not blocking' : 'not blocking';
    lines.push('', `<details><summary>${advisory.length} ${label}</summary>`, '');
    for (const f of advisory.slice(0, 25)) {
      lines.push(`- **${cell(f.severity, 12)}** ${cell(f.metric, 60)} (${code(f.ruleId, 60)})`);
    }
    if (advisory.length > 25) lines.push(`- ...and ${advisory.length - 25} more`);
    lines.push('', '</details>');
  }

  lines.push('', '---', '');
  if (url) lines.push(`Checked ${code(url, 200)}`);
  if (reportUrl) lines.push(`[Full report](${reportUrl})`);
  lines.push('', '<sub>Posted by the GenReady AI readiness check.</sub>');

  return lines.join('\n');
}

/** Marker so an update replaces our previous comment instead of piling up. */
export const COMMENT_MARKER = '<!-- genready-verify-action -->';
