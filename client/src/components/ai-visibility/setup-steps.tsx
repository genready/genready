/**
 * The step bar of the prompt dialog: Prompts, Brand, Country. A step that the
 * user reached is a button. The current step and the steps ahead are not.
 */

interface SetupStepsProps {
  labels: readonly string[];
  step: number;
  /** The last step the user may open from the bar. */
  reached: number;
  onGo: (step: number) => void;
}

const circleBase =
  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums';
const circle = {
  done: `${circleBase} bg-primary text-white`,
  current: `${circleBase} border-2 border-blue-600 bg-white text-blue-700 dark:bg-slate-900 dark:text-blue-300`,
  todo: `${circleBase} border border-slate-300 text-slate-500 dark:border-slate-600 dark:text-slate-400`,
} as const;

export function SetupSteps({ labels, step, reached, onGo }: SetupStepsProps) {
  return (
    <ol aria-label="Setup steps" className="mt-4 flex items-center gap-2 text-sm">
      {labels.map((label, i) => {
        const state = i < step ? 'done' : i === step ? 'current' : 'todo';
        const content = (
          <>
            <span aria-hidden className={circle[state]}>
              {i + 1}
            </span>
            <span
              className={
                state === 'current'
                  ? 'font-semibold text-slate-900 dark:text-white'
                  : // A phone has room for one label: the other ones stay for screen readers.
                    'sr-only text-slate-600 sm:not-sr-only dark:text-slate-300'
              }
            >
              {label}
            </span>
          </>
        );
        return (
          <li
            key={label}
            aria-current={state === 'current' ? 'step' : undefined}
            className="flex min-w-0 flex-1 items-center gap-2 last:flex-none"
          >
            {i <= reached && state !== 'current' ? (
              <button
                type="button"
                aria-label={label}
                onClick={() => onGo(i)}
                className="flex items-center gap-2 rounded-md py-1 pr-1 max-md:min-h-11 max-md:min-w-11 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {content}
              </button>
            ) : (
              <span className="flex items-center gap-2 py-1">{content}</span>
            )}
            {i < labels.length - 1 && (
              <span
                aria-hidden
                className={`h-0.5 min-w-[1rem] flex-1 rounded-full ${
                  i < step ? 'bg-primary' : 'bg-slate-200 dark:bg-slate-700'
                }`}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
