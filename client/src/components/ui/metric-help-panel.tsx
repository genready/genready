import { X, ExternalLink } from "lucide-react";
import { metricHelpContent } from "@/lib/metric-help";

interface MetricHelpPanelProps {
  isOpen: boolean;
  onClose: () => void;
  metricKey: string | null;
}

export function MetricHelpPanel({ isOpen, onClose, metricKey }: MetricHelpPanelProps) {
  const help = metricKey ? metricHelpContent[metricKey] : null;

  return (
    <>
      {/* Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/20 z-40 transition-opacity"
          onClick={onClose}
          aria-hidden
        />
      )}

      {/* Panel */}
      <div
        className={`fixed top-0 right-0 h-full w-full sm:w-96 max-w-full bg-white shadow-2xl z-50 flex flex-col
          transform transition-transform duration-300 ease-in-out
          ${isOpen ? 'translate-x-0' : 'translate-x-full'}`}
        role="dialog"
        aria-modal="true"
        aria-label={help?.title || 'Metric Help'}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 flex-shrink-0">
          <h2 className="text-sm font-semibold text-slate-900 truncate pr-3">{help?.title || 'Help'}</h2>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-slate-200 transition-colors text-slate-500 flex-shrink-0"
            aria-label="Close help panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-5">
          {help ? (
            <div className="space-y-4">
              <p className="text-sm text-slate-600 font-medium">{help.description}</p>
              <p className="text-sm text-slate-700 leading-relaxed">{help.details}</p>
            </div>
          ) : (
            <p className="text-sm text-slate-400">No help content available.</p>
          )}
        </div>

        {/* Footer with article link */}
        {help?.helpSlug && (
          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex-shrink-0">
            <a
              href={`/help/${help.helpSlug}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800 font-medium"
            >
              <ExternalLink className="w-3 h-3" />
              Read full article →
            </a>
          </div>
        )}
      </div>
    </>
  );
}
