import { m, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Link } from 'wouter';
import { Zap } from 'lucide-react';

/**
 * Lanes drawn when the status has no `scanners` count (a server from before
 * the field). The server sends MAX_CONCURRENT_JOBS, which .env can change.
 */
const DEFAULT_SCANNERS = 3;
/**
 * The most lanes drawn. The production host (2 CPUs, 7.7 GB) runs 3 scans
 * and 4 at most, so more lanes would suggest capacity it does not have.
 * The caption still names the real count.
 */
const MAX_LANES = 4;
/** The most waiting pages drawn in the line. The rest show as a count. */
const MAX_MARKS = 8;

export interface QueuePlaceProps {
  position: number;
  estimatedStartSeconds: number;
  signedIn: boolean;
  /** The owner's plan has priority in the queue: say so. */
  priority?: boolean;
  /** Scans that run at the same time, from the server. */
  scanners?: number;
}

/** A whole number of 1 or more, or DEFAULT_SCANNERS for a missing or bad value. */
export function scannerCount(scanners: number | undefined): number {
  if (typeof scanners !== 'number' || !Number.isFinite(scanners) || scanners < 1) {
    return DEFAULT_SCANNERS;
  }
  return Math.floor(scanners);
}

export function formatWait(seconds: number): string {
  if (seconds < 60) return `about ${Math.max(1, Math.round(seconds))} s`;
  return `about ${Math.round(seconds / 60)} min`;
}

/** A small page shape: the unit that waits in line. */
function PageMark({ you = false }: { you?: boolean }) {
  return (
    <span
      className={
        you
          ? 'relative block w-7 h-9 rounded bg-blue-600 ring-4 ring-blue-600/15'
          : 'relative block w-6 h-8 rounded bg-slate-300'
      }
    >
      <span
        className={`absolute top-0 right-0 w-2 h-2 rounded-bl-[3px] rounded-tr ${
          you ? 'bg-blue-300' : 'bg-slate-200'
        }`}
      />
    </span>
  );
}

function ScannerLane({ index, still }: { index: number; still: boolean }) {
  return (
    <div data-lane className="relative h-2.5 rounded-full bg-slate-200/70 overflow-hidden">
      <m.div
        className="absolute inset-y-0 left-0 w-1/3 rounded-full bg-gradient-to-r from-blue-400 to-violet-500"
        initial={{ x: still ? '100%' : '-100%' }}
        animate={still ? { x: '100%' } : { x: ['-100%', '300%'] }}
        transition={
          still
            ? { duration: 0 }
            : { duration: 2.4, repeat: Infinity, ease: 'easeInOut', delay: index * 0.7 }
        }
      />
    </div>
  );
}

/**
 * The place of a queued scan: the pages ahead of it, the busy scanners it
 * waits for, and when it starts. Shown only while the status is `queued`.
 */
export function QueuePlace({
  position,
  estimatedStartSeconds,
  signedIn,
  priority = false,
  scanners,
}: QueuePlaceProps) {
  const count = scannerCount(scanners);
  const lanes = Math.min(MAX_LANES, count);
  const still = useReducedMotion() ?? false;
  const ahead = Math.max(0, position - 1);
  const drawn = Math.min(ahead, MAX_MARKS);
  const hidden = ahead - drawn;
  const headline = ahead === 0 ? 'Your scan is next.' : `You are number ${position} in line.`;

  return (
    <section aria-labelledby="queue-place-heading" className="mb-10">
      <div className="text-center mb-7">
        <h2
          id="queue-place-heading"
          className="text-2xl font-semibold text-slate-900 tracking-tight text-balance"
        >
          {headline}
        </h2>
        <p className="mt-1 text-slate-600" aria-live="polite">
          It starts in {formatWait(estimatedStartSeconds)}.
        </p>
        {priority && (
          <p
            data-priority
            className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-sm font-medium text-blue-800"
          >
            <Zap aria-hidden className="w-3.5 h-3.5" />
            Priority queue: your plan starts before free scans
          </p>
        )}
      </div>

      <figure className="rounded-xl bg-slate-50 px-5 py-5 sm:px-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-5 sm:gap-6">
          {/* The line: the front of the line is on the right, next to the scanners. */}
          <ol
            aria-label={`${ahead} ${ahead === 1 ? 'scan' : 'scans'} ahead of yours`}
            className="flex items-end gap-2 sm:flex-1 sm:justify-end"
          >
            <li data-you className="flex flex-col items-center gap-1.5 mr-1">
              <PageMark you />
              <span className="text-xs font-medium text-blue-700 leading-none">You</span>
            </li>
            <AnimatePresence initial={false}>
              {Array.from({ length: drawn }, (_, i) => (
                <m.li
                  key={i}
                  data-ahead
                  className="pb-[1.375rem]"
                  exit={still ? { opacity: 0 } : { opacity: 0, x: 12 }}
                  transition={{ duration: 0.3 }}
                >
                  <PageMark />
                </m.li>
              ))}
            </AnimatePresence>
            {hidden > 0 && (
              <li className="pb-[1.375rem] pl-1 text-sm font-medium text-slate-500 tabular-nums">
                +{hidden}
              </li>
            )}
          </ol>

          <div className="sm:w-48">
            <div className="space-y-2">
              {Array.from({ length: lanes }, (_, i) => (
                <ScannerLane key={i} index={i} still={still} />
              ))}
            </div>
            <figcaption className="mt-2 text-xs text-slate-500">
              {count === 1 ? 'The scanner is busy.' : `All ${count} scanners are busy.`}
            </figcaption>
          </div>
        </div>
      </figure>

      <p className="mt-4 text-sm text-slate-500 text-center">
        {signedIn ? (
          <>
            You can leave this page. The report appears on your{' '}
            <Link
              href="/dashboard"
              className="font-medium text-blue-700 underline underline-offset-2 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-sm"
            >
              dashboard
            </Link>{' '}
            when it is done.
          </>
        ) : (
          'Keep this page open. The scan starts on its own.'
        )}
      </p>
    </section>
  );
}
