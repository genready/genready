import { motion } from 'framer-motion';

const isPrerendered =
  typeof document !== 'undefined' && !!document.querySelector('meta[name="x-prerendered"]');

const RESEARCH_SOURCES = [
  { name: 'BrightEdge', url: 'https://www.brightedge.com' },
  { name: 'Semrush', url: 'https://www.semrush.com' },
  { name: 'Seer Interactive', url: 'https://www.seerinteractive.com' },
  { name: 'Gartner', url: 'https://www.gartner.com' },
];

const STATS = [
  { value: '11', label: 'Crawlability checks' },
  { value: '12', label: 'Content metrics' },
  { value: '8', label: 'Agent standards' },
];

export function TrustSection() {
  return (
    <section className="py-12 md:py-16 bg-gradient-to-br from-slate-50 via-white to-blue-50/30">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={isPrerendered ? false : { opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
        >
          {/* Stats row */}
          <div className="grid grid-cols-3 gap-6 md:gap-8 mb-10">
            {STATS.map((stat) => (
              <div key={stat.label} className="text-center">
                <p className="text-2xl md:text-3xl font-bold text-slate-900">{stat.value}</p>
                <p className="text-sm text-slate-500 mt-1">{stat.label}</p>
              </div>
            ))}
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
