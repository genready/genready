/**
 * "Your briefs": the open, done and closed briefs of the site. A brief stays here when
 * its place leaves the list of the week, so a done brief and its Prove stay reachable.
 */
import type { BriefSummary } from '@shared/aiGapTypes';
import { COPY, urlLabel } from '@/lib/ai-visibility';
import { bodyText, divider, quietText, secondaryButton, strongText } from './ui';

const HOST_PREFIX = 'host:';

function nameOf(brief: BriefSummary): string {
  if (brief.title) return brief.title;
  return brief.placeKey.startsWith(HOST_PREFIX) ? brief.host : urlLabel(brief.placeKey);
}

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
              <p className={`break-words text-sm font-medium ${strongText}`}>{nameOf(brief)}</p>
              <p className={`text-sm ${quietText}`}>
                <span className={bodyText}>{COPY.kindLabel[brief.kind]}</span>
                {' · '}
                <span>{COPY.briefStatus[brief.status]}</span>
              </p>
            </div>
            <button type="button" onClick={() => onOpen(brief)} className={secondaryButton}>
              {COPY.viewBrief}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
