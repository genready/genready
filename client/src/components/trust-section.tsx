import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';

const isPrerendered =
  typeof document !== 'undefined' && !!document.querySelector('meta[name="x-prerendered"]');

const RESEARCH_SOURCES = [
  { name: 'BrightEdge', url: 'https://www.brightedge.com' },
  { name: 'Semrush', url: 'https://www.semrush.com' },
  { name: 'Seer Interactive', url: 'https://www.seerinteractive.com' },
  { name: 'Gartner', url: 'https://www.gartner.com' },
];

function formatCount(n: number): string {
  if (n >= 1000) return `${Math.floor(n / 100) * 100}+`;
  if (n >= 100) return `${Math.floor(n / 10) * 10}+`;
  return `${n}`;
}

function formatTime(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return `${mins}m ${secs}s`;
}

interface Stats {
  totalScans: number;
  avgScanTime: number;
}

export function TrustSection() {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    fetch('/api/stats')
      .then((r) => r.json())
      .then((data) => setStats({ totalScans: data.totalScans ?? 0, avgScanTime: data.avgScanTime ?? 3.8 }))
      .catch(() => {});
  }, []);

  return (
    <section className="py-12 md:py-16 bg-white border-b border-slate-100">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={isPrerendered ? false : { opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
        >
          {/* Stats row */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 md:gap-8 mb-10">
            {/* Total scans */}
            {stats != null && stats.totalScans > 0 && (
              <div className="text-center">
                <p className="text-2xl md:text-3xl font-bold text-slate-900">
                  {formatCount(stats.totalScans)}
                </p>
                <p className="text-sm text-slate-500 mt-1">Pages analyzed</p>
              </div>
            )}

            {/* Checks per scan */}
            <div className="text-center">
              <p className="text-2xl md:text-3xl font-bold text-slate-900">23</p>
              <p className="text-sm text-slate-500 mt-1">Checks per scan</p>
            </div>

            {/* Content metrics */}
            <div className="text-center">
              <p className="text-2xl md:text-3xl font-bold text-slate-900">12</p>
              <p className="text-sm text-slate-500 mt-1">Content metrics</p>
            </div>

            {/* Avg scan time */}
            <div className="text-center">
              <p className="text-2xl md:text-3xl font-bold text-slate-900">
                {stats ? formatTime(stats.avgScanTime) : '3.8s'}
              </p>
              <p className="text-sm text-slate-500 mt-1">Avg. analysis time</p>
            </div>
          </div>

          {/* Research sources */}
          <div className="text-center">
            <p className="text-xs text-slate-400 uppercase tracking-wide font-medium mb-4">
              Our methodology is based on research from
            </p>
            <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
              {RESEARCH_SOURCES.map((source) => (
                <a
                  key={source.name}
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm font-medium text-slate-400 hover:text-slate-600 transition-colors"
                >
                  {source.name}
                </a>
              ))}
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
