import { useEffect, useState } from 'react';

interface NextScanCountdownProps {
  /** ISO timestamp of the next reset, or null if not daily-throttled. */
  resetAt: string | null;
  /** Optional prefix text. Defaults to "Next free scan in". */
  prefix?: string;
  /** Optional className for the wrapper. */
  className?: string;
}

function formatRemaining(ms: number): string {
  if (ms <= 0) return 'a moment';
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

/**
 * Live countdown to the next scan unlock time. Re-renders once per minute.
 */
export function NextScanCountdown({
  resetAt,
  prefix = 'Next free scan in',
  className,
}: NextScanCountdownProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!resetAt) return;
    const interval = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(interval);
  }, [resetAt]);

  if (!resetAt) return null;

  const target = new Date(resetAt).getTime();
  const remaining = target - now;

  return (
    <span className={className}>
      {prefix} {formatRemaining(remaining)}
    </span>
  );
}
