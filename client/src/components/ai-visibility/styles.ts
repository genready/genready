/** The shared classes of the AI visibility and AI bot sections. No import here: public pages use them too. */
const buttonBase =
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900 disabled:cursor-not-allowed disabled:opacity-50';

export const primaryButton = `${buttonBase} max-md:min-h-11 bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800`;
export const secondaryButton = `${buttonBase} border border-slate-300 text-slate-700 hover:border-slate-400 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700`;

export const strongText = 'text-slate-900 dark:text-slate-50';
export const bodyText = 'text-slate-600 dark:text-slate-300';
export const quietText = 'text-slate-500 dark:text-slate-400';
export const divider = 'border-slate-100 dark:border-slate-700';
export const errorText = 'text-sm text-red-700 dark:text-red-300';

export const linkClass =
  'rounded break-words text-blue-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400';

export const amberButton =
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm font-medium text-amber-900 transition-colors hover:bg-amber-100 hover:text-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100 dark:hover:bg-amber-900 dark:hover:text-amber-100 dark:focus-visible:ring-offset-slate-900';
