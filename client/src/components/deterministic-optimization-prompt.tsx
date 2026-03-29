import { useState } from "react";
import { ClipboardCopy, Check, ChevronDown, ChevronRight, Lock } from "lucide-react";
import { buildOptimizationPrompt } from "@/lib/optimization-prompt-builder";

interface IssueSummary {
  type: string;
  count: number;
  description: string;
  impact: 'high' | 'medium' | 'low';
}

interface SentenceData {
  text: string;
  class: 'high' | 'medium' | 'low';
  suggestion?: string;
}

interface DeterministicOptimizationPromptProps {
  readabilityMarkdown: string | null;
  sentences: SentenceData[] | null;
  pageType: string;
  highPct: number;
  mediumPct: number;
  lowPct: number;
  issues: IssueSummary[];
  userPlan: string | null;
  isAdmin?: boolean;
}

export function DeterministicOptimizationPrompt({
  readabilityMarkdown,
  sentences,
  pageType,
  highPct,
  mediumPct,
  lowPct,
  issues,
  userPlan,
  isAdmin,
}: DeterministicOptimizationPromptProps) {
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [generatedPrompt, setGeneratedPrompt] = useState<string | null>(null);

  if (!readabilityMarkdown || !sentences || sentences.length === 0) return null;

  const isPaid = isAdmin || (userPlan && userPlan !== 'free');

  const handleCopy = async () => {
    const prompt = generatedPrompt || buildOptimizationPrompt(
      readabilityMarkdown,
      sentences,
      pageType,
      { highPct, mediumPct, lowPct },
      issues
    );
    if (!generatedPrompt) setGeneratedPrompt(prompt);

    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  if (!isPaid) {
    return (
      <div className="mt-4 flex items-center gap-2 text-xs text-slate-400">
        <Lock className="w-3 h-3" />
        <span>Optimization prompt available on paid plans</span>
      </div>
    );
  }

  return (
    <div className="mt-4">
      <div className="flex items-center gap-2">
        <button
          onClick={handleCopy}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-all cursor-pointer ${
            copied
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300 hover:text-blue-700'
          }`}
        >
          {copied ? (
            <><Check className="w-3 h-3" /> Copied</>
          ) : (
            <><ClipboardCopy className="w-3 h-3" /> Copy Optimization Prompt</>
          )}
        </button>
        {generatedPrompt && (
          <button
            onClick={() => setShowPreview(v => !v)}
            className="inline-flex items-center gap-0.5 text-xs text-slate-600 hover:text-slate-800 transition-colors cursor-pointer"
          >
            {showPreview ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            Preview
          </button>
        )}
      </div>
      {showPreview && generatedPrompt && (
        <textarea
          readOnly
          value={generatedPrompt}
          className="mt-2 w-full h-40 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 font-mono resize-y"
        />
      )}
    </div>
  );
}
