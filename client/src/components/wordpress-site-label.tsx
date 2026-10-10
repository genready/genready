import { Badge } from '@/components/ui/badge';
import { formatRelativeTime } from '@/lib/relative-time';
import type { Domain } from '@/lib/api-domains';

type Props = Pick<Domain, 'connectedVia' | 'pluginVersion' | 'lastSeenAt'>;

/** Badge and subtitle for a site connected through the WordPress plugin. */
export function WordPressBadge({ connectedVia }: Pick<Props, 'connectedVia'>) {
  if (connectedVia !== 'wordpress') return null;
  return (
    <Badge variant="secondary" className="ml-2 align-middle" data-testid="wordpress-badge">
      WordPress
    </Badge>
  );
}

export function WordPressSubtitle({ connectedVia, pluginVersion, lastSeenAt }: Props) {
  if (connectedVia !== 'wordpress') return null;
  const parts = [pluginVersion ? `Plugin ${pluginVersion}` : 'Plugin'];
  const seen = formatRelativeTime(lastSeenAt);
  if (seen) parts.push(`last seen ${seen}`);
  return (
    <div className="text-xs text-gray-500 mt-0.5" data-testid="wordpress-subtitle">
      {parts.join(' · ')}
    </div>
  );
}
