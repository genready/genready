import { cn } from '@/lib/utils';

export interface ScoreRangeBarProps {
  /** Current raw value to mark on the bar */
  currentValue: number;
  /** Label to show above the marker (e.g., "19.7%", "3 links") */
  markerLabel: string;
  /** Segments from left to right */
  segments: {
    /** Fraction of the bar this segment occupies (0-1, all must sum to 1) */
    size: number;
    /** Segment color */
    color: 'green' | 'amber' | 'red';
    /** Label to show below this segment (e.g., "0–35%", "35–50%", ">50%") */
    label?: string;
  }[];
  /** Min value of the scale */
  min: number;
  /** Max value of the scale */
  max: number;
  /** If true, the marker is clamped to the bar bounds */
  clamp?: boolean;
}

const segmentColors: Record<string, string> = {
  green: 'bg-emerald-400',
  amber: 'bg-amber-400',
  red: 'bg-red-400',
};

const markerColors: Record<string, string> = {
  green: 'text-emerald-700',
  amber: 'text-amber-700',
  red: 'text-red-700',
};

const triangleColors: Record<string, string> = {
  green: 'border-t-emerald-700',
  amber: 'border-t-amber-700',
  red: 'border-t-red-700',
};

const labelColors: Record<string, string> = {
  green: 'text-emerald-700',
  amber: 'text-amber-600',
  red: 'text-red-600',
};

export function ScoreRangeBar({
  currentValue,
  markerLabel,
  segments,
  min,
  max,
  clamp = true,
}: ScoreRangeBarProps) {
  const range = max - min;
  const rawPosition = range > 0 ? ((currentValue - min) / range) * 100 : 0;
  let position = rawPosition;
  if (clamp) position = Math.max(1, Math.min(99, position));
  // The label moves from left-aligned at the start of the bar, through centered,
  // to right-aligned at the end, so it never sticks out of the bar's width.
  const labelPosition = Math.max(0, Math.min(100, rawPosition));

  // Determine which segment the marker falls in for color
  // Use strict < so values exactly at a boundary (e.g. 8 on a 0–10 scale
  // where green starts at 80%) land in the next segment, not the previous one.
  let cumulativeSize = 0;
  let markerSegmentColor: string = segments[segments.length - 1]?.color ?? 'amber';
  for (const seg of segments) {
    cumulativeSize += seg.size;
    if (position / 100 < cumulativeSize - 0.001) {
      markerSegmentColor = seg.color;
      break;
    }
  }

  const hasLabels = segments.some((s) => s.label);

  return (
    <div className="pt-6 pb-1">
      {/* Bar container with marker */}
      <div className="relative">
        {/* Marker label above the pointer, kept inside the bar's width */}
        <span
          data-part="marker-label"
          className={cn(
            'absolute bottom-full mb-[8px] text-xs font-semibold whitespace-nowrap pointer-events-none',
            markerColors[markerSegmentColor],
          )}
          style={{ left: `${labelPosition}%`, transform: `translateX(-${labelPosition}%)` }}
        >
          {markerLabel}
        </span>
        {/* Pointer triangle on the exact value */}
        <div
          data-part="marker-pointer"
          className={cn(
            'absolute bottom-full mb-0.5 w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[6px] pointer-events-none',
            triangleColors[markerSegmentColor],
          )}
          style={{ left: `${position}%`, transform: 'translateX(-50%)' }}
        />

        {/* Bar */}
        <div className="flex h-2 rounded-full overflow-hidden">
          {segments.map((seg, i) => (
            <div
              key={i}
              className={cn(
                segmentColors[seg.color],
                i === 0 && 'rounded-l-full',
                i === segments.length - 1 && 'rounded-r-full',
              )}
              style={{ width: `${seg.size * 100}%` }}
            />
          ))}
        </div>
      </div>

      {/* Range labels below the bar */}
      {hasLabels && (
        <div className="flex mt-1">
          {segments.map((seg, i) => (
            <div key={i} className="text-center" style={{ width: `${seg.size * 100}%` }}>
              {seg.label && (
                <span className={cn('text-[14px]', labelColors[seg.color])}>{seg.label}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
