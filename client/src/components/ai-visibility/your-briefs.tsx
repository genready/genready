/**
 * "Your plans": the open, done and closed plans (briefs) of the site. A plan stays here
 * when its place leaves the list of the week, so a done plan and its Prove stay reachable.
 */
import type { BriefSummary } from '@shared/aiGapTypes';
import { COPY } from '@/lib/ai-visibility';
import { actionLabels, placeName } from '@/lib/gap-places';
import { bodyText, divider, quietText, secondaryButton, strongText } from './ui';

export function YourBriefs({
  briefs,
  onOpen,
}: {
  briefs: BriefSummary[];
  onOpen: (brief: BriefSummary) => void;
}) {
  if (briefs.length === 0) return null;
  return (
    <section aria-labelledby="aiv-briefs-heading" className={`mt-6 border-t pt-5 ${divider}`}>
      <h3 id="aiv-briefs-heading" className={`font-semibold ${strongText}`}>
        {COPY.yourBriefsTitle}
      </h3>
      <ul role="list" className="mt-2 list-none p-0">
        {briefs.map((brief) => (
          <li
            key={brief.id}
            className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t py-3 first:border-t-0 ${divider}`}
          >
            <div className="min-w-0 flex-1">
              <p className={`break-words text-sm font-medium ${strongText}`}>{placeName(brief)}</p>
              <p className={`text-sm ${quietText}`}>
                <span className={bodyText}>{COPY.kindLabel[brief.kind]}</span>
                {' · '}
                <span>{COPY.briefStatus[brief.status]}</span>
              </p>
            </div>
            <button type="button" onClick={() => onOpen(brief)} className={secondaryButton}>
              {actionLabels(brief.kind, brief.host).open}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
