import { useMemo } from 'react';
import { usePrintBranding } from '@/print/branding-context';
import type { ContentScoreResult } from '@shared/scoring';
import {
  type ChecklistItem,
  type CrawlabilityReport,
  generateContentItems,
  generateCrawlabilityItems,
  SEVERITY_ORDER,
  SEVERITY_CONFIG,
} from '@/components/fix-checklist';

interface PrintFixChecklistPageProps {
  report: any;
  contentScoreData: ContentScoreResult;
  crawlabilityReport: CrawlabilityReport | null;
}

export function PrintFixChecklistPage({
  report,
  contentScoreData,
  crawlabilityReport,
}: PrintFixChecklistPageProps) {
  const branding = usePrintBranding();
  const items = useMemo(() => {
    const content = generateContentItems(report, contentScoreData);
    const crawl = generateCrawlabilityItems(report, crawlabilityReport);
    return [...content, ...crawl].sort(
      (a, b) => (SEVERITY_ORDER[a.severity] ?? 99) - (SEVERITY_ORDER[b.severity] ?? 99),
    );
  }, [report, contentScoreData, crawlabilityReport]);

  const grouped = useMemo(() => {
    const groups: Record<string, ChecklistItem[]> = {};
    for (const item of items) {
      if (!groups[item.severity]) groups[item.severity] = [];
      groups[item.severity].push(item);
    }
    return groups;
  }, [items]);

  if (items.length === 0) return null;

  const severityDot: Record<string, string> = {
    critical: '#ef4444',
    high: '#f97316',
    medium: '#eab308',
    low: '#3b82f6',
  };

  return (
    <div
      style={{
        pageBreakAfter: 'always',
        breakAfter: 'page',
        // No fixed height: the checklist flows across pages naturally.
        // (minHeight: 100vh overflowed the printable area and left blank pages.)
        padding: '40px 40px 16px',
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        color: '#1e293b',
        position: 'relative',
      }}
    >
      {/* Top decoration line - matches cover page */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: '4px',
          // GenReady's gradient on its own reports; the agency's accent on
          // white-label ones, like the cover rule.
          background:
            branding.variant === 'whitelabel'
              ? branding.accent
              : 'linear-gradient(90deg, #3b82f6, #8b5cf6, #3b82f6)',
        }}
      />

      {/* Header */}
      <div style={{ marginBottom: '32px' }}>
        <h2
          style={{
            fontSize: '28px',
            fontWeight: 700,
            color: '#0f172a',
            margin: '0 0 8px 0',
          }}
        >
          Recommended Fixes
        </h2>
        <p
          style={{
            fontSize: '14px',
            color: '#64748b',
            margin: 0,
          }}
        >
          {items.length} issue{items.length !== 1 ? 's' : ''} found - prioritized by impact on your
          AI readiness score
        </p>
      </div>

      {/* Severity groups */}
      {(['critical', 'high', 'medium', 'low'] as const).map((sev) => {
        const group = grouped[sev];
        if (!group || group.length === 0) return null;
        const cfg = SEVERITY_CONFIG[sev];

        return (
          <div key={sev} style={{ marginBottom: '24px' }}>
            {/* Severity header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginBottom: '10px',
              }}
            >
              <span
                style={{
                  display: 'inline-block',
                  width: '10px',
                  height: '10px',
                  borderRadius: '50%',
                  backgroundColor: severityDot[sev],
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontSize: '15px',
                  fontWeight: 700,
                  color: '#334155',
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                }}
              >
                {cfg.label}
              </span>
              <span
                style={{
                  fontSize: '13px',
                  color: '#94a3b8',
                  fontWeight: 500,
                }}
              >
                ({group.length})
              </span>
            </div>

            {/* Items */}
            {group.map((item, idx) => (
              <div
                key={`${sev}-${idx}`}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                  padding: '7px 0',
                  borderBottom: idx < group.length - 1 ? '1px solid #f1f5f9' : 'none',
                  // If the list is long enough to spill onto a second page,
                  // break between items, never through one.
                  pageBreakInside: 'avoid',
                  breakInside: 'avoid',
                }}
              >
                {/* Checkbox */}
                <span
                  style={{
                    display: 'inline-block',
                    width: '14px',
                    height: '14px',
                    border: '1.5px solid #cbd5e1',
                    borderRadius: '2px',
                    flexShrink: 0,
                    marginTop: '2px',
                  }}
                />
                <div style={{ flex: 1 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'baseline',
                      gap: '6px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '13px',
                        fontWeight: 700,
                        color: '#0f172a',
                      }}
                    >
                      {item.metric}
                    </span>
                    <span
                      style={{
                        fontSize: '11px',
                        color: '#94a3b8',
                        fontWeight: 500,
                        textTransform: 'uppercase',
                        letterSpacing: '0.3px',
                      }}
                    >
                      {item.category}
                    </span>
                  </div>
                  <p
                    style={{
                      fontSize: '12px',
                      color: '#475569',
                      margin: '2px 0 0 0',
                      lineHeight: '1.5',
                    }}
                  >
                    {item.problem}
                  </p>
                  <p
                    style={{
                      fontSize: '12px',
                      color: '#1e40af',
                      margin: '2px 0 0 0',
                      lineHeight: '1.5',
                    }}
                  >
                    → {item.fix}
                  </p>
                </div>
              </div>
            ))}
          </div>
        );
      })}

      {/* No internal footer: the PDF's real header/footer templates carry
          branding and page numbers. A hardcoded one here leaked GenReady
          branding into white-label exports and showed a wrong page number. */}
    </div>
  );
}
