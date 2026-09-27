import { useState } from 'react';
import { motion } from 'framer-motion';

const isPrerenderedPage =
  typeof document !== 'undefined' && !!document.querySelector('meta[name="x-prerendered"]');
import { CircularProgress } from '@/components/ui/circular-progress';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  FileText,
  Map as MapIcon,
  CheckCircle,
  AlertTriangle,
  Eye,
  Brain,
  Zap,
  Search,
  Bot,
} from 'lucide-react';

const DEMO_VALUES = {
  aiReadiness: {
    overall: 78,
    content: 7.1,
    crawlability: 85,
  },
  contentMetrics: {
    factsDetails: 8.2,
    unnecessaryWords: 2.1,
    headingStructure: 9.0,
    topicFocus: 7.4,
    linksToSources: 6.5,
  },
  crawlability: {
    aiContentVisibility: { status: 'Pass' as const, message: '96% content visible without JS' },
    aiAccessRules: { status: 'Pass' as const, message: 'All major AI crawlers allowed' },
    loadingSpeed: { status: 'Pass' as const, message: 'TTFB: 320ms' },
    httpsSecurity: { status: 'Pass' as const, message: 'Valid SSL certificate' },
    siteMap: { status: 'Warn' as const, message: 'Sitemap found, 2 issues' },
    firewall: { status: 'Pass' as const, message: 'No WAF blocking detected' },
  },
};

/**
 * Which side the visual example sits on. The homepage alternates it down the
 * "How it works" list, so the layout follows the render order instead of each
 * component hardcoding its own side - reordering the list used to silently
 * break the rhythm.
 */
export type PreviewProps = { mediaSide?: 'left' | 'right' };

/**
 * Explicit order on BOTH panes, so a component's DOM order does not decide
 * anything: mobile always stacks text first, and `md:` places the panes.
 */
function paneOrder(mediaSide: 'left' | 'right') {
  return mediaSide === 'left'
    ? { text: 'order-1 md:order-2', media: 'order-2 md:order-1' }
    : { text: 'order-1 md:order-1', media: 'order-2 md:order-2' };
}

export function AIReadinessPreview({ mediaSide = 'right' }: PreviewProps) {
  const pane = paneOrder(mediaSide);
  return (
    <motion.div
      className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
      initial={isPrerenderedPage ? false : { opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-50px' }}
      transition={{ duration: 0.5 }}
    >
      <div className="grid md:grid-cols-2 gap-0">
        <div className={`p-8 md:p-10 lg:p-12 flex flex-col justify-center ${pane.text}`}>
          <div className="flex items-center gap-4 mb-5">
            <div className="w-12 h-12 bg-gradient-to-br from-blue-400 to-violet-600 rounded-xl flex items-center justify-center shadow-lg shadow-violet-500/30">
              <Brain className="w-6 h-6 text-white" />
            </div>
            <h3 className="text-xl md:text-2xl font-bold text-slate-900">AI Readiness Score</h3>
          </div>
          <p className="text-slate-600 mb-5 leading-relaxed">
            Get a comprehensive score showing how well your website is optimized for AI search
            engines. Our analysis combines multiple factors into one actionable metric.
          </p>
          <ul className="space-y-3 text-slate-600">
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">0-100 AI readiness score</strong> - benchmarked
                against what AI search engines look for
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Separate Content and Crawlability scores</strong>{' '}
                - know exactly which side needs work
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">AI-written analysis</strong> - understand your
                results without reading every metric
              </span>
            </li>
          </ul>
        </div>
        <div
          className={`bg-gradient-to-br from-blue-50 to-violet-50 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0 ${pane.media}`}
        >
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-6 border border-slate-200">
            <div className="text-center mb-6">
              <div className="flex justify-center mb-4">
                <CircularProgress
                  value={DEMO_VALUES.aiReadiness.overall}
                  label=""
                  size="lg"
                  showLabel={false}
                />
              </div>
              <div className="flex justify-center mt-4">
                <div className="flex items-center gap-4 text-xs">
                  <div className="flex items-center gap-1.5">
                    <div className="w-2.5 h-2.5 rounded-full bg-red-500"></div>
                    <span className="text-slate-500">0-49</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="w-2.5 h-2.5 rounded-full bg-amber-500"></div>
                    <span className="text-slate-500">50-84</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="w-2.5 h-2.5 rounded-full bg-emerald-500"></div>
                    <span className="text-slate-500">85-100</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="border-t border-slate-100 pt-4">
              <div className="flex justify-between items-center gap-4">
                <div className="flex-1 text-center p-2">
                  <CircularProgress
                    value={DEMO_VALUES.aiReadiness.content * 10}
                    label=""
                    size="xs"
                    showLabel={false}
                  />
                  <p className="mt-2 text-xs font-medium text-slate-600">Content</p>
                </div>
                <div className="flex-1 text-center p-2">
                  <CircularProgress
                    value={DEMO_VALUES.aiReadiness.crawlability}
                    label=""
                    size="xs"
                    showLabel={false}
                  />
                  <p className="mt-2 text-xs font-medium text-slate-600">Crawlability</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

export function ContentAnalysisPreview({ mediaSide = 'right' }: PreviewProps) {
  const pane = paneOrder(mediaSide);
  const contentMetrics = [
    { status: 'pass' as const, name: 'Facts & Details', rawValue: '22%' },
    { status: 'pass' as const, name: 'Unnecessary Words', rawValue: '18%' },
    { status: 'pass' as const, name: 'Heading Structure', rawValue: '9.0/10' },
    { status: 'average' as const, name: 'Topic Focus', rawValue: '7.4/10' },
    { status: 'average' as const, name: 'Links to Sources', rawValue: '4 links' },
  ];

  const statusConfig = {
    pass: { className: 'bg-emerald-100 text-emerald-700', label: 'Pass', icon: CheckCircle },
    average: { className: 'bg-amber-100 text-amber-700', label: 'Warn', icon: AlertTriangle },
  };

  return (
    <motion.div
      className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
      initial={isPrerenderedPage ? false : { opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-50px' }}
      transition={{ duration: 0.5 }}
    >
      <div className="grid md:grid-cols-2 gap-0">
        <div
          className={`bg-gradient-to-br from-violet-50 to-purple-50 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0 ${pane.media}`}
        >
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-5 border border-slate-200">
            <div className="flex items-center gap-2 mb-4">
              <CircularProgress value={78} label="" size="xs" showLabel={false} />
              <h4 className="text-sm font-semibold text-slate-900">Content Analysis</h4>
            </div>

            <div className="divide-y divide-slate-100">
              {contentMetrics.map((metric) => {
                const config = statusConfig[metric.status];
                return (
                  <div key={metric.name} className="flex items-center gap-2 py-2.5 px-1">
                    <div className="flex-shrink-0" style={{ minWidth: '56px' }}>
                      <Badge
                        variant="secondary"
                        className={`text-[10px] font-medium inline-flex items-center gap-0.5 ${config.className}`}
                      >
                        <config.icon className="w-2.5 h-2.5" strokeWidth={2.5} />
                        {config.label}
                      </Badge>
                    </div>
                    <span className="flex-1 text-xs text-slate-800 truncate">
                      {metric.name}
                      <span className="text-slate-400 mx-1">–</span>
                      <span className="text-slate-800">{metric.rawValue}</span>
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="text-[14px] text-slate-500 text-center mt-3">and 8 more content checks</p>
          </div>
        </div>
        <div className={`p-8 md:p-10 lg:p-12 flex flex-col justify-center ${pane.text}`}>
          <div className="flex items-center gap-4 mb-5">
            <div className="w-12 h-12 bg-gradient-to-br from-violet-400 to-purple-600 rounded-xl flex items-center justify-center shadow-lg shadow-purple-500/30">
              <FileText className="w-6 h-6 text-white" />
            </div>
            <h3 className="text-xl md:text-2xl font-bold text-slate-900">Content Analysis</h3>
          </div>
          <p className="text-slate-600 mb-5 leading-relaxed">
            We evaluate 13 content signals that determine whether AI search will cite your page -
            from how fact-rich your writing is to whether your headings make sense.
          </p>
          <ul className="space-y-3 text-slate-600">
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Facts & Details</strong> - are there enough named
                entities, numbers, and data points for AI to reference?
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Unnecessary Words</strong> - filler and fluff
                that dilute your content's authority
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Heading Structure</strong> - clean, logical
                headings that AI trusts to understand your page
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">
                  Links to Sources, Author Info & Freshness
                </strong>{' '}
                - trust signals that make AI confident enough to cite you
              </span>
            </li>
          </ul>
        </div>
      </div>
    </motion.div>
  );
}

export function CrawlabilityPreview({ mediaSide = 'right' }: PreviewProps) {
  const pane = paneOrder(mediaSide);
  const crawlMetrics = [
    { status: 'pass' as const, name: 'JavaScript Rendering Gap', rawValue: '96%' },
    { status: 'pass' as const, name: 'AI Access Rules', rawValue: 'All allowed' },
    { status: 'pass' as const, name: 'Loading Speed', rawValue: '320ms' },
    { status: 'pass' as const, name: 'HTTPS Security', rawValue: 'Enabled' },
    { status: 'average' as const, name: 'Page Size', rawValue: '142 KB' },
  ];

  const statusConfig = {
    pass: { className: 'bg-emerald-100 text-emerald-700', label: 'Pass', icon: CheckCircle },
    average: { className: 'bg-amber-100 text-amber-700', label: 'Warn', icon: AlertTriangle },
  };

  return (
    <motion.div
      className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
      initial={isPrerenderedPage ? false : { opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-50px' }}
      transition={{ duration: 0.5 }}
    >
      <div className="grid md:grid-cols-2 gap-0">
        <div className={`p-8 md:p-10 lg:p-12 flex flex-col justify-center ${pane.text}`}>
          <div className="flex items-center gap-4 mb-5">
            <div className="w-12 h-12 bg-gradient-to-br from-emerald-400 to-teal-600 rounded-xl flex items-center justify-center shadow-lg shadow-emerald-500/30">
              <MapIcon className="w-6 h-6 text-white" />
            </div>
            <h3 className="text-xl md:text-2xl font-bold text-slate-900">Crawlability Analysis</h3>
          </div>
          <p className="text-slate-600 mb-5 leading-relaxed">
            Ensure AI crawlers can access and understand your site with comprehensive technical
            checks.
          </p>
          <ul className="space-y-3 text-slate-600">
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">AI Access Rules</strong> - is anything blocking
                AI crawlers? We check robots.txt, firewalls, meta tags, and paywall detection
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">JavaScript Rendering Gap</strong> - content that
                bots can't see without a browser
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Loading Speed & Page Size</strong> - slow or
                bloated pages get skipped by crawlers
              </span>
            </li>
          </ul>
        </div>
        <div
          className={`bg-gradient-to-br from-emerald-50 to-teal-50 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0 ${pane.media}`}
        >
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-5 border border-slate-200">
            <div className="flex items-center gap-2 mb-4">
              <CircularProgress value={85} label="" size="xs" showLabel={false} />
              <h4 className="text-sm font-semibold text-slate-900">Crawlability Analysis</h4>
            </div>

            <div className="divide-y divide-slate-100">
              {crawlMetrics.map((metric) => {
                const config = statusConfig[metric.status];
                return (
                  <div key={metric.name} className="flex items-center gap-2 py-2.5 px-1">
                    <div className="flex-shrink-0" style={{ minWidth: '56px' }}>
                      <Badge
                        variant="secondary"
                        className={`text-[10px] font-medium inline-flex items-center gap-0.5 ${config.className}`}
                      >
                        <config.icon className="w-2.5 h-2.5" strokeWidth={2.5} />
                        {config.label}
                      </Badge>
                    </div>
                    <span className="flex-1 text-xs text-slate-800 truncate">
                      {metric.name}
                      <span className="text-slate-400 mx-1">-</span>
                      <span className="text-slate-800">{metric.rawValue}</span>
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="text-[14px] text-slate-500 text-center mt-3">
              and 5 more crawlability checks
            </p>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

export function AgentReadinessPreview({ mediaSide = 'right' }: PreviewProps) {
  const pane = paneOrder(mediaSide);
  const agentMetrics = [
    { status: 'detected' as const, name: 'MCP Server Card', rawValue: 'Found' },
    { status: 'detected' as const, name: 'NLWeb', rawValue: '/ask endpoint' },
    { status: 'none' as const, name: 'A2A Agent Card', rawValue: 'Not found' },
    { status: 'none' as const, name: 'UCP Commerce', rawValue: 'Not found' },
    { status: 'detected' as const, name: 'Markdown for Agents', rawValue: 'Supported' },
  ];

  const statusConfig = {
    detected: { className: 'bg-emerald-100 text-emerald-700', label: 'Found', icon: CheckCircle },
    none: { className: 'bg-slate-100 text-slate-500', label: '-', icon: AlertTriangle },
  };

  return (
    <motion.div
      className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
      initial={isPrerenderedPage ? false : { opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-50px' }}
      transition={{ duration: 0.5 }}
    >
      <div className="grid md:grid-cols-2 gap-0">
        <div className={`p-8 md:p-10 lg:p-12 flex flex-col justify-center ${pane.text}`}>
          <div className="flex items-center gap-4 mb-5">
            <div className="w-12 h-12 bg-gradient-to-br from-violet-400 to-purple-600 rounded-xl flex items-center justify-center shadow-lg shadow-violet-500/30">
              <Bot className="w-6 h-6 text-white" />
            </div>
            <h3 className="text-xl md:text-2xl font-bold text-slate-900">Agent Readiness</h3>
          </div>
          <p className="text-slate-600 mb-5 leading-relaxed">
            AI search reads your site. AI agents act on it. We check whether agents can discover,
            query, and transact with your site through eight emerging standards.
          </p>
          <ul className="space-y-3 text-slate-600">
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Agent discovery</strong> - MCP Server Cards, A2A
                Agent Cards, and Agent Skills that make your site visible to the agent ecosystem
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Agent interfaces</strong> - webMCP tools, NLWeb
                natural-language endpoints, and Markdown responses agents can actually use
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Agentic commerce</strong> - UCP manifests and
                x402 micropayments that let agents buy from you
              </span>
            </li>
          </ul>
        </div>
        <div
          className={`bg-gradient-to-br from-violet-50 to-purple-50 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0 ${pane.media}`}
        >
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-5 border border-slate-200">
            <div className="flex items-center gap-2 mb-1">
              <div className="w-7 h-7 rounded-full bg-violet-100 flex items-center justify-center">
                <span className="text-[10px] font-bold text-violet-700">3/8</span>
              </div>
              <h4 className="text-sm font-semibold text-slate-900">Agent Readiness</h4>
            </div>
            <p className="text-[11px] text-emerald-600 font-medium mb-3">
              +3 bonus added to total score
            </p>
            <div className="divide-y divide-slate-100">
              {agentMetrics.map((metric) => {
                const config = statusConfig[metric.status];
                return (
                  <div key={metric.name} className="flex items-center gap-2 py-2.5 px-1">
                    <div className="flex-shrink-0" style={{ minWidth: '56px' }}>
                      <Badge
                        variant="secondary"
                        className={`text-[10px] font-medium inline-flex items-center gap-0.5 ${config.className}`}
                      >
                        <config.icon className="w-2.5 h-2.5" strokeWidth={2.5} />
                        {config.label}
                      </Badge>
                    </div>
                    <span className="flex-1 text-xs text-slate-800 truncate">
                      {metric.name}
                      <span className="text-slate-400 mx-1">-</span>
                      <span className="text-slate-800">{metric.rawValue}</span>
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="text-[14px] text-slate-500 text-center mt-3">
              and 3 more agent standards - bonus only, never subtracts
            </p>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

export function AIViewPreview({ mediaSide = 'right' }: PreviewProps) {
  const pane = paneOrder(mediaSide);
  const [activeTab, setActiveTab] = useState<'fast' | 'deep'>('fast');

  const demoMarkdown = `# Welcome to Our Website

## About Our Services

We provide comprehensive AI optimization 
services to help your website rank better
in AI search results.

### Key Features
- Technical SEO analysis
- Content quality assessment  
- Content optimization

> "AI search is the future of discovery"
> - Industry Expert

Contact us today to get started...`;

  const demoDeepContent = `# Welcome to Our Website

## About Our Services

We provide comprehensive AI optimization 
services to help your website rank better
in AI search results.

### Key Features
- Technical SEO analysis
- Content quality assessment  
- Content optimization
- JavaScript-rendered sections
- Dynamic pricing tables
- Interactive calculators

> "AI search is the future of discovery"
> - Industry Expert

### Additional Resources
- Case studies and whitepapers
- Client testimonials (12 reviews)

Contact us today to get started...`;

  return (
    <motion.div
      className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
      initial={isPrerenderedPage ? false : { opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-50px' }}
      transition={{ duration: 0.5 }}
    >
      <div className="grid md:grid-cols-2 gap-0">
        <div className={`p-8 md:p-10 lg:p-12 flex flex-col justify-center ${pane.text}`}>
          <div className="flex items-center gap-4 mb-5">
            <div className="w-12 h-12 bg-gradient-to-br from-slate-600 to-slate-800 rounded-xl flex items-center justify-center shadow-lg shadow-slate-500/30">
              <Eye className="w-6 h-6 text-white" />
            </div>
            <h3 className="text-xl md:text-2xl font-bold text-slate-900">How AI Sees Your Site</h3>
          </div>
          <p className="text-slate-600 mb-5 leading-relaxed">
            Preview your page through the eyes of an AI crawler - stripped HTML, markdown
            conversion, and a side-by-side comparison of what's visible vs. hidden.
          </p>
          <ul className="space-y-3 text-slate-600">
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Content visibility check</strong> - is there
                hidden text that AI can't see?
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Markdown conversion</strong> - what AI likes to
                read
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Fast vs. Deep crawlers</strong> - compare what
                different AI bots can see
              </span>
            </li>
          </ul>
        </div>
        <div
          className={`bg-gradient-to-br from-slate-100 to-slate-200 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0 ${pane.media}`}
        >
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-4 border border-slate-200">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-blue-600" />
                <span className="text-sm font-semibold text-slate-900">AI View</span>
              </div>
              <div className="flex gap-1">
                <Button
                  variant={activeTab === 'fast' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setActiveTab('fast')}
                  className="h-7 px-2 text-xs"
                >
                  <Zap className="w-3 h-3 mr-1" />
                  Fast Crawlers
                </Button>
                <Button
                  variant={activeTab === 'deep' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setActiveTab('deep')}
                  className="h-7 px-2 text-xs"
                >
                  <Search className="w-3 h-3 mr-1" />
                  Deep Crawlers
                </Button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50 h-48">
              <div
                className="h-full overflow-y-auto p-3"
                tabIndex={0}
                role="region"
                aria-label="What each crawler sees"
              >
                <pre className="whitespace-pre-wrap text-[9px] leading-relaxed font-mono text-slate-700">
                  {activeTab === 'fast' ? demoMarkdown : demoDeepContent}
                </pre>
              </div>
            </div>

            <div className="mt-3 p-2 bg-slate-50 rounded-lg">
              <div className="flex items-center gap-3 text-[10px] text-slate-600">
                <div>
                  <span className="font-medium">Visible content:</span>{' '}
                  <span className="text-emerald-700">
                    {activeTab === 'fast' ? '1,247' : '1,892'} words
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
