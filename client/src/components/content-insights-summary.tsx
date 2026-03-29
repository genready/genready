import { Card, CardContent } from "@/components/ui/card";
import { BarChart3, Info } from "lucide-react";

interface IssueSummary {
  type: string;
  count: number;
  description: string;
  impact: 'high' | 'medium' | 'low';
}

interface PageSummary {
  verdict: string;
  topIssues: IssueSummary[];
  quickWins: string[];
  pageTypeNote: string;
  stats: {
    totalSentences: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    topFillerWords: string[];
    avgClaimScore: number;
    sentencesWithNoEntities: number;
    sentencesWithHedging: number;
    sentencesOverLength: number;
  };
}

interface ContentInsightsSummaryProps {
  pageSummary: PageSummary | null;
  pageType: string;
}

const impactIcons: Record<string, string> = {
  high: '🔴',
  medium: '🟡',
  low: '⚪',
};

export function ContentInsightsSummary({ pageSummary }: ContentInsightsSummaryProps) {
  if (!pageSummary) return null;

  return (
    <Card className="mb-6 border border-slate-200 rounded-xl overflow-hidden shadow-sm">
      <CardContent className="p-6">
        <div className="flex items-center gap-2 mb-4">
          <BarChart3 className="w-5 h-5 text-blue-600" />
          <h4 className="text-base font-semibold text-slate-900">Content Analysis</h4>
        </div>

        {/* Verdict */}
        <p className="text-sm text-slate-700 leading-relaxed mb-5">
          {pageSummary.verdict}
        </p>

        {/* Top Issues - always visible */}
        {pageSummary.topIssues.length > 0 && (
          <div className="mb-5">
            <h5 className="text-sm font-medium text-slate-800 mb-2">Top Issues</h5>
            <div className="space-y-1.5">
              {pageSummary.topIssues.map((issue, i) => (
                <div key={i} className="flex items-start gap-2 text-sm">
                  <span className="shrink-0">{impactIcons[issue.impact]}</span>
                  <span className="text-slate-700">
                    <span className="font-medium">{issue.count} sentences:</span>{' '}
                    {issue.description}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Quick Wins - always visible */}
        {pageSummary.quickWins.length > 0 && (
          <div className="mb-4">
            <h5 className="text-sm font-medium text-slate-800 mb-2">Quick Wins</h5>
            <ol className="space-y-1.5 list-decimal list-inside">
              {pageSummary.quickWins.map((win, i) => (
                <li key={i} className="text-sm text-slate-700">{win}</li>
              ))}
            </ol>
          </div>
        )}

        {/* Page Type Note */}
        {pageSummary.pageTypeNote && (
          <div className="flex items-start gap-2 text-xs text-slate-500 bg-slate-50 rounded-lg p-3">
            <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-400" />
            <span>{pageSummary.pageTypeNote}</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
