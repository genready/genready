import { GapCard } from '@/components/ai-visibility/gap-card';
import { SAMPLE_PLACES } from './sample-visibility';

const nothing = () => undefined;

/**
 * Three cards of the list "Where to add your site". They are inert: a button or a link of an
 * example would lead nowhere. The text next to the example says the same in words.
 */
export function PlacesExample() {
  return (
    <div className="px-4 py-4 sm:px-5" {...{ inert: '' }}>
      <ul className="space-y-3">
        {SAMPLE_PLACES.map((place, i) => (
          <GapCard
            key={place.placeKey}
            place={place}
            num={i + 1}
            blockedBy={null}
            writing={false}
            onMake={nothing}
            onOpen={nothing}
          />
        ))}
      </ul>
    </div>
  );
}
