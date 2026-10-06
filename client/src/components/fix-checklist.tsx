import { useState, useMemo } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { ClipboardCopy, Check, CheckCircle2, Square } from 'lucide-react';
import type { ContentScoreResult } from '@shared/scoring';
import {
  generateContentItems,
  generateCrawlabilityItems,
  SEVERITY_ORDER,
  type ChecklistItem,
} from '@shared/fixChecklist';

// Re-exported so downstream imports (print-fix-checklist-page.tsx) don't
// need to change - the generation logic itself now lives in shared/, this
// component only owns rendering.
export { generateContentItems, generateCrawlabilityItems, SEVERITY_ORDER };
export type { ChecklistItem };

// ── Interfaces ────────────────────────────────────────────────────────────

export interface CrawlabilityReport {
  httpsAnalysis?: { status: string; message?: string };
  robotsAnalysis?: {
    status: string;
    blockedGenerativeAgents?: string[];
  };
  sitemapAnalysis?: {
    status: string;
    isAccessibleAndValid?: boolean;
  };
  wafAnalysis?: {
    status: string;
    blockedUserAgents?: string[];
  };
  ttfbMs?: number;
  aiDirectives?: {
    noai?: boolean;
    noimageai?: boolean;
    noindex?: boolean;
    raw?: string[];
  };
  htmlSizeAnalysis?: {
    bytes?: number;
    domElements?: number;
    status?: string;
  };
  paywallDetection?: {
    detected?: boolean;
    status?: string;
  };
  altTextScore?: number;
  internalLinkScore?: number;
  gate?: {
    triggered?: boolean;
    level?: string | null;
    reason?: string | null;
  };
  overallScore?: number;
}

export interface FixChecklistProps {
  report: any;
  contentScoreData: ContentScoreResult;
  crawlabilityReport: CrawlabilityReport | null;
}

// ── Severity display config ────────────────────────────────────────────────

export const SEVERITY_CONFIG = {
  critical: {
    emoji: '🔴',
    label: 'Critical',
    bg: 'bg-red-50',
    text: 'text-red-700',
    border: 'border-red-200',
  },
  high: {
    emoji: '🟠',
    label: 'High',
    bg: 'bg-orange-50',
    text: 'text-orange-700',
    border: 'border-orange-200',
  },
  medium: {
    emoji: '🟡',
    label: 'Medium',
    bg: 'bg-amber-50',
    text: 'text-amber-700',
    border: 'border-amber-200',
  },
  low: {
    emoji: '🔵',
    label: 'Low',
    bg: 'bg-blue-50',
    text: 'text-blue-700',
    border: 'border-blue-200',
  },
} as const;

// ── Markdown generation ───────────────────────────────────────────────────

/**
 * The checklist as text to paste into an AI coding assistant. It names the
 * exact page and says what to do: with only the domain, an assistant could
 * not tell which page or template the fixes belong to.
 */
export function generateMarkdown(items: ChecklistItem[], domain: string, pageUrl?: string): string {
  const grouped = groupBySeverity(items);
  const lines: string[] = [`## Fix Checklist - ${domain}`, ''];
  if (pageUrl) lines.push(`Page: ${pageUrl}`);
  lines.push(
    'Fix these issues on this page, or in the template that renders it. Text in quotes comes from the page itself.',
    '',
  );

  for (const sev of ['critical', 'high', 'medium', 'low'] as const) {
    const group = grouped[sev];
    if (!group || group.length === 0) continue;
    const cfg = SEVERITY_CONFIG[sev];
    lines.push(`### ${cfg.emoji} ${cfg.label}`);
    for (const item of group) {
      const parts = [item.problem, item.fix].filter(Boolean).join(' → ');
      lines.push(`- [ ] **${item.metric}**: ${parts}`);
    }
    lines.push('');
  }

  return lines.join('\n').trim();
}

function groupBySeverity(items: ChecklistItem[]): Record<string, ChecklistItem[]> {
  const groups: Record<string, ChecklistItem[]> = {};
  for (const item of items) {
    if (!groups[item.severity]) groups[item.severity] = [];
    groups[item.severity].push(item);
  }
  return groups;
}

// ── Component ─────────────────────────────────────────────────────────────

export function FixChecklist({ report, contentScoreData, crawlabilityReport }: FixChecklistProps) {
  const [copied, setCopied] = useState(false);

  const items = useMemo(() => {
    const content = generateContentItems(report, contentScoreData);
    const crawl = generateCrawlabilityItems(report, crawlabilityReport);
    return [...content, ...crawl].sort(
      (a, b) => (SEVERITY_ORDER[a.severity] ?? 99) - (SEVERITY_ORDER[b.severity] ?? 99),
    );
  }, [report, contentScoreData, crawlabilityReport]);

  const grouped = useMemo(() => groupBySeverity(items), [items]);

  const domain = useMemo(() => {
    try {
      return new URL(report?.url || '').hostname;
    } catch {
      return report?.url || 'unknown';
    }
  }, [report?.url]);

  const handleCopy = async () => {
    const md = generateMarkdown(items, domain, report?.url);
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
      const ta = document.createElement('textarea');
      ta.value = md;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (items.length === 0) {
    return (
      <Card className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
        <CardContent className="p-8 md:p-10">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-xl font-semibold text-slate-900">Fix Checklist</h3>
          </div>
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <CheckCircle2 className="w-12 h-12 text-emerald-500 mb-4" />
            <p className="text-lg font-medium text-slate-900 mb-1">Looking great!</p>
            <p className="text-slate-500">
              No significant issues found. Your page is well-optimized for AI readiness.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card
      id="fix-checklist"
      className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden"
    >
      <CardContent className="p-8 md:p-10">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xl font-semibold text-slate-900">Fix Checklist</h3>
          <button
            onClick={handleCopy}
            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg border-2 border-slate-300 hover:border-slate-400 bg-white hover:bg-slate-50 transition-colors text-slate-700 hover:text-slate-900 shadow-sm"
          >
            {copied ? <span className="text-emerald-600">Copied!</span> : <span>Copy</span>}
          </button>
        </div>
        <p className="text-sm text-slate-500 mb-6">
          Copy this checklist and paste it to your AI coding assistant or vibe coding app to fix the
          issues automatically.
        </p>

        <div className="space-y-6">
          {(['critical', 'high', 'medium', 'low'] as const).map((sev) => {
            const group = grouped[sev];
            if (!group || group.length === 0) return null;
            const cfg = SEVERITY_CONFIG[sev];

            return (
              <div key={sev}>
                <div className="inline-flex items-center gap-1.5 mb-3 text-sm font-semibold text-slate-700">
                  <span>{cfg.emoji}</span>
                  <span>{cfg.label}</span>
                  <span className="font-normal text-slate-500">({group.length})</span>
                </div>
                <div className="space-y-1">
                  {group.map((item, idx) => (
                    <div key={`${sev}-${idx}`} className="flex items-start gap-2.5 py-1.5">
                      <Square className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-slate-400" />
                      <p className="text-sm text-slate-700">
                        <span className="font-semibold text-slate-900">{item.metric}</span>
                        {item.problem ? (
                          <>
                            {' - '}
                            {item.problem}
                          </>
                        ) : null}
                        {item.fix ? (
                          <>
                            {item.problem ? ' → ' : ' - '}
                            {item.fix}
                          </>
                        ) : null}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
