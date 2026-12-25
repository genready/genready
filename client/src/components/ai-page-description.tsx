import { AI_UNAVAILABLE_TEXT, type AiUnavailable } from '@shared/aiStatus';

interface StoredAiText {
  page_description?: { result?: string } | null;
  ai_status?: { reason?: AiUnavailable } | null;
}

interface AiPageDescriptionProps {
  /** `report.aiPromptResults`: null for a locked or old report. */
  aiPromptResults: unknown;
}

/** The AI description of the page, or one line that says why there is none. */
export function AiPageDescription({ aiPromptResults }: AiPageDescriptionProps) {
  const stored = aiPromptResults as StoredAiText | null | undefined;
  const description = stored?.page_description?.result;
  if (description) {
    return (
      <div className="bg-slate-50 rounded-lg border border-slate-100 p-3 mt-4">
        <p className="text-xs font-medium text-slate-500 mb-1">How AI understands your page</p>
        <p className="text-sm text-slate-700 leading-relaxed">{description}</p>
      </div>
    );
  }

  const reason = stored?.ai_status?.reason;
  const text = reason && AI_UNAVAILABLE_TEXT[reason];
  return text ? <p className="text-sm text-slate-600 mt-4">{text}</p> : null;
}
