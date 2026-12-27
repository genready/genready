/**
 * The one Learn more control. Opens the help drawer for a metric.
 *
 * Renders nothing when no help article exists for the key, so the drawer is
 * never opened onto an empty state. Availability comes from the CMS key list
 * unioned with the local fallback map, which is broader than the old
 * per-component `metricHelpContent[key]` guards it replaces.
 *
 * Three variants, each for an existing treatment: the pill in the report's
 * metric sections, bare inline links inside content-view-tabs where a pill
 * would break the sentence flow, and an icon-only button for headings that
 * have no room for a label (the Site Health Report hero). The inline tone
 * keeps the two tones of that file, where the neutral one marks Deep-Crawler
 * material.
 */
import { HelpCircle } from 'lucide-react';
import { useHelpPanel } from '@/components/ui/help-panel';
import { useHelpAvailability } from '@/hooks/use-help-availability';
import { cn } from '@/lib/utils';

interface LearnMoreProps {
  metricKey: string;
  variant?: 'pill' | 'inline' | 'icon';
  tone?: 'blue' | 'neutral';
  className?: string;
  /** Icon variant only: overrides the default title / aria-label. */
  label?: string;
}

const PILL_CLASSES =
  'inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-full px-3 py-1.5 mt-3 transition-colors';

const ICON_CLASSES =
  'inline-flex items-center justify-center h-7 w-7 rounded-full text-slate-400 hover:text-blue-600 hover:bg-blue-50 border border-transparent hover:border-blue-200 transition-colors align-middle';

const INLINE_TONES = {
  blue: 'text-blue-600 hover:text-blue-800',
  neutral: 'text-slate-700 hover:text-slate-900',
} as const;

export function LearnMore({
  metricKey,
  variant = 'pill',
  tone = 'blue',
  className,
  label,
}: LearnMoreProps) {
  const { openHelp } = useHelpPanel();
  const { hasHelp } = useHelpAvailability();

  if (!hasHelp(metricKey)) return null;

  const title = label ?? `Learn more about ${metricKey}`;
  const classes =
    variant === 'pill'
      ? cn(PILL_CLASSES, className)
      : variant === 'icon'
        ? cn(ICON_CLASSES, className)
        : cn('inline-flex items-center gap-1 transition-colors', INLINE_TONES[tone], className);

  return (
    <button
      type="button"
      onClick={(e) => {
        // These controls sit inside expandable regions whose parent is a
        // toggle. Without this, opening help also collapses the card.
        e.stopPropagation();
        openHelp(metricKey);
      }}
      className={classes}
      title={title}
      aria-label={variant === 'icon' ? title : undefined}
      data-testid={`learn-more-${metricKey}`}
    >
      <HelpCircle className={variant === 'icon' ? 'w-[18px] h-[18px]' : 'w-3.5 h-3.5'} />
      {variant !== 'icon' && <span>Learn more</span>}
    </button>
  );
}
