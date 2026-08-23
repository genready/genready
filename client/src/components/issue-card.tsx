import { useState } from 'react';
import { Link } from 'wouter';
import type { AggregatedIssue } from '../lib/api-domains';
import {
  formatAffectedCount,
  hasEvidenceLine,
  formatEvidenceLine,
  formatRescanLabel,
  formatExamplesHeading,
} from '../lib/issue-impact-format';

interface Props {
  issue: AggregatedIssue;
  onRescan?: (urls: string[]) => void;
  rescanPending?: boolean;
}

const SEVERITY_STYLES: Record<AggregatedIssue['maxSeverity'], string> = {
  critical: 'bg-red-100 text-red-700 border-red-200',
  high: 'bg-orange-100 text-orange-700 border-orange-200',
  medium: 'bg-amber-100 text-amber-700 border-amber-200',
  low: 'bg-gray-100 text-gray-700 border-gray-200',
};

const CATEGORY_STYLES: Record<AggregatedIssue['category'], string> = {
  content: 'bg-blue-50 text-blue-700 border-blue-200',
  crawlability: 'bg-purple-50 text-purple-700 border-purple-200',
};

export function IssueCard({ issue, onRescan, rescanPending }: Props) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden">
      <button
        onClick={() => setExpanded((e) => !e)}
        className="w-full flex items-center justify-between p-4 text-left hover:bg-gray-50 transition-colors"
      >
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <span className="font-semibold text-gray-800">{issue.metric}</span>
            <span
              className={`text-xs px-2 py-0.5 rounded border ${CATEGORY_STYLES[issue.category]}`}
            >
              {issue.category}
            </span>
            <span
              className={`text-xs px-2 py-0.5 rounded border ${SEVERITY_STYLES[issue.maxSeverity]}`}
            >
              {issue.maxSeverity}
            </span>
          </div>
          <div className="text-sm text-gray-600">
            {formatAffectedCount(issue.affectedPageCount, issue.confidence)}
          </div>
          {hasEvidenceLine(issue.bySection) && (
            <div className="text-xs text-gray-500 mt-0.5">
              {formatEvidenceLine(issue.bySection, issue.confidence)}
            </div>
          )}
          <div className="text-sm text-gray-500 mt-1 truncate">{issue.commonFix}</div>
        </div>
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="currentColor"
          className={`flex-shrink-0 text-gray-400 ml-2 transition-transform ${expanded ? 'rotate-180' : ''}`}
        >
          <path d="M3.7 5.7a1 1 0 0 1 1.4 0L8 8.6l2.9-2.9a1 1 0 0 1 1.4 1.4l-3.6 3.6a1 1 0 0 1-1.4 0L3.7 7.1a1 1 0 0 1 0-1.4z" />
        </svg>
      </button>
      {expanded && (
        <div className="border-t border-gray-100 bg-gray-50">
          <div className="px-4 py-3 border-b border-gray-100 bg-white flex items-start justify-between gap-3">
            <div className="text-sm text-gray-700 flex-1 min-w-0">
              <div className="font-medium text-gray-800 mb-1">How to fix</div>
              <div className="text-gray-600">{issue.commonFix}</div>
            </div>
            {onRescan && (
              <button
                className="px-3 py-1.5 text-xs font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                disabled={rescanPending}
                onClick={(e) => {
                  e.stopPropagation();
                  onRescan(issue.examplePages.map((p) => p.url));
                }}
              >
                {rescanPending ? 'Starting…' : formatRescanLabel(issue.examplePages.length)}
              </button>
            )}
          </div>
          {issue.examplePages.length > 0 && (
            <div className="px-4 pt-2 text-xs font-medium text-gray-500">
              {formatExamplesHeading(issue.examplePages.length)}
            </div>
          )}
          <div className="divide-y divide-gray-100">
            {issue.examplePages.map((p) => {
              let pathname: string;
              try {
                pathname = new URL(p.url).pathname;
              } catch {
                pathname = p.url;
              }
              const reportHref = `/report/${p.reportId}`;
              return (
                <Link
                  key={p.reportId}
                  href={reportHref}
                  className="block px-4 py-2 text-sm hover:bg-white transition-colors"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate text-blue-700">{pathname}</span>
                    <span
                      className={`text-xs px-1.5 py-0.5 rounded border flex-shrink-0 ${SEVERITY_STYLES[p.severity]}`}
                    >
                      {p.severity}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
