/**
 * The one Learn more control. Opens the help drawer for a metric.
 *
 * Renders nothing when no help article exists for the key, so the drawer is
 * never opened onto an empty state. Availability comes from the CMS key list
 * unioned with the local fallback map, which is broader than the old
 * per-component `metricHelpContent[key]` guards it replaces.
 *
 * Two variants because there were two existing treatments, both deliberate:
 * the pill in the report's metric sections, and bare inline links inside
 * content-view-tabs where a pill would break the sentence flow. The inline
 * tone preserves that file's blue/purple coding, where purple marks
 * Deep-Crawler material.
 */
import { HelpCircle } from 'lucide-react';
import { useHelpPanel } from '@/components/ui/help-panel';
import { useHelpAvailability } from '@/hooks/use-help-availability';
import { cn } from '@/lib/utils';

interface LearnMoreProps {
  metricKey: string;
  variant?: 'pill' | 'inline';
  tone?: 'blue' | 'purple';
  className?: string;
}

const PILL_CLASSES =
  'inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-full px-3 py-1.5 mt-3 transition-colors';

const INLINE_TONES = {
  blue: 'text-blue-600 hover:text-blue-800',
  purple: 'text-purple-600 hover:text-purple-800',
} as const;

export function LearnMore({
  metricKey,
  variant = 'pill',
  tone = 'blue',
  className,
}: LearnMoreProps) {
  const { openHelp } = useHelpPanel();
  const { hasHelp } = useHelpAvailability();

  if (!hasHelp(metricKey)) return null;

  const classes =
    variant === 'pill'
      ? cn(PILL_CLASSES, className)
      : cn(
          'inline-flex items-center gap-1 text-xs transition-colors',
          INLINE_TONES[tone],
          className,
        );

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
      title={`Learn more about ${metricKey}`}
      data-testid={`learn-more-${metricKey}`}
    >
      <HelpCircle className="w-3.5 h-3.5" />
      <span>Learn more</span>
    </button>
  );
}
