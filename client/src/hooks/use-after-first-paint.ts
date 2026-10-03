import { startTransition, useEffect, useState } from 'react';

/**
 * False until the browser has painted once with `active` true, then true.
 *
 * Lets a big page paint its top first and render the rest right after: the
 * flip happens in a timeout queued from an animation frame (so after that
 * frame's paint), inside a transition, which React renders in small slices
 * instead of one long task.
 */
export function useAfterFirstPaint(active: boolean): boolean {
  const [painted, setPainted] = useState(false);

  useEffect(() => {
    if (!active || painted) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => startTransition(() => setPainted(true)), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [active, painted]);

  return painted;
}
