import { useEffect, useRef } from 'react';

interface StageTiming {
  [key: string]: number;
}

interface DebugTimingData {
  _stageTiming?: StageTiming;
  _analysisStartTime?: number;
  _analysisEndTime?: number;
}

export function useDebugTiming(
  deterministicData: DebugTimingData | null | undefined,
  status: string | undefined,
  jobId: string | undefined
) {
  const lastLoggedStatus = useRef<string | null>(null);
  const lastLoggedTiming = useRef<string | null>(null);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const debugMode = urlParams.get('debug') === 'true';

    if (!debugMode || !deterministicData?._stageTiming || !jobId) {
      return;
    }

    const timing = deterministicData._stageTiming;
    const timingKey = JSON.stringify(timing);

    if (timingKey === lastLoggedTiming.current && status === lastLoggedStatus.current) {
      return;
    }

    lastLoggedTiming.current = timingKey;
    lastLoggedStatus.current = status || null;

    const isComplete = status === 'complete';
    const isFailed = status === 'failed';

    console.group(`%c[Analysis Debug] Job: ${jobId} | Status: ${status}`, 
      isComplete ? 'color: #22c55e; font-weight: bold' : 
      isFailed ? 'color: #ef4444; font-weight: bold' : 
      'color: #3b82f6; font-weight: bold'
    );

    console.log('%cStage Timing Breakdown:', 'font-weight: bold; font-size: 12px');
    
    const sortedStages = Object.entries(timing)
      .filter(([key]) => key !== 'Total Analysis Time')
      .sort((a, b) => b[1] - a[1]);

    const totalTime = timing['Total Analysis Time'] || 
      sortedStages.reduce((sum, [, duration]) => sum + duration, 0);

    console.table(
      sortedStages.reduce((acc, [stage, duration]) => {
        acc[stage] = {
          'Duration (ms)': duration,
          'Percentage': `${((duration / totalTime) * 100).toFixed(1)}%`,
        };
        return acc;
      }, {} as Record<string, { 'Duration (ms)': number; 'Percentage': string }>)
    );

    if (isComplete) {
      console.log(`%cTotal Analysis Time: ${totalTime}ms (${(totalTime / 1000).toFixed(2)}s)`, 
        'color: #22c55e; font-weight: bold; font-size: 14px'
      );

      const slowestStage = sortedStages[0];
      if (slowestStage) {
        console.log(`%cSlowest Stage: ${slowestStage[0]} (${slowestStage[1]}ms - ${((slowestStage[1] / totalTime) * 100).toFixed(1)}%)`,
          'color: #f59e0b; font-weight: bold'
        );
      }
    } else {
      const elapsedTime = Date.now() - (deterministicData._analysisStartTime || Date.now());
      console.log(`%cElapsed Time: ${elapsedTime}ms (${(elapsedTime / 1000).toFixed(2)}s) - Still processing...`, 
        'color: #3b82f6; font-style: italic'
      );
    }

    console.groupEnd();
  }, [deterministicData, status, jobId]);
}

export function isDebugMode(): boolean {
  if (typeof window === 'undefined') return false;
  const urlParams = new URLSearchParams(window.location.search);
  return urlParams.get('debug') === 'true';
}
