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
      <div className="rounded-lg border border-slate-100 bg-slate-50 p-4">
        <h3 className="mb-1 text-sm font-semibold text-slate-900">How AI understands your page</h3>
        <p className="text-sm text-slate-700 leading-relaxed">{description}</p>
      </div>
    );
  }

  const reason = stored?.ai_status?.reason;
  const text = reason && AI_UNAVAILABLE_TEXT[reason];
  return text ? <p className="text-sm text-slate-600">{text}</p> : null;
}
