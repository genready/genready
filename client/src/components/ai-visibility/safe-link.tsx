import type { ReactNode } from 'react';
import { safeHttpUrl, urlLabel } from '@/lib/ai-visibility-basics';
import { linkClass } from './styles';

/**
 * A URL from our data or from an AI engine. A link only for http and https,
 * else plain text. The text is the host and the path, never the raw href.
 */
export function SafeLink({
  url,
  label,
  children,
}: {
  url: string;
  /** A bare address to show in place of the default label. It may break anywhere. */
  label?: string;
  children?: ReactNode;
}) {
  const href = safeHttpUrl(url);
  // A title breaks at words. A bare address has no spaces, so it may break anywhere.
  const wrap = children === undefined ? ' [overflow-wrap:anywhere]' : '';
  if (!href) return <span className={`break-words${wrap}`}>{children ?? label ?? url}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={`${linkClass}${wrap}`}
    >
      {children ?? label ?? urlLabel(href)}
    </a>
  );
}
