import { useState } from "react";
import { motion } from "framer-motion";
import { CircularProgress } from "@/components/ui/circular-progress";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/status-badge";
import { 
  Shield, 
  FileText, 
  Map as MapIcon, 
  Code2, 
  CheckCircle, 
  AlertTriangle,
  Eye,
  Image,
  Brain
} from "lucide-react";

const DEMO_VALUES = {
  aiReadiness: {
    overall: 78,
    content: 7.1,
    readability: 8.2,
    crawlability: 85,
  },
  content: {
    wordCount: 1995,
    wordCountScore: 9.3,
    statsFound: 3,
    statsHidden: 2,
    statsScore: 7.1,
    quotesFound: 2,
    quotesScore: 6.5,
  },
  readability: {
    score: 82,
    readingEase: 68.5,
    passiveVoice: 8.2,
    avgSentenceLength: 18.4,
    complexWords: 12.3,
    gradeLevel: 7.8,
  },
  crawlability: {
    https: { status: "Pass" as const, message: "Site uses HTTPS encryption" },
    robots: { status: "Pass" as const, message: "AI crawlers allowed" },
    sitemap: { status: "Warn" as const, message: "Sitemap found but needs updates" },
    schema: { status: "Pass" as const, message: "Schema.org markup detected" },
  },
};

export function AIReadinessPreview() {
  const getScoreColor = (value: number) => {
    if (value >= 90) return "emerald";
    if (value >= 50) return "amber";
    return "red";
  };

  return (
    <motion.div 
      className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-50px" }}
      transition={{ duration: 0.5 }}
    >
      <div className="grid md:grid-cols-2 gap-0">
        <div className="p-8 md:p-10 lg:p-12 flex flex-col justify-center">
          <div className="flex items-center gap-4 mb-5">
            <div className="w-12 h-12 bg-gradient-to-br from-blue-400 to-violet-600 rounded-xl flex items-center justify-center shadow-lg shadow-violet-500/30">
              <Brain className="w-6 h-6 text-white" />
            </div>
            <h3 className="text-xl md:text-2xl font-bold text-slate-900">
              AI Readiness Score
            </h3>
          </div>
          <p className="text-slate-600 mb-5 leading-relaxed">
            Get a comprehensive score showing how well your website is optimized for AI search engines. Our analysis combines multiple factors into one actionable metric.
          </p>
          <ul className="space-y-3 text-slate-600">
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Overall AI optimization score</strong> - See exactly where you stand
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Breakdown by category</strong> - Content, readability, and crawlability
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Color-coded indicators</strong> - Quickly identify areas needing attention
              </span>
            </li>
          </ul>
        </div>
        <div className="bg-gradient-to-br from-blue-50 to-violet-50 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-6 border border-slate-200">
            <div className="text-center mb-6">
              <div className="flex justify-center mb-4">
                <CircularProgress
                  value={DEMO_VALUES.aiReadiness.overall}
                  label=""
                  color={getScoreColor(DEMO_VALUES.aiReadiness.overall)}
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
                    <span className="text-slate-500">50-89</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="w-2.5 h-2.5 rounded-full bg-emerald-500"></div>
                    <span className="text-slate-500">90-100</span>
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
                    color={getScoreColor(DEMO_VALUES.aiReadiness.content * 10)}
                    size="xs"
                    showLabel={false}
                  />
                  <p className="mt-2 text-xs font-medium text-slate-600">Content</p>
                </div>
                <div className="flex-1 text-center p-2">
                  <CircularProgress
                    value={DEMO_VALUES.aiReadiness.readability * 10}
                    label=""
                    color={getScoreColor(DEMO_VALUES.aiReadiness.readability * 10)}
                    size="xs"
                    showLabel={false}
                  />
                  <p className="mt-2 text-xs font-medium text-slate-600">Readability</p>
                </div>
                <div className="flex-1 text-center p-2">
                  <CircularProgress
                    value={DEMO_VALUES.aiReadiness.crawlability}
                    label=""
                    color={getScoreColor(DEMO_VALUES.aiReadiness.crawlability)}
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

export function ContentAnalysisPreview() {
  return (
    <motion.div 
      className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-50px" }}
      transition={{ duration: 0.5 }}
    >
      <div className="grid md:grid-cols-2 gap-0">
        <div className="bg-gradient-to-br from-violet-50 to-purple-50 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0 order-2 md:order-1">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-5 border border-slate-200">
            <div className="flex items-center gap-2 mb-4">
              <CircularProgress
                value={DEMO_VALUES.content.wordCountScore * 10}
                label=""
                color="emerald"
                size="xs"
                showLabel={false}
              />
              <h4 className="text-sm font-semibold text-slate-900">Content Analysis</h4>
            </div>
            
            <div className="space-y-3">
              <div className="p-3 bg-slate-50 rounded-lg">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-slate-700">Word Count</span>
                  <span className="text-xs font-semibold text-slate-900">{DEMO_VALUES.content.wordCountScore.toFixed(1)}/10</span>
                </div>
                <Progress value={DEMO_VALUES.content.wordCountScore * 10} className="h-1.5 mb-1" />
                <p className="text-[10px] text-emerald-600">{DEMO_VALUES.content.wordCount.toLocaleString()} words - Optimal length</p>
              </div>
              
              <div className="p-3 bg-slate-50 rounded-lg">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-slate-700">Statistics</span>
                  <span className="text-xs font-semibold text-slate-900">{DEMO_VALUES.content.statsScore.toFixed(1)}/10</span>
                </div>
                <Progress value={DEMO_VALUES.content.statsScore * 10} className="h-1.5 mb-1" />
                <p className="text-[10px] text-amber-600">{DEMO_VALUES.content.statsFound} found, {DEMO_VALUES.content.statsHidden} likely invisible</p>
              </div>
              
              <div className="p-3 bg-slate-50 rounded-lg">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-slate-700">Expert Quotes</span>
                  <span className="text-xs font-semibold text-slate-900">{DEMO_VALUES.content.quotesScore.toFixed(1)}/10</span>
                </div>
                <Progress value={DEMO_VALUES.content.quotesScore * 10} className="h-1.5 mb-1" />
                <p className="text-[10px] text-slate-500">{DEMO_VALUES.content.quotesFound} quotes detected</p>
              </div>
            </div>
          </div>
        </div>
        <div className="p-8 md:p-10 lg:p-12 flex flex-col justify-center order-1 md:order-2">
          <div className="flex items-center gap-4 mb-5">
            <div className="w-12 h-12 bg-gradient-to-br from-violet-400 to-purple-600 rounded-xl flex items-center justify-center shadow-lg shadow-purple-500/30">
              <FileText className="w-6 h-6 text-white" />
            </div>
            <h3 className="text-xl md:text-2xl font-bold text-slate-900">
              Content Analysis
            </h3>
          </div>
          <p className="text-slate-600 mb-5 leading-relaxed">
            Understand how AI search engines evaluate your content quality and what makes it citation-worthy.
          </p>
          <ul className="space-y-3 text-slate-600">
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Word count optimization</strong> - Is your content comprehensive enough?
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Statistics detection</strong> - Data points AI can cite
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Expert quotes</strong> - Authority signals for AI
              </span>
            </li>
            <li className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Hidden content alerts</strong> - Content AI cannot see
              </span>
            </li>
          </ul>
        </div>
      </div>
    </motion.div>
  );
}

export function ReadabilityPreview() {
  return (
    <motion.div 
      className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-50px" }}
      transition={{ duration: 0.5 }}
    >
      <div className="grid md:grid-cols-2 gap-0">
        <div className="p-8 md:p-10 lg:p-12 flex flex-col justify-center">
          <div className="flex items-center gap-4 mb-5">
            <div className="w-12 h-12 bg-gradient-to-br from-blue-400 to-blue-600 rounded-xl flex items-center justify-center shadow-lg shadow-blue-500/30">
              <svg className="w-6 h-6 text-white" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M4 4a2 2 0 012-2h4.586A2 2 0 0112 2.586L15.414 6A2 2 0 0116 7.414V16a2 2 0 01-2 2H6a2 2 0 01-2-2V4zm2 6a1 1 0 011-1h6a1 1 0 110 2H7a1 1 0 01-1-1zm1 3a1 1 0 100 2h6a1 1 0 100-2H7z" clipRule="evenodd" />
              </svg>
            </div>
            <h3 className="text-xl md:text-2xl font-bold text-slate-900">
              Readability Metrics
            </h3>
          </div>
          <p className="text-slate-600 mb-5 leading-relaxed">
            Measure how easily AI and humans can understand your content with detailed readability analysis.
          </p>
          <ul className="space-y-3 text-slate-600">
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Flesch Reading Ease</strong> - Industry-standard readability score
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Grade level analysis</strong> - Education level required to understand
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Sentence complexity</strong> - Passive voice and sentence length
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Complex word detection</strong> - Vocabulary accessibility
              </span>
            </li>
          </ul>
        </div>
        <div className="bg-gradient-to-br from-blue-50 to-sky-50 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-5 border border-slate-200">
            <div className="flex items-center gap-2 mb-4">
              <CircularProgress
                value={DEMO_VALUES.readability.score}
                label=""
                color="emerald"
                size="xs"
                showLabel={false}
              />
              <h4 className="text-sm font-semibold text-slate-900">Readability</h4>
            </div>
            
            <div className="p-3 bg-blue-50 rounded-lg mb-4">
              <p className="text-xs text-slate-700 leading-relaxed">
                Your web page has a reading ease of {DEMO_VALUES.readability.readingEase.toFixed(1)} out of 100. It should be easily understood by 13 to 14 year olds.
              </p>
            </div>
            
            <div className="p-3 bg-slate-50 rounded-lg">
              <h5 className="text-xs font-semibold text-slate-900 mb-2">Readability Metrics</h5>
              <div className="space-y-2">
                <div className="flex items-center space-x-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                  <div className="flex-1 flex items-center justify-between">
                    <span className="text-[10px] text-slate-600">Reading Ease</span>
                    <span className="text-[10px] font-medium text-slate-900">{DEMO_VALUES.readability.readingEase.toFixed(1)}/100</span>
                  </div>
                </div>
                <div className="flex items-center space-x-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                  <div className="flex-1 flex items-center justify-between">
                    <span className="text-[10px] text-slate-600">Passive Voice</span>
                    <span className="text-[10px] font-medium text-slate-900">{DEMO_VALUES.readability.passiveVoice.toFixed(1)}%</span>
                  </div>
                </div>
                <div className="flex items-center space-x-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                  <div className="flex-1 flex items-center justify-between">
                    <span className="text-[10px] text-slate-600">Avg Sentence Length</span>
                    <span className="text-[10px] font-medium text-slate-900">{DEMO_VALUES.readability.avgSentenceLength.toFixed(1)} words</span>
                  </div>
                </div>
                <div className="flex items-center space-x-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                  <div className="flex-1 flex items-center justify-between">
                    <span className="text-[10px] text-slate-600">Complex Words</span>
                    <span className="text-[10px] font-medium text-slate-900">{DEMO_VALUES.readability.complexWords.toFixed(1)}%</span>
                  </div>
                </div>
                <div className="flex items-center space-x-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                  <div className="flex-1 flex items-center justify-between">
                    <span className="text-[10px] text-slate-600">Grade Level</span>
                    <span className="text-[10px] font-medium text-slate-900">{DEMO_VALUES.readability.gradeLevel.toFixed(1)}</span>
                  </div>
                </div>
                <div className="border-t pt-2 mt-2 flex items-center space-x-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-emerald-500"></div>
                  <div className="flex-1 flex items-center justify-between">
                    <span className="text-[10px] font-semibold text-slate-900">Total Score</span>
                    <span className="text-[10px] font-bold text-blue-600">{DEMO_VALUES.readability.score}/100</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

export function CrawlabilityPreview() {
  const getStatusIcon = (status: 'Pass' | 'Warn' | 'Fail') => {
    switch (status) {
      case 'Pass':
        return <CheckCircle className="w-4 h-4 text-emerald-600" />;
      case 'Warn':
        return <AlertTriangle className="w-4 h-4 text-amber-600" />;
      case 'Fail':
        return <div className="w-4 h-4 rounded-full bg-red-500 flex items-center justify-center"><span className="text-white text-[10px] font-bold">!</span></div>;
    }
  };

  return (
    <motion.div 
      className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-50px" }}
      transition={{ duration: 0.5 }}
    >
      <div className="grid md:grid-cols-2 gap-0">
        <div className="bg-gradient-to-br from-emerald-50 to-teal-50 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0 order-2 md:order-1">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-5 border border-slate-200">
            <div className="flex items-center gap-2 mb-4">
              <CircularProgress
                value={85}
                label=""
                color="emerald"
                size="xs"
                showLabel={false}
              />
              <h4 className="text-sm font-semibold text-slate-900">Crawlability Analysis</h4>
            </div>
            
            <div className="space-y-2.5">
              <div className="flex items-start gap-2.5 p-2.5 border border-slate-200 rounded-lg">
                {getStatusIcon(DEMO_VALUES.crawlability.https.status)}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <Shield className="w-3 h-3 text-slate-500" />
                    <span className="text-xs font-medium text-slate-900">HTTPS Security</span>
                    <StatusBadge status={DEMO_VALUES.crawlability.https.status} />
                  </div>
                  <p className="text-[10px] text-slate-600">{DEMO_VALUES.crawlability.https.message}</p>
                </div>
              </div>
              
              <div className="flex items-start gap-2.5 p-2.5 border border-slate-200 rounded-lg">
                {getStatusIcon(DEMO_VALUES.crawlability.robots.status)}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <FileText className="w-3 h-3 text-slate-500" />
                    <span className="text-xs font-medium text-slate-900">Robots.txt</span>
                    <StatusBadge status={DEMO_VALUES.crawlability.robots.status} />
                  </div>
                  <p className="text-[10px] text-slate-600">{DEMO_VALUES.crawlability.robots.message}</p>
                </div>
              </div>
              
              <div className="flex items-start gap-2.5 p-2.5 border border-slate-200 rounded-lg">
                {getStatusIcon(DEMO_VALUES.crawlability.sitemap.status)}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <MapIcon className="w-3 h-3 text-slate-500" />
                    <span className="text-xs font-medium text-slate-900">Sitemap</span>
                    <StatusBadge status={DEMO_VALUES.crawlability.sitemap.status} />
                  </div>
                  <p className="text-[10px] text-slate-600">{DEMO_VALUES.crawlability.sitemap.message}</p>
                </div>
              </div>
              
              <div className="flex items-start gap-2.5 p-2.5 border border-slate-200 rounded-lg">
                {getStatusIcon(DEMO_VALUES.crawlability.schema.status)}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <Code2 className="w-3 h-3 text-slate-500" />
                    <span className="text-xs font-medium text-slate-900">Schema.org</span>
                    <StatusBadge status={DEMO_VALUES.crawlability.schema.status} />
                  </div>
                  <p className="text-[10px] text-slate-600">{DEMO_VALUES.crawlability.schema.message}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="p-8 md:p-10 lg:p-12 flex flex-col justify-center order-1 md:order-2">
          <div className="flex items-center gap-4 mb-5">
            <div className="w-12 h-12 bg-gradient-to-br from-emerald-400 to-teal-600 rounded-xl flex items-center justify-center shadow-lg shadow-emerald-500/30">
              <MapIcon className="w-6 h-6 text-white" />
            </div>
            <h3 className="text-xl md:text-2xl font-bold text-slate-900">
              Crawlability Analysis
            </h3>
          </div>
          <p className="text-slate-600 mb-5 leading-relaxed">
            Ensure AI crawlers can access and understand your site with comprehensive technical checks.
          </p>
          <ul className="space-y-3 text-slate-600">
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">HTTPS security</strong> - Essential for AI trust
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Robots.txt compliance</strong> - Are AI crawlers allowed?
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Sitemap availability</strong> - Help AI discover your pages
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Schema.org markup</strong> - Structured data for AI understanding
              </span>
            </li>
          </ul>
        </div>
      </div>
    </motion.div>
  );
}

export function AIViewPreview() {
  const [activeView, setActiveView] = useState<'screenshot' | 'markdown'>('screenshot');

  const demoMarkdown = `# Welcome to Our Website

## About Our Services

We provide comprehensive AI optimization 
services to help your website rank better
in AI search results.

### Key Features
- Technical SEO analysis
- Content quality assessment  
- Readability optimization

> "AI search is the future of discovery"
> - Industry Expert

Contact us today to get started...`;

  return (
    <motion.div 
      className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-50px" }}
      transition={{ duration: 0.5 }}
    >
      <div className="grid md:grid-cols-2 gap-0">
        <div className="p-8 md:p-10 lg:p-12 flex flex-col justify-center">
          <div className="flex items-center gap-4 mb-5">
            <div className="w-12 h-12 bg-gradient-to-br from-slate-600 to-slate-800 rounded-xl flex items-center justify-center shadow-lg shadow-slate-500/30">
              <Eye className="w-6 h-6 text-white" />
            </div>
            <h3 className="text-xl md:text-2xl font-bold text-slate-900">
              How AI Sees Your Site
            </h3>
          </div>
          <p className="text-slate-600 mb-5 leading-relaxed">
            See exactly what AI crawlers see when they visit your page - stripped of styling and converted to plain text.
          </p>
          <ul className="space-y-3 text-slate-600">
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Visual screenshot</strong> - What humans see
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Markdown conversion</strong> - What AI reads
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Side-by-side comparison</strong> - Spot the differences
              </span>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0" />
              <span>
                <strong className="text-slate-800">Content visibility check</strong> - Is anything hidden?
              </span>
            </li>
          </ul>
        </div>
        <div className="bg-gradient-to-br from-slate-100 to-slate-200 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-4 border border-slate-200">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-blue-600" />
                <span className="text-sm font-semibold text-slate-900">AI View</span>
              </div>
              <div className="flex gap-1">
                <Button
                  variant={activeView === 'screenshot' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setActiveView('screenshot')}
                  className="h-7 px-2 text-xs"
                >
                  <Image className="w-3 h-3 mr-1" />
                  Screenshot
                </Button>
                <Button
                  variant={activeView === 'markdown' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setActiveView('markdown')}
                  className="h-7 px-2 text-xs"
                >
                  <FileText className="w-3 h-3 mr-1" />
                  Markdown
                </Button>
              </div>
            </div>
            
            <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50 h-48">
              {activeView === 'screenshot' ? (
                <div className="h-full flex items-center justify-center p-3">
                  <div className="w-full h-full bg-gradient-to-br from-blue-100 to-violet-100 rounded border border-slate-200 flex items-center justify-center">
                    <div className="text-center">
                      <div className="w-12 h-12 mx-auto mb-2 bg-white rounded-lg shadow-sm flex items-center justify-center">
                        <Image className="w-6 h-6 text-slate-400" />
                      </div>
                      <p className="text-xs text-slate-500">Website Screenshot</p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="h-full overflow-y-auto p-3">
                  <pre className="whitespace-pre-wrap text-[9px] leading-relaxed font-mono text-slate-700">
                    {demoMarkdown}
                  </pre>
                </div>
              )}
            </div>
            
            <div className="mt-3 p-2 bg-slate-50 rounded-lg">
              <div className="flex items-center gap-3 text-[10px] text-slate-600">
                <div>
                  <span className="font-medium">Screenshot:</span>{' '}
                  <span className="text-emerald-600">Available</span>
                </div>
                <div>
                  <span className="font-medium">Markdown:</span>{' '}
                  <span className="text-emerald-600">1,247 words</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
