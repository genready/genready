import { seriesColors } from '@/components/ai-visibility/styles';
import { ENGINE_LABELS, formatPct, sampleLine } from '@/lib/ai-visibility-basics';
import { SAMPLE_WEEK } from './sample-visibility';

const ENGINES = [...SAMPLE_WEEK.engines].sort((a, b) => (b.citedPct ?? 0) - (a.citedPct ?? 0));

/** One number for the reader: how often each AI engine cites the site. */
export function CitedExample() {
  return (
    <div className={`px-5 py-5 sm:px-6 ${seriesColors}`}>
      <p className="text-2xl font-semibold leading-tight text-slate-900">
        Cited in {formatPct(SAMPLE_WEEK.citedPct)} of AI answers
      </p>
      <p className="mt-1 text-slate-600">{sampleLine(SAMPLE_WEEK)}</p>
      <table className="mt-5 w-full table-fixed">
        <caption className="sr-only">How often each AI engine cites the site</caption>
        <tbody>
          {ENGINES.map(({ engine, citedPct }) => (
            <tr key={engine} className="border-t border-slate-200">
              <th scope="row" className="py-3 pr-4 text-left font-normal text-slate-700">
                {ENGINE_LABELS[engine]}
              </th>
              <td className="py-3">
                <div className="flex items-center gap-3">
                  <span className="w-10 font-semibold tabular-nums text-slate-900">
                    {formatPct(citedPct)}
                  </span>
                  <span aria-hidden className="h-2 min-w-0 flex-1 rounded-full bg-slate-100">
                    <span
                      className="block h-full rounded-full bg-[var(--aiv-cited)]"
                      style={{ width: `${citedPct ?? 0}%` }}
                    />
                  </span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
