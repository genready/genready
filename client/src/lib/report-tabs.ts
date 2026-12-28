/** The parts of a page report. Each one has its own address: `?tab=`. */
export type ReportTab =
  'summary' | 'fixes' | 'content' | 'crawlability' | 'agent-readiness' | 'ai-view' | 'history';

export const REPORT_TABS: readonly { id: ReportTab; label: string }[] = [
  { id: 'summary', label: 'Summary' },
  { id: 'fixes', label: 'Fixes' },
  { id: 'content', label: 'Content' },
  { id: 'crawlability', label: 'Crawlability' },
  { id: 'agent-readiness', label: 'Agent readiness' },
  { id: 'ai-view', label: 'What AI reads' },
  { id: 'history', label: 'History' },
];

/** The tab in the query of an address. Summary when it is unknown or missing. */
export function reportTabFrom(search: string): ReportTab {
  const asked = new URLSearchParams(search).get('tab');
  return REPORT_TABS.find(({ id }) => id === asked)?.id ?? 'summary';
}

/**
 * The address of a tab. Summary has no `tab`. The rest of the query stays as it
 * is written: to parse it and write it again would change an encoded value.
 */
export function withReportTab(path: string, search: string, tab: ReportTab): string {
  const others = search
    .replace(/^\?/, '')
    .split('&')
    .filter((pair) => pair !== '' && !/^tab(=|$)/.test(pair));
  const query = [...others, ...(tab === 'summary' ? [] : [`tab=${tab}`])].join('&');
  return query ? `${path}?${query}` : path;
}
