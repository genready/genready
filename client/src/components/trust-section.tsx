import { m } from 'framer-motion';
import { SOURCES } from '@shared/content/sources';

const CHECK_SOURCES = [
  { name: 'OpenAI bot documentation', url: SOURCES.openaiBots },
  { name: 'Anthropic bot documentation', url: SOURCES.anthropicBots },
  { name: 'Perplexity bot documentation', url: SOURCES.perplexityBots },
  { name: 'Google Search documentation', url: SOURCES.googleAiFeatures },
  { name: 'GEO research paper (2023)', url: SOURCES.geoPaper },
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
        <m.div
          initial={{ y: 20 }}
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

          {/* The pages behind the checks */}
          <div className="text-center">
            <p className="text-xs text-slate-500 uppercase tracking-wide font-medium mb-4">
              Our checks are based on
            </p>
            <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
              {CHECK_SOURCES.map((source) => (
                <a
                  key={source.name}
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm font-medium text-slate-500 hover:text-slate-700 transition-colors"
                >
                  {source.name}
                </a>
              ))}
            </div>
          </div>
        </m.div>
      </div>
    </section>
  );
}
