import { scoreBand } from '@shared/scoreBands';
import { ScoreBadge } from '@/components/score-badge';

const SITE = { score: 72, change: 6 } as const;
const SECTIONS = [
  { name: 'Blog', pages: 100, score: 88, change: 4 },
  { name: 'Docs', pages: 92, score: 71, change: 9 },
  { name: 'Product', pages: 56, score: 43, change: -3 },
] as const;
const PAGES = SECTIONS.reduce((sum, section) => sum + section.pages, 0);

const BAR = { pass: 'bg-emerald-600', fair: 'bg-amber-500', fail: 'bg-red-600' } as const;

function Change({ points }: { points: number }) {
  return (
    <span
      className={`shrink-0 text-sm font-medium tabular-nums ${points > 0 ? 'text-emerald-700' : 'text-red-700'}`}
    >
      {points > 0 ? 'Up' : 'Down'} {Math.abs(points)}
    </span>
  );
}

/** A site scan with example numbers: one score for the site, and one for each section. */
export function SiteScoreExample() {
  return (
    <div className="px-5 py-5 sm:px-6">
      <div className="flex items-center gap-5">
        <p className="whitespace-nowrap text-5xl font-bold tabular-nums tracking-tight text-slate-900">
          {SITE.score}
          <span className="text-lg font-medium text-slate-500"> / 100</span>
        </p>
        <div>
          <h3 className="font-semibold text-slate-900">Site score</h3>
          <p className="text-sm text-slate-600">
            {`${PAGES} pages in ${SECTIONS.length} sections, up ${SITE.change} since the last scan`}
          </p>
        </div>
      </div>
      <ul className="mt-5 divide-y divide-slate-200 border-t border-slate-200">
        {SECTIONS.map(({ name, pages, score, change }) => (
          <li key={name} className="flex items-center gap-3 py-3 sm:gap-4">
            <span className="w-20 shrink-0">
              <span className="block font-medium text-slate-900">{name}</span>
              <span className="block text-sm text-slate-500">{pages} pages</span>
            </span>
            <span aria-hidden className="h-2 min-w-0 flex-1 rounded-full bg-slate-100">
              <span
                className={`block h-full rounded-full ${BAR[scoreBand(score)]}`}
                style={{ width: `${score}%` }}
              />
            </span>
            <ScoreBadge value={score} />
            <span className="w-16 text-right">
              <Change points={change} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
