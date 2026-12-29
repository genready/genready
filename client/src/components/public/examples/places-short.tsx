import { plural } from '@shared/numberText';
import { CARD_COPY } from '@/lib/ai-visibility-basics';
import { placeName } from '@/lib/gap-places';
import { SAMPLE_PLACES } from './sample-visibility';

/** The list "Where to add your site" in one line for each place: where, what to do, and why. */
export function PlacesShortExample() {
  return (
    <div className="px-5 py-5 sm:px-6">
      <h3 className="text-lg font-semibold text-slate-900">{CARD_COPY.gapsTitle}</h3>
      <ul className="mt-4 divide-y divide-slate-200 border-t border-slate-200">
        {SAMPLE_PLACES.map((place) => (
          <li key={place.placeKey} className="py-4">
            <p className="break-words font-semibold text-slate-900">{placeName(place)}</p>
            <p className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 text-sm text-slate-600">
              <span>{CARD_COPY.kindLabel[place.kind]}</span>
              <span className="tabular-nums">
                Cited in {plural(place.answers, 'answer', 'answers')}
              </span>
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
