import { Card, CardContent } from '@/components/ui/card';
import { CheckCircle, Loader2, Globe, Code, Zap } from 'lucide-react';
import { m, AnimatePresence } from 'framer-motion';
import { useState, useEffect, useRef } from 'react';
import type { AnalysisReport } from '@shared/schemas/reports';
import { QueuePlace } from './queue-place';

/** Sent by GET /api/report/:jobId/status while the scan waits in line. */
interface QueueInfo {
  position: number;
  estimatedStartSeconds: number;
  /** The owner's plan starts before free scans. */
  priority?: boolean;
  /** Scans that run at the same time on the server. */
  scanners?: number;
}

interface ProgressTrackerProps {
  report: AnalysisReport & { queue?: QueueInfo };
  /** Signed-in users can leave the page: the report shows on the dashboard. */
  signedIn?: boolean;
}

const getStepStyles = (isComplete: boolean, isActive: boolean, color: string) => {
  if (isComplete) return 'bg-emerald-500 shadow-lg shadow-emerald-500/30';
  if (isActive) return `bg-gradient-to-br ${color} shadow-lg`;
  return 'bg-slate-100 border-2 border-slate-200';
};

type Step = {
  id: string;
  title: string;
  description: string;
  icon: React.ElementType;
  color: string;
  activeStatuses: string[];
  completeStatuses: string[];
};

const STEPS: Step[] = [
  {
    id: 'fetching',
    title: 'Fetching & Rendering',
    description: 'Downloading page and processing JavaScript',
    icon: Globe,
    color: 'from-sky-400 to-sky-600 shadow-sky-500/30',
    activeStatuses: ['fetching', 'rendering'],
    completeStatuses: ['processing', 'analyzing', 'analyzing_ai', 'complete'],
  },
  {
    id: 'processing',
    title: 'Deterministic Analysis',
    description: 'Parsing technical signals and structure',
    icon: Code,
    color: 'from-blue-400 to-blue-600 shadow-blue-500/30',
    activeStatuses: ['processing', 'analyzing'],
    completeStatuses: ['analyzing_ai', 'complete'],
  },
  {
    id: 'analyzing_ai',
    title: 'AI Analysis',
    description: 'Content quality and optimization assessment',
    icon: Zap,
    color: 'from-violet-400 to-violet-600 shadow-violet-500/30',
    activeStatuses: ['analyzing_ai'],
    completeStatuses: ['complete'],
  },
];

export function ProgressTracker({ report, signedIn = false }: ProgressTrackerProps) {
  const [elapsedTime, setElapsedTime] = useState(0);
  const startTimeRef = useRef<number>(Date.now());
  const prevStatusRef = useRef<string | null>(null);

  const status = report.status ?? 'fetching';
  const currentStage = (report as any).currentStage as string | null | undefined;
  const fromCache = !!((report as any).finalScores as Record<string, any> | null)?._fromCache;
  const queue = status === 'queued' ? report.queue : undefined;

  // Reset elapsed timer whenever the status step changes
  useEffect(() => {
    if (prevStatusRef.current !== status) {
      startTimeRef.current = Date.now();
      setElapsedTime(0);
      prevStatusRef.current = status;
    }
  }, [status]);

  // Tick the elapsed time counter
  useEffect(() => {
    if (status === 'complete') return;
    const timer = setInterval(() => {
      setElapsedTime(Math.floor((Date.now() - startTimeRef.current) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [status]);

  const formatTime = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);

  const completedCount = STEPS.filter((s) => s.completeStatuses.includes(status)).length;
  const percentage = Math.round((completedCount / STEPS.length) * 100);

  return (
    <div className="max-w-2xl w-full mx-auto">
      <Card className="overflow-hidden border-0 shadow-xl shadow-slate-200/50 bg-white rounded-2xl">
        <CardContent className="p-8 md:p-10">
          {/* Header: the place in line while queued, the progress after */}
          {queue ? (
            <QueuePlace
              position={queue.position}
              estimatedStartSeconds={queue.estimatedStartSeconds}
              priority={queue.priority === true}
              scanners={queue.scanners}
              signedIn={signedIn}
            />
          ) : (
            <div className="text-center mb-10">
              <m.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.5 }}
                className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-gradient-to-br from-blue-500 to-violet-600 mb-4 shadow-lg shadow-blue-500/30"
              >
                <Loader2 className="w-8 h-8 text-white animate-spin" />
              </m.div>
              <h2 className="text-xl font-semibold text-slate-900 mb-1">Analyzing Your Website</h2>
              <p className="text-slate-500 text-sm">{percentage}% complete</p>
            </div>
          )}

          {/* Steps */}
          <div className="relative">
            {STEPS.map((step, index) => {
              const Icon = step.icon;
              const isComplete = step.completeStatuses.includes(status);
              const isActive = step.activeStatuses.includes(status);
              const isLast = index === STEPS.length - 1;
              const stepStyles = getStepStyles(isComplete, isActive, step.color);

              return (
                <div key={step.id} className="relative">
                  <div className="flex items-start gap-5">
                    {/* Icon + connector line */}
                    <div className="relative flex flex-col items-center">
                      <m.div
                        initial={{ scale: 0.8, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ delay: index * 0.1, duration: 0.3 }}
                        className={`relative z-10 w-12 h-12 rounded-xl flex items-center justify-center transition-all duration-500 ease-out ${stepStyles}`}
                      >
                        {isComplete ? (
                          <CheckCircle className="w-6 h-6 text-white" />
                        ) : isActive ? (
                          <Loader2 className="w-6 h-6 text-white animate-spin" />
                        ) : (
                          <Icon className="w-5 h-5 text-slate-400" />
                        )}

                        {isActive && (
                          <m.div
                            className="absolute inset-0 rounded-xl"
                            animate={{
                              boxShadow: [
                                '0 0 0 0 rgba(99, 102, 241, 0.4)',
                                '0 0 0 12px rgba(99, 102, 241, 0)',
                              ],
                            }}
                            transition={{ duration: 1.5, repeat: Infinity, ease: 'easeOut' }}
                          />
                        )}
                      </m.div>

                      {!isLast && (
                        <div className="relative w-0.5 h-16 bg-slate-200 my-2 rounded-full overflow-hidden">
                          <m.div
                            className="absolute top-0 left-0 w-full bg-gradient-to-b from-emerald-500 to-emerald-400 rounded-full"
                            initial={{ height: 0 }}
                            animate={{ height: isComplete ? '100%' : isActive ? '50%' : '0%' }}
                            transition={{ duration: 0.5, ease: 'easeOut' }}
                          />
                        </div>
                      )}
                    </div>

                    {/* Step text */}
                    <m.div
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: index * 0.1 + 0.1, duration: 0.3 }}
                      className="flex-1 pt-2 pb-4"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <h3
                          className={`font-semibold transition-colors duration-300 ${
                            isComplete || isActive ? 'text-slate-900' : 'text-slate-400'
                          }`}
                        >
                          {step.title}
                        </h3>
                        <span
                          className={`text-xs font-medium px-2.5 py-1 rounded-full transition-all duration-300 ${
                            isComplete
                              ? 'bg-emerald-100 text-emerald-700'
                              : isActive
                                ? 'bg-blue-100 text-blue-700'
                                : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          {isComplete ? 'Complete' : isActive ? 'In Progress' : 'Pending'}
                        </span>
                      </div>

                      <div className="min-h-[2.5rem]">
                        {isActive ? (
                          <div className="space-y-1">
                            <AnimatePresence mode="wait">
                              <m.p
                                key={currentStage ?? status}
                                initial={{ opacity: 0, y: 5 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -5 }}
                                transition={{ duration: 0.2 }}
                                className="text-sm text-blue-600 font-medium"
                              >
                                {currentStage ?? step.description}
                              </m.p>
                            </AnimatePresence>
                            <p className="text-xs text-slate-400">
                              Running for {formatTime(elapsedTime)}
                            </p>
                          </div>
                        ) : (
                          <p
                            className={`text-sm transition-colors duration-300 ${
                              isComplete ? 'text-slate-500' : 'text-slate-400'
                            }`}
                          >
                            {step.description}
                          </p>
                        )}
                      </div>
                    </m.div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Footer - cache hit banner or default hint */}
          <m.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5, duration: 0.4 }}
            className="mt-8 pt-6 border-t border-slate-100"
          >
            {fromCache ? (
              <div className="flex items-center justify-center gap-2 text-sm text-emerald-700 bg-emerald-50 rounded-xl px-4 py-2.5">
                <CheckCircle className="w-4 h-4 flex-shrink-0" />
                <span>Page unchanged - served from cache instantly</span>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-2 text-sm text-slate-500">
                <div className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                <span>This usually takes up to 30 seconds</span>
              </div>
            )}
          </m.div>
        </CardContent>
      </Card>
    </div>
  );
}
