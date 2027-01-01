import type { JSX } from 'react';

export type Who = 'people' | 'all';

const CHOICES: { who: Who; label: string; text: string }[] = [
  {
    who: 'people',
    label: 'Real users',
    text: 'Without our own accounts and browsers, test browsers and crawlers.',
  },
  {
    who: 'all',
    label: 'Everyone',
    text: 'With our own accounts and browsers, test browsers and crawlers.',
  },
];

/** The address with the choice, for the server (server/services/realUsers.ts). */
export const withWho = (address: string, who: Who): string =>
  `${address}${address.includes('?') ? '&' : '?'}who=${who}`;

/** The choice of the analytics page, for a part that has the switch. */
export interface WhoChoice {
  who: Who;
  onWhoChange: (who: Who) => void;
}

interface TrafficSwitchProps {
  who: Who;
  onChange: (who: Who) => void;
}

/** Chooses whose accounts and scans the numbers below it have. All tabs share one choice. */
export function TrafficSwitch({ who, onChange }: TrafficSwitchProps): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div
        role="group"
        aria-label="Whose numbers"
        className="flex rounded-md border bg-white p-0.5"
      >
        {CHOICES.map((choice) => (
          <button
            key={choice.who}
            type="button"
            onClick={() => onChange(choice.who)}
            className={`rounded px-3 py-1 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
              choice.who === who ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
            aria-pressed={choice.who === who}
          >
            {choice.label}
          </button>
        ))}
      </div>
      <p className="text-sm text-slate-500">{CHOICES.find((c) => c.who === who)?.text}</p>
    </div>
  );
}
