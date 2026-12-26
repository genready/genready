/**
 * AI access map, llms.txt coverage, agent standards, and schema consistency -
 * the four site-wide checks computed in server/services/siteChecks/.
 *
 * `checks` is null on runs stored before the site-checks migration; that is
 * not an error, so it gets an explanatory line rather than an empty table.
 */
import { isCheckError, NO_ROBOTS_TXT, robotsBlocks, type SiteChecks } from '@shared/siteChecks';
import { mdCoverageSummary } from '@shared/content/markdownForAgents';
import { usePrintBranding } from '../branding-context';

interface PrintSiteChecksProps {
  checks: SiteChecks | null;
}

const STATUS_LABEL: Record<string, string> = {
  pass: 'Pass',
  warn: 'Warn',
  fail: 'Fail',
  info: 'Info',
  error: 'Error',
  skipped: 'Skipped',
};

const STATUS_COLOR: Record<string, string> = {
  pass: '#10b981',
  warn: '#f59e0b',
  fail: '#ef4444',
  info: '#64748b',
  error: '#94a3b8',
  skipped: '#94a3b8',
};

interface CheckRow {
  label: string;
  status: string;
  finding: string;
}

export function buildRows(checks: SiteChecks): CheckRow[] {
  const rows: CheckRow[] = [];

  const firewallPages = checks.aiAccess.firewallBlockedPages ?? 0;
  const firewallNote =
    firewallPages > 0
      ? ` A firewall also blocked AI crawlers on ${firewallPages} page${firewallPages === 1 ? '' : 's'}.`
      : '';
  if (isCheckError(checks.aiAccess)) {
    const what = firewallPages > 0 ? 'The robots.txt check' : 'This check';
    rows.push({
      label: 'AI access',
      status: 'error',
      finding: `${what} did not complete for this run.${firewallNote}`,
    });
  } else {
    const a = checks.aiAccess;
    const { search, training } = robotsBlocks(a);
    const pages = (n: number) => `${n} page${n === 1 ? '' : 's'}`;
    const finding =
      search.bots.length > 0
        ? `robots.txt blocks ${pages(search.pages)} from at least one AI search bot.`
        : training.bots.length > 0
          ? `robots.txt lets every AI search bot in. It keeps AI training crawlers out of ${pages(training.pages)}, which is a choice of the site owner.`
          : a.robotsFound
            ? 'robots.txt permits every AI crawler checked.'
            : NO_ROBOTS_TXT;
    // An old run stored "fail" for a block of training crawlers only.
    const choice = training.bots.length > 0 && search.bots.length === 0 && firewallPages === 0;
    rows.push({
      label: 'AI access',
      status: choice ? 'info' : a.status,
      finding: finding + firewallNote,
    });
  }

  if (isCheckError(checks.llmsTxt)) {
    rows.push({
      label: 'llms.txt',
      status: 'error',
      finding: 'This check did not complete for this run.',
    });
  } else {
    const l = checks.llmsTxt;
    const finding = !l.present
      ? 'No llms.txt file found.'
      : `llms.txt lists ${l.listedCount} page${l.listedCount === 1 ? '' : 's'}, ${l.matchedCount} confirmed live.${l.topPagesMissing.length > 0 ? ` ${l.topPagesMissing.length} top page(s) missing.` : ''}`;
    rows.push({ label: 'llms.txt', status: l.status, finding });
  }

  if (isCheckError(checks.schemaConsistency)) {
    rows.push({
      label: 'Schema consistency',
      status: 'error',
      finding: 'This check did not complete for this run.',
    });
  } else {
    const s = checks.schemaConsistency;
    const finding =
      s.gaps.length === 0
        ? 'Schema markup is consistent across page types.'
        : `${s.gaps.length} page type${s.gaps.length === 1 ? ' has' : 's have'} inconsistent schema markup.`;
    rows.push({ label: 'Schema consistency', status: s.status, finding });
  }

  if (isCheckError(checks.agentStandards)) {
    rows.push({
      label: 'Agent standards',
      status: 'error',
      finding: 'This check did not complete for this run.',
    });
  } else {
    const s = checks.agentStandards;
    rows.push({
      label: 'Agent standards',
      status: s.status,
      finding: `${s.detectedCount} of ${s.totalCount} agent standards detected.`,
    });

    const markdown = s.standards.find((e) => e.key === 'markdownNegotiation');
    if (markdown?.coverage) {
      const c = markdown.coverage;
      const pages = c.failingPages.map((p) => p.url).join(', ');
      const hidden = c.failingPagesTotal - c.failingPages.length;
      const clean = c.servedPages > 0 && c.failingPagesTotal === 0 && c.varyMissingTotal === 0;
      rows.push({
        label: markdown.label,
        status: clean ? 'pass' : 'warn',
        finding: [
          ...mdCoverageSummary(c),
          markdown.fix,
          pages ? `Pages: ${pages}${hidden > 0 ? ` and ${hidden} more` : ''}.` : '',
        ]
          .filter(Boolean)
          .join(' '),
      });
    }
  }

  return rows;
}

export function PrintSiteChecks({ checks }: PrintSiteChecksProps) {
  const branding = usePrintBranding();

  return (
    <section className="print-section-break print-avoid-break" style={{ padding: '40px' }}>
      <h2 style={{ fontSize: '22px', fontWeight: 700, color: '#0f172a', margin: '0 0 8px 0' }}>
        Site checks
      </h2>
      <div
        style={{ height: '3px', width: '48px', background: branding.accent, marginBottom: '24px' }}
      />

      {checks === null ? (
        <p style={{ fontSize: '14px', color: '#64748b' }}>
          Site checks were not available for this run.
        </p>
      ) : (
        <table style={{ width: '100%', fontSize: '13px', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: `2px solid ${branding.accent}`, textAlign: 'left' }}>
              <th style={{ padding: '8px 8px 8px 0', color: '#334155', fontWeight: 600 }}>Check</th>
              <th style={{ padding: '8px', color: '#334155', fontWeight: 600 }}>Status</th>
              <th style={{ padding: '8px 0 8px 8px', color: '#334155', fontWeight: 600 }}>
                Finding
              </th>
            </tr>
          </thead>
          <tbody>
            {buildRows(checks).map((row) => (
              <tr key={row.label} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: '8px 8px 8px 0', color: '#1e293b', fontWeight: 600 }}>
                  {row.label}
                </td>
                <td style={{ padding: '8px', color: STATUS_COLOR[row.status] ?? '#1e293b' }}>
                  {STATUS_LABEL[row.status] ?? row.status}
                </td>
                <td style={{ padding: '8px 0 8px 8px', color: '#334155' }}>{row.finding}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
