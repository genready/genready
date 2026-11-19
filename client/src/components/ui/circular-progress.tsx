import { cn } from '@/lib/utils';
import { m, useSpring, useTransform } from 'framer-motion';
import { useEffect } from 'react';
import { scoreBand, type ScoreBand } from '@shared/scoreBands';

// The ring shows Math.round(percentage), and scoreBand() bands that same
// rounded number, so 84.6 shows "85" in green.
const GRADE_COLOR: Record<ScoreBand, { bg: string; text: string }> = {
  pass: { bg: '#0cce6a', text: 'text-emerald-500' },
  fair: { bg: '#ffa400', text: 'text-amber-500' },
  fail: { bg: '#ff4e43', text: 'text-red-500' },
};

/**
 * The ring colour is derived from `value`, not passed in: 85+ green, 50-84
 * amber, below that red (see strokeColor and getGradeColor below). There is
 * deliberately no `color` prop - one existed for a long time, was accepted by
 * every call site, and was never read, so callers computed a colour that the
 * component then ignored.
 */
interface CircularProgressProps {
  value: number;
  label: string;
  className?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  showLabel?: boolean;
}

const sizeClasses = {
  xs: 'w-12 h-12',
  sm: 'w-16 h-16',
  md: 'w-20 h-20',
  lg: 'w-40 h-40',
  xl: 'w-48 h-48',
};

const sizePx = {
  xs: 48,
  sm: 64,
  md: 80,
  lg: 160,
  xl: 192,
};

const strokeWidths = {
  xs: 6,
  sm: 8,
  md: 10,
  lg: 16,
  xl: 20,
};

export function CircularProgress({
  value,
  label,
  className,
  size = 'md',
  showLabel = true,
}: CircularProgressProps) {
  const percentage = Math.min(100, Math.max(0, value));
  const containerSize = sizePx[size];
  const strokeWidth = strokeWidths[size];
  const radius = (containerSize - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const springValue = useSpring(0, {
    stiffness: 100,
    damping: 20,
    restDelta: 0.001,
  });

  useEffect(() => {
    springValue.set(percentage);
  }, [percentage, springValue]);

  const strokeDashoffset = useTransform(springValue, (latest) => {
    return circumference - (latest / 100) * circumference;
  });

  const strokeColor = useTransform(springValue, (latest) => GRADE_COLOR[scoreBand(latest)].bg);

  const gradeColor = GRADE_COLOR[scoreBand(percentage)];

  return (
    <div
      className={cn('flex flex-col items-center', showLabel && label ? 'space-y-3' : '', className)}
    >
      <div className={cn('relative', sizeClasses[size])}>
        <svg width={containerSize} height={containerSize} className="absolute inset-0">
          <circle
            cx={containerSize / 2}
            cy={containerSize / 2}
            r={radius}
            fill="none"
            stroke="#e2e8f0"
            strokeWidth={strokeWidth}
          />
          <m.circle
            cx={containerSize / 2}
            cy={containerSize / 2}
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            style={{
              strokeDashoffset,
              transformOrigin: 'center',
              transform: 'rotate(-90deg)',
            }}
          />
        </svg>

        <div className="absolute inset-0 flex items-center justify-center">
          <m.span
            className={cn(
              'font-bold',
              size === 'xl'
                ? 'text-3xl'
                : size === 'lg'
                  ? 'text-2xl'
                  : size === 'md'
                    ? 'text-lg'
                    : size === 'sm'
                      ? 'text-base'
                      : 'text-sm',
              gradeColor.text,
            )}
          >
            {Math.round(percentage)}
          </m.span>
        </div>
      </div>
      {showLabel && <span className="text-sm font-medium text-slate-700 text-center">{label}</span>}
    </div>
  );
}
