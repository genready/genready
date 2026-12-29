/**
 * The shared classes of the AI visibility and AI bot sections. Public pages use
 * them too, so this file imports only what every page has.
 */
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** For a `<button>` or a link in the look of `Button`. A link also needs `data-button`. */
export const primaryButton = buttonVariants({ size: 'sm', className: 'shrink-0' });
export const secondaryButton = buttonVariants({
  variant: 'outline',
  size: 'sm',
  // A link would be blue without a text color of its own.
  className: 'shrink-0 text-foreground',
});

export const strongText = 'text-slate-900 dark:text-slate-50';
export const bodyText = 'text-slate-600 dark:text-slate-300';
export const quietText = 'text-slate-500 dark:text-slate-400';
export const divider = 'border-slate-100 dark:border-slate-700';
export const errorText = 'text-sm text-red-700 dark:text-red-300';

export const linkClass =
  'rounded break-words text-blue-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400';

export const amberButton = cn(
  secondaryButton,
  'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 hover:text-amber-900',
);

/** Named and cited have the same colors in the engine rows and in the chart. */
export const seriesColors =
  '[--aiv-named:#1a73e8] [--aiv-cited:#00796b] [--aiv-fix:#e8710a] [--aiv-change:#64748b] dark:[--aiv-named:#4f8ff0] dark:[--aiv-cited:#14a08d] dark:[--aiv-change:#94a3b8]';
