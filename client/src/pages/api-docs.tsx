import { useState, useEffect } from 'react';
import { JsonLd } from '@/components/json-ld';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ChevronRight,
  Copy,
  Check,
  Key,
  Zap,
  BookOpen,
  Code2,
  Shield,
  AlertTriangle,
  Webhook,
  Gauge,
  Terminal,
  ArrowRight,
} from 'lucide-react';
import { Link } from 'wouter';
import { setPageSEO } from '@/lib/seo';
import { ApiPlayground } from '@/components/api-playground';
import { BASE_URL } from '@shared/pageMeta';
import { PDF_EXPORTS_PER_HOUR, PLANS } from '@shared/plans';
import { CloudOnly } from '@/components/cloud-only';
import { ownText, withoutPlanSentences } from '@shared/planSentences';
import { inCloud, selfHost } from '@/lib/self-host';

/* ─── Code Block Component ─── */
function CodeBlock({ code, language = '' }: { code: string; language?: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="relative group">
      <pre
        className={`bg-slate-900 text-slate-100 rounded-lg p-4 ${language ? 'pt-8' : ''} overflow-x-auto text-sm leading-relaxed font-mono`}
        tabIndex={0}
        aria-label={language ? `${language} example` : 'Code example'}
      >
        {language && (
          <span className="text-slate-400 text-xs absolute top-2 left-4" aria-hidden="true">
            {language}
          </span>
        )}
        <code>{code}</code>
      </pre>
      <button
        onClick={handleCopy}
        className="absolute top-2 right-2 p-1.5 max-md:before:absolute max-md:before:-inset-[9px] max-md:before:content-[''] rounded-md bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity"
        title="Copy to clipboard"
        aria-label={copied ? 'Copied' : 'Copy code'}
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}

/* ─── Inline code ─── */
function InlineCode({ children }: { children: React.ReactNode }) {
  return (
    <code className="bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded text-sm font-mono">
      {children}
    </code>
  );
}

/* ─── Section wrapper ─── */
function Section({
  id,
  title,
  icon: Icon,
  children,
}: {
  id: string;
  title: string;
  icon?: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-20">
      <div className="flex items-center gap-2 mb-4">
        {Icon && <Icon className="w-5 h-5 text-blue-600" />}
        <h2 className="text-2xl font-bold text-slate-900">{title}</h2>
      </div>
      {children}
    </section>
  );
}

/* ─── Endpoint block ─── */
function Endpoint({
  method,
  path,
  description,
  children,
}: {
  method: string;
  path: string;
  description: string;
  children: React.ReactNode;
}) {
  const methodColors: Record<string, string> = {
    GET: 'bg-emerald-100 text-emerald-800',
    POST: 'bg-blue-100 text-blue-800',
    PATCH: 'bg-amber-100 text-amber-800',
    DELETE: 'bg-red-100 text-red-800',
  };
  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden">
      <div className="bg-slate-50 px-5 py-4 border-b border-slate-200">
        <div className="flex items-center gap-3 mb-1">
          <span
            className={`px-2.5 py-0.5 rounded-md text-xs font-bold ${methodColors[method] || 'bg-slate-100 text-slate-800'}`}
          >
            {method}
          </span>
          <code className="text-sm font-mono font-semibold text-slate-900">{path}</code>
        </div>
        <p className="text-sm text-slate-600 mt-1">{description}</p>
      </div>
      <div className="p-5 space-y-4">{children}</div>
    </div>
  );
}

/* ─── Table helper ─── */
function SimpleTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={`${headers[0]} table`}>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200">
            {headers.map((h, i) => (
              <th key={i} className="text-left py-2 px-3 font-semibold text-slate-700">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-slate-100 last:border-0">
              {row.map((cell, j) => (
                <td key={j} className="py-2 px-3 text-slate-600">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ─── Sidebar nav ─── */
const navItems = [
  { id: 'quick-start', label: 'Quick Start' },
  { id: 'authentication', label: 'Authentication' },
  { id: 'base-url', label: 'Base URL' },
  { id: 'endpoints', label: 'Endpoints' },
  { id: 'fix-scopes', label: 'Fix Lists' },
  { id: 'fix-loop', label: 'Verify and Fix' },
  { id: 'webhook-endpoints', label: 'Webhooks' },
  { id: 'rate-limits', label: 'Rate Limits' },
  { id: 'errors', label: 'Error Handling' },
  { id: 'examples', label: 'Code Examples' },
  { id: 'playground', label: 'Try It' },
  { id: 'sdks', label: 'SDKs' },
];

const JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  name: 'GenReady API Documentation',
  description: 'REST API reference for GenReady AI readiness analysis.',
  url: `${BASE_URL}/docs/api`,
};

export default function ApiDocs() {
  const [activeSection, setActiveSection] = useState('quick-start');

  useEffect(() => {
    setPageSEO({
      title: 'API Documentation - GenReady',
      description:
        'Integrate AI readiness analysis into your applications, CI/CD pipelines, and workflows with the GenReady REST API.',
      path: '/docs/api',
    });
  }, []);

  // Intersection observer for sidebar highlights
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id);
          }
        }
      },
      { rootMargin: '-20% 0px -70% 0px' },
    );
    navItems.forEach(({ id }) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <JsonLd data={JSON_LD} />
      <Header />

      {/* Hero */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
          <div className="flex items-center gap-2 text-sm text-slate-500 mb-4">
            <Link href="/" className="hover:text-slate-700 transition-colors">
              Home
            </Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <span className="text-slate-800 font-medium">API Documentation</span>
          </div>
          <div className="max-w-2xl">
            <div className="flex items-center gap-3 mb-3">
              <h1 className="text-3xl sm:text-4xl font-bold text-slate-900">GenReady API</h1>
              <Badge variant="outline" className="text-xs">
                v1
              </Badge>
            </div>
            <p className="text-lg text-slate-600 mb-6">
              Integrate AI readiness analysis into your applications, CI/CD pipelines, and
              workflows.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button className="gap-2" asChild>
                <Link href="/api-keys">
                  <Key className="w-4 h-4" />
                  Get API Key
                </Link>
              </Button>
              <Button variant="outline" className="gap-2" asChild>
                <Link href="/docs/mcp">
                  <Terminal className="w-4 h-4" />
                  View MCP Guide
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 py-10 flex-1 w-full">
        <div className="flex gap-10">
          {/* Sidebar (desktop) */}
          <aside className="hidden lg:block w-52 shrink-0">
            <nav className="sticky top-20 space-y-1">
              {navItems.map(({ id, label }) => (
                <a
                  key={id}
                  href={`#${id}`}
                  className={`block px-3 py-1.5 text-sm rounded-md transition-colors ${
                    activeSection === id
                      ? 'bg-blue-50 text-blue-700 font-medium'
                      : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </a>
              ))}
            </nav>
          </aside>

          {/* Main content */}
          <main className="flex-1 min-w-0 space-y-12">
            {/* Quick Start */}
            <Section id="quick-start" title="Quick Start" icon={Zap}>
              <p className="text-sm text-slate-600 mb-4">
                The fastest way to get a report - a single API call with{' '}
                <InlineCode>waitForCompletion</InlineCode>.
              </p>
              <div className="grid gap-6 grid-cols-1">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center gap-2 mb-3">
                    <span className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 text-xs font-bold flex items-center justify-center">
                      1
                    </span>
                    <span className="font-semibold text-slate-900 text-sm">Get your API key</span>
                  </div>
                  <p className="text-sm text-slate-600 mb-3">
                    Create an API key from your dashboard. Your key will look like{' '}
                    <InlineCode>gr_live_Ab3xY9...</InlineCode> - copy it immediately, it's only
                    shown once.
                  </p>
                  <Link
                    href="/api-keys"
                    className="text-sm text-blue-600 hover:text-blue-700 font-medium flex items-center gap-1"
                  >
                    Go to API Keys <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center gap-2 mb-3">
                    <span className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 text-xs font-bold flex items-center justify-center">
                      2
                    </span>
                    <span className="font-semibold text-slate-900 text-sm">Analyze a URL</span>
                  </div>
                  <p className="text-sm text-slate-500 mb-3">
                    Use <InlineCode>waitForCompletion: true</InlineCode> to get the report in a
                    single request (waits up to 90s).
                  </p>
                  <CodeBlock
                    code={`curl -X POST ${BASE_URL}/api/v1/analyze \\
  -H "Authorization: Bearer gr_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://example.com", "options": {"waitForCompletion": true}}'`}
                  />
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center gap-2 mb-3">
                    <span className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 text-xs font-bold flex items-center justify-center">
                      3
                    </span>
                    <span className="font-semibold text-slate-900 text-sm">Get your results</span>
                  </div>
                  <p className="text-sm text-slate-500 mb-3">
                    The response includes scores, detailed metrics, and a prioritized fix checklist.
                  </p>
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "reportId": "acae9782-f6aa-46d0-ae79-8aca8eb5a3bf",
    "url": "https://example.com",
    "scope": "full",
    "status": "completed",
    "scores": {
      "overall": 68,
      "content": 62,
      "crawlability": 74,
      "details": { "...": "see Endpoints section for full shape" }
    },
    "fixChecklist": [
      {
        "severity": "critical",
        "category": "crawlability",
        "metric": "Firewall",
        "problem": "Your firewall is turning AI crawlers away.",
        "fix": "Check that your firewall does not block the AI search bots: OAI-SearchBot, ChatGPT-User, PerplexityBot, Perplexity-User, Claude-SearchBot, Claude-User. Let a bot pass only if your firewall or CDN has verified it, or if its IP address is on the list that its company publishes. Never let a bot pass by its name alone: anybody can send that name. Blocking training bots such as GPTBot is your choice."
      },
      {
        "severity": "high",
        "category": "content",
        "metric": "Facts & Details",
        "problem": "Only 12 entities found in 2,400 words (0.5% density).",
        "fix": "Replace vague claims with named sources and data."
      }
    ],
    "recommendations": [ ... ]
  }
}`}
                  />
                </div>
              </div>
              <div className="bg-slate-50 rounded-lg p-4 mt-4">
                <p className="text-sm text-slate-600">
                  <strong>Prefer async?</strong> Omit <InlineCode>waitForCompletion</InlineCode> and
                  poll <InlineCode>GET /reports/:id/status</InlineCode> until status is{' '}
                  <InlineCode>completed</InlineCode>. Or register a{' '}
                  <a
                    href="#webhook-endpoints"
                    className="text-blue-600 underline underline-offset-2 hover:text-blue-800"
                  >
                    webhook
                  </a>{' '}
                  to get notified automatically.
                </p>
              </div>
            </Section>

            {/* Authentication */}
            <Section id="authentication" title="Authentication" icon={Shield}>
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <p className="text-slate-600">
                  All API requests require a valid API key sent as a Bearer token in the{' '}
                  <InlineCode>Authorization</InlineCode> header.
                </p>
                <CodeBlock code={`Authorization: Bearer gr_live_xxxxx`} />
                <p className="text-sm text-slate-500">
                  Create and manage your API keys at{' '}
                  <Link
                    href="/api-keys"
                    className="text-blue-600 underline underline-offset-2 hover:text-blue-800"
                  >
                    /api-keys
                  </Link>
                  . Keys are shown once at creation - store them securely.
                </p>
              </div>
            </Section>

            {/* Base URL */}
            <Section id="base-url" title="Base URL">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <CodeBlock code={`${BASE_URL}/api/v1`} />
                <p className="text-sm text-slate-500 mt-3">
                  All endpoint paths below are relative to this base URL.
                </p>
              </div>
            </Section>

            {/* Endpoints */}
            <Section id="endpoints" title="Endpoints" icon={Code2}>
              <div className="space-y-6">
                {/* POST /analyze */}
                <Endpoint
                  method="POST"
                  path="/analyze"
                  description="Submit a URL for AI readiness analysis."
                >
                  <p className="text-sm text-slate-600 font-medium">Request body:</p>
                  <CodeBlock
                    language="json"
                    code={`{
  "url": "https://example.com/page",
  "scope": "full",
  "options": {
    "waitForCompletion": false
  }
}`}
                  />

                  <p className="text-sm text-slate-600 font-medium mt-4">Scope options:</p>
                  <SimpleTable
                    headers={['Scope', 'What runs', ...inCloud('Credit cost'), 'Est. time']}
                    rows={[
                      [
                        '"full" (default)',
                        'Content + Crawlability + AI analysis',
                        ...inCloud('1 credit'),
                        '~25-40s',
                      ],
                      ['"content"', 'Content quality only', ...inCloud('1 credit'), '~15-25s'],
                      [
                        '"crawlability"',
                        'Technical crawlability only',
                        ...inCloud('1 credit'),
                        '~10-15s',
                      ],
                    ]}
                  />

                  <p className="text-sm text-slate-600 font-medium mt-4">Response (async - 202):</p>
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "reportId": "acae9782-f6aa-46d0-ae79-8aca8eb5a3bf",
    "scope": "full",
    "status": "queued",
    "estimatedSeconds": 30,
    "statusUrl": "/api/v1/reports/acae9782-.../status",
    "reportUrl": "/api/v1/reports/acae9782-..."
  },
  "meta": { "requestId": "req_abc123", "timestamp": "2026-03-17T06:00:00Z" }
}`}
                  />

                  <p className="text-sm text-slate-600 font-medium mt-4">
                    Response (sync - <InlineCode>waitForCompletion: true</InlineCode>, 200):
                  </p>
                  <p className="text-sm text-slate-500">
                    Returns the full report directly (same shape as{' '}
                    <InlineCode>GET /reports/:id</InlineCode>). Times out after 90s with a 202 if
                    analysis is still running.
                  </p>

                  <p className="text-sm text-slate-600 font-medium mt-4">Error codes:</p>
                  <SimpleTable
                    headers={['Status', 'Code', 'Reason']}
                    rows={[
                      ['400', 'INVALID_URL', 'URL failed validation'],
                      [
                        '400',
                        'INVALID_SCOPE',
                        'Scope must be "full", "content", or "crawlability"',
                      ],
                      ...inCloud(['402', 'CREDITS_EXHAUSTED', 'Monthly API credits used up']),
                      ['429', 'RATE_LIMITED', 'Too many requests per minute'],
                    ]}
                  />
                </Endpoint>

                {/* GET /reports/:id */}
                <Endpoint
                  method="GET"
                  path="/reports/:id"
                  description="Retrieve a completed analysis report."
                >
                  <p className="text-sm text-slate-600">
                    Returns the full report data. Response shape adapts to the scope used during
                    analysis.
                  </p>
                  <p className="text-sm text-slate-600 mt-2">
                    While the analysis runs, the answer is <InlineCode>202</InlineCode> with{' '}
                    <InlineCode>status</InlineCode> <InlineCode>queued</InlineCode> or{' '}
                    <InlineCode>analyzing</InlineCode>. If it failed or was cancelled, the answer is{' '}
                    <InlineCode>422</InlineCode> with <InlineCode>ANALYSIS_FAILED</InlineCode> or{' '}
                    <InlineCode>ANALYSIS_CANCELLED</InlineCode>. Stop polling then.
                  </p>

                  <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mt-3 mb-3">
                    <p className="text-sm text-blue-800">
                      <strong>Enriched metrics:</strong> Each metric in{' '}
                      <InlineCode>details</InlineCode> includes self-documenting metadata:{' '}
                      <InlineCode>key</InlineCode>, <InlineCode>name</InlineCode>,{' '}
                      <InlineCode>description</InlineCode>, <InlineCode>maxScore</InlineCode>,{' '}
                      <InlineCode>category</InlineCode>, <InlineCode>subcategory</InlineCode>, and{' '}
                      <InlineCode>weight</InlineCode> - so you don't need to hardcode metric
                      definitions.
                    </p>
                  </div>

                  <Tabs defaultValue="full" className="mt-3">
                    <TabsList>
                      <TabsTrigger value="full">Full scope</TabsTrigger>
                      <TabsTrigger value="content">Content scope</TabsTrigger>
                      <TabsTrigger value="crawlability">Crawlability scope</TabsTrigger>
                    </TabsList>
                    <TabsContent value="full">
                      <CodeBlock
                        language="json"
                        code={`{
  "data": {
    "reportId": "acae9782-...",
    "url": "https://example.com/page",
    "scope": "full",
    "status": "completed",
    "createdAt": "2026-03-17T06:00:00Z",
    "completedAt": "2026-03-17T06:00:32Z",
    "scores": {
      "overall": 68,
      "content": 62,
      "crawlability": 74,
      "details": {
        "entity_ratio": {
          "key": "entity_ratio",
          "name": "Facts & Details",
          "description": "Counts names, numbers and dates...",
          "score": 5.2,
          "verdict": "warn",
          "maxScore": 10,
          "category": "content",
          "subcategory": "helpful_content",
          "weight": 0.55,
          "wordCount": 1850
        },
        "robots_txt": {
          "key": "robots_txt",
          "name": "AI Access Rules",
          "description": "Checks if robots.txt blocks...",
          "score": 18,
          "verdict": "pass",
          "maxScore": 18,
          "category": "crawlability",
          "subcategory": null,
          "weight": null,
          "aiCrawlersAllowed": true,
          "blockedBots": []
        },
        "ttfb": {
          "key": "ttfb",
          "name": "Loading Speed",
          "description": "Measures how long your server...",
          "score": 7,
          "verdict": "warn",
          "maxScore": 10,
          "category": "crawlability",
          "subcategory": null,
          "weight": null,
          "ms": 620
        },
        "...": "additional metrics omitted for brevity"
      }
    },
    "fixChecklist": [
      {
        "severity": "critical",
        "category": "crawlability",
        "metric": "Firewall",
        "problem": "Your firewall is turning AI crawlers away.",
        "fix": "Check that your firewall does not block the AI search bots: OAI-SearchBot, ChatGPT-User, PerplexityBot, Perplexity-User, Claude-SearchBot, Claude-User. Let a bot pass only if your firewall or CDN has verified it, or if its IP address is on the list that its company publishes. Never let a bot pass by its name alone: anybody can send that name. Blocking training bots such as GPTBot is your choice."
      },
      {
        "severity": "high",
        "category": "content",
        "metric": "Links to Sources",
        "problem": "Only 1 source link in the content (1,850 words).",
        "fix": "Add a link to the source where you make a claim or give a number: a study, official documentation or a report."
      }
    ],
    "recommendations": [
      {
        "priority": "high",
        "category": "content",
        "title": "Add more statistics and data points",
        "description": "An AI answer needs something concrete to quote. Add real numbers with a link to the source."
      }
    ]
  }
}`}
                      />
                    </TabsContent>
                    <TabsContent value="content">
                      <CodeBlock
                        language="json"
                        code={`{
  "data": {
    "reportId": "b1234-...",
    "url": "https://example.com/page",
    "scope": "content",
    "status": "completed",
    "createdAt": "2026-03-17T06:00:00Z",
    "completedAt": "2026-03-17T06:00:22Z",
    "scores": {
      "content": 62,
      "details": {
        "entity_ratio": {
          "key": "entity_ratio",
          "name": "Facts & Details",
          "description": "Counts names, numbers and dates...",
          "score": 5.2,
          "verdict": "warn",
          "maxScore": 10,
          "category": "content",
          "subcategory": "helpful_content",
          "weight": 0.55,
          "wordCount": 1850
        },
        "fluff_penalty": {
          "key": "fluff_penalty",
          "name": "Unnecessary Words",
          "description": "Counts words that add nothing...",
          "score": 7.1,
          "verdict": "warn",
          "maxScore": 10,
          "category": "content",
          "subcategory": "helpful_content",
          "weight": 0.45
        },
        "tone_alignment": {
          "key": "tone_alignment",
          "name": "Writing Style Match",
          "description": "An AI model reads the text...",
          "score": 5,
          "verdict": "warn",
          "maxScore": 10,
          "category": "content",
          "subcategory": "uniqueness",
          "weight": null,
          "dominantTone": "technical",
          "suitability": "good"
        },
        "...": "additional content metrics omitted"
      }
    },
    "fixChecklist": [
      {
        "severity": "high",
        "category": "content",
        "metric": "Facts & Details",
        "problem": "Only 12 entities found in 1,850 words (0.6% density).",
        "fix": "Replace vague claims with named sources and data."
      }
    ],
    "recommendations": [ ... ]
  }
}`}
                      />
                      <p className="text-sm text-slate-500 mt-2">
                        Content metrics include: <InlineCode>entity_ratio</InlineCode>,{' '}
                        <InlineCode>fluff_penalty</InlineCode>,{' '}
                        <InlineCode>outbound_citations</InlineCode>,{' '}
                        <InlineCode>semantic_cohesion</InlineCode>,{' '}
                        <InlineCode>heading_cleanliness</InlineCode>,{' '}
                        <InlineCode>table_list_density</InlineCode>,{' '}
                        <InlineCode>json_ld_schema</InlineCode>,{' '}
                        <InlineCode>metadata_freshness</InlineCode>,{' '}
                        <InlineCode>originality</InlineCode>,{' '}
                        <InlineCode>tone_alignment</InlineCode>,{' '}
                        <InlineCode>author_bonus</InlineCode>.
                      </p>
                      <p className="text-sm text-slate-500 mt-2">
                        In <InlineCode>tone_alignment</InlineCode>,{' '}
                        <InlineCode>dominantTone</InlineCode> is the tone that the AI found and{' '}
                        <InlineCode>suitability</InlineCode> is its rating:{' '}
                        <InlineCode>excellent</InlineCode>, <InlineCode>good</InlineCode>,{' '}
                        <InlineCode>fair</InlineCode> or <InlineCode>poor</InlineCode>. The AI gives
                        no number, so <InlineCode>score</InlineCode> is always 5 and{' '}
                        <InlineCode>verdict</InlineCode> is always <InlineCode>warn</InlineCode>.
                        Without an AI result, <InlineCode>dominantTone</InlineCode> is{' '}
                        <InlineCode>informational</InlineCode> and there is no{' '}
                        <InlineCode>suitability</InlineCode>.
                      </p>
                    </TabsContent>
                    <TabsContent value="crawlability">
                      <CodeBlock
                        language="json"
                        code={`{
  "data": {
    "reportId": "c5678-...",
    "url": "https://example.com/page",
    "scope": "crawlability",
    "status": "completed",
    "createdAt": "2026-03-17T06:00:00Z",
    "completedAt": "2026-03-17T06:00:12Z",
    "scores": {
      "crawlability": 85,
      "details": {
        "https": {
          "key": "https",
          "name": "HTTPS Security",
          "description": "Checks that the page is served over HTTPS...",
          "score": 18,
          "verdict": "pass",
          "maxScore": 18,
          "category": "crawlability",
          "subcategory": null,
          "weight": null
        },
        "waf_detection": {
          "key": "waf_detection",
          "name": "Firewall",
          "description": "Checks if a firewall (WAF)...",
          "score": 15,
          "verdict": "pass",
          "maxScore": 15,
          "category": "crawlability",
          "subcategory": null,
          "weight": null,
          "wafDetected": false
        },
        "ttfb": {
          "key": "ttfb",
          "name": "Loading Speed",
          "description": "Measures how long your server...",
          "score": 10,
          "verdict": "pass",
          "maxScore": 10,
          "category": "crawlability",
          "subcategory": null,
          "weight": null,
          "ms": 187
        },
        "...": "additional crawlability metrics omitted"
      }
    },
    "fixChecklist": [],
    "recommendations": [ ... ]
  }
}`}
                      />
                      <p className="text-sm text-slate-500 mt-2">
                        Crawlability metrics include: <InlineCode>https</InlineCode>,{' '}
                        <InlineCode>robots_txt</InlineCode>, <InlineCode>waf_detection</InlineCode>,{' '}
                        <InlineCode>ttfb</InlineCode>, <InlineCode>xml_sitemap</InlineCode>,{' '}
                        <InlineCode>ai_meta_directives</InlineCode>,{' '}
                        <InlineCode>html_size</InlineCode>, <InlineCode>paywall</InlineCode>,{' '}
                        <InlineCode>llm_txt</InlineCode>, <InlineCode>alt_text</InlineCode>,{' '}
                        <InlineCode>internal_links</InlineCode>.
                      </p>
                      <p className="text-sm text-slate-500 mt-2">
                        When we cannot read or check robots.txt, <InlineCode>robots_txt</InlineCode>{' '}
                        has <InlineCode>accessUnverified: true</InlineCode>. Then{' '}
                        <InlineCode>aiCrawlersAllowed: true</InlineCode> is not a result: the access
                        is not known. <InlineCode>llm_txt</InlineCode> has the same field when we
                        cannot check /llms.txt. Then <InlineCode>isPresent: false</InlineCode> is
                        not a result. The field is left out when the file was checked.
                      </p>
                    </TabsContent>
                  </Tabs>

                  <div className="mt-4 space-y-3">
                    <p className="text-sm text-slate-600 font-medium">Fix checklist:</p>
                    <p className="text-sm text-slate-500">
                      The <InlineCode>fixChecklist</InlineCode> array contains actionable items
                      sorted by severity: <InlineCode>critical</InlineCode> →{' '}
                      <InlineCode>high</InlineCode> → <InlineCode>medium</InlineCode> →{' '}
                      <InlineCode>low</InlineCode>. Each item carries{' '}
                      <InlineCode>metric</InlineCode>, <InlineCode>category</InlineCode>,{' '}
                      <InlineCode>severity</InlineCode>, <InlineCode>problem</InlineCode> and{' '}
                      <InlineCode>fix</InlineCode>. Use this to build "what to fix first" UIs.
                    </p>
                    <p className="text-sm text-slate-500">
                      <InlineCode>severity: "critical"</InlineCode> is reserved for a problem that
                      caps the page score no matter how good everything else is: a firewall blocking
                      AI bots, a robots.txt rule blocking all crawlers, missing HTTPS, or a paywall.
                      Content findings never report <InlineCode>critical</InlineCode>, so a critical
                      item always means access is broken and should be fixed first.
                    </p>
                    <p className="text-sm text-slate-500">
                      <InlineCode>metric</InlineCode> is stable and shared across scopes - see{' '}
                      <a
                        href="#fix-scopes"
                        className="text-blue-600 underline underline-offset-2 hover:text-blue-800"
                      >
                        Fix Lists
                      </a>
                      .
                    </p>
                  </div>

                  <p className="text-sm text-slate-500 mt-3">
                    If the report is still in progress, returns <InlineCode>202</InlineCode> with
                    status information. If the report belongs to another user, returns{' '}
                    <InlineCode>404</InlineCode>.
                  </p>
                </Endpoint>

                {/* GET /reports/:id/status */}
                <Endpoint
                  method="GET"
                  path="/reports/:id/status"
                  description="Check analysis progress for a running or completed report."
                >
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "reportId": "acae9782-...",
    "scope": "full",
    "status": "analyzing",
    "progress": 65,
    "steps": {
      "fetch": "completed",
      "content_analysis": "in_progress",
      "crawlability_check": "pending",
      "ai_analysis": "pending"
    }
  }
}`}
                  />
                  <p className="text-sm text-slate-500 mt-2">
                    Status values: <InlineCode>queued</InlineCode> →{' '}
                    <InlineCode>analyzing</InlineCode> → <InlineCode>completed</InlineCode> |{' '}
                    <InlineCode>failed</InlineCode>
                  </p>
                  <p className="text-sm text-slate-500 mt-2">
                    While the status is <InlineCode>queued</InlineCode>, the response also has{' '}
                    <InlineCode>
                      {'"queue": { "position": 2, "estimatedStartSeconds": 12, "priority": true }'}
                    </InlineCode>
                    {withoutPlanSentences(
                      '. Position 1 is the next scan to start. The estimate comes from recent scan times, so treat it as a guide. Scans from paid plans start before free scans, and ',
                    )}
                    <CloudOnly>
                      <InlineCode>priority</InlineCode>
                    </CloudOnly>
                    {`${selfHost() ? '' : ' says whether this scan is one of them.'} A scan still waiting after 30 minutes fails, so you can start it again.`}
                  </p>
                </Endpoint>

                {/* GET /reports */}
                <Endpoint
                  method="GET"
                  path="/reports"
                  description="List your analysis reports with pagination and filtering."
                >
                  <p className="text-sm text-slate-600 font-medium">Query parameters:</p>
                  <SimpleTable
                    headers={['Param', 'Default', 'Description']}
                    rows={[
                      ['page', '1', 'Page number'],
                      ['limit', '20', 'Items per page (max 100)'],
                      ['status', '-', 'Filter: "completed", "failed", "analyzing"'],
                      ['since', '-', 'ISO date - reports created after this time'],
                      ['url', '-', 'Filter by analyzed URL (partial match)'],
                    ]}
                  />
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "reports": [
      {
        "reportId": "acae9782-...",
        "url": "https://example.com",
        "status": "completed",
        "scores": { "overall": 78, "content": 71, "crawlability": 85 },
        "createdAt": "2026-03-17T06:00:00Z"
      }
    ],
    "pagination": { "page": 1, "limit": 20, "total": 47, "totalPages": 3 }
  }
}`}
                  />
                </Endpoint>

                {/* GET /usage */}
                <Endpoint
                  method="GET"
                  path="/usage"
                  description={ownText(
                    'Check your current billing period usage.',
                    'See how many scans and API calls you made this month.',
                  )}
                >
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "plan": "${ownText('pro', 'selfhost')}",
    "billingPeriod": {
      "start": "2026-03-01T00:00:00Z",
      "end": "2026-03-31T23:59:59Z"
    },
    "reports": { "used": 142, ${ownText('"limit": 500, "remaining": 358', '"limit": null, "remaining": null')} },
    "apiCredits": { "used": 87, ${ownText('"limit": 200, "remaining": 113', '"limit": null, "remaining": null')} }
  }
}`}
                  />
                </Endpoint>

                {/* GET /usage/daily */}
                <Endpoint
                  method="GET"
                  path="/usage/daily"
                  description="Daily breakdown of API calls and reports for the current month."
                >
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "days": [
      { "date": "2026-03-01", "apiCalls": 12, "reports": 5 },
      { "date": "2026-03-02", "apiCalls": 8, "reports": 3 },
      { "date": "2026-03-03", "apiCalls": 23, "reports": 11 }
    ]
  }
}`}
                  />
                  <p className="text-sm text-slate-500 mt-2">
                    Only days with activity are included. Days with zero usage are omitted.
                  </p>
                </Endpoint>

                {/* GET /ping */}
                <Endpoint
                  method="GET"
                  path="/ping"
                  description="Health check endpoint. No authentication required."
                >
                  <CodeBlock
                    language="json"
                    code={`{
  "data": { "status": "ok", "version": "1.0", "timestamp": "2026-03-17T06:00:00Z" }
}`}
                  />
                </Endpoint>
              </div>
            </Section>

            {/* Fix lists: one concept, two scopes */}
            <Section id="fix-scopes" title="Fix Lists" icon={Code2}>
              <div className="space-y-6">
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <p className="text-slate-600">
                    GenReady produces one kind of finding at two scopes. Both describe the same
                    checks in the same vocabulary, so a consumer that reads one can read the other.
                  </p>

                  <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Table">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50">
                        <tr className="text-left">
                          <th className="px-3 py-2 font-medium text-slate-600">Scope</th>
                          <th className="px-3 py-2 font-medium text-slate-600">Where</th>
                          <th className="px-3 py-2 font-medium text-slate-600">Ranks by</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-t border-slate-100">
                          <td className="px-3 py-2 text-slate-700">Page</td>
                          <td className="px-3 py-2 text-slate-700">
                            <InlineCode>fixChecklist</InlineCode> on{' '}
                            <InlineCode>GET /reports/:id</InlineCode>
                          </td>
                          <td className="px-3 py-2 text-slate-700">Severity</td>
                        </tr>
                        <tr className="border-t border-slate-100">
                          <td className="px-3 py-2 text-slate-700">Site</td>
                          <td className="px-3 py-2 text-slate-700">
                            <InlineCode>actions</InlineCode> on{' '}
                            <InlineCode>GET /domains/:id/fix-plan</InlineCode>
                          </td>
                          <td className="px-3 py-2 text-slate-700">
                            Severity, then share of the site affected
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div>
                    <p className="text-sm text-slate-600 font-medium mb-1">Shared fields</p>
                    <p className="text-sm text-slate-500">
                      <InlineCode>severity</InlineCode>, <InlineCode>category</InlineCode>,{' '}
                      <InlineCode>metric</InlineCode>, <InlineCode>problem</InlineCode> and{' '}
                      <InlineCode>fix</InlineCode> are identical in name and meaning at both scopes.{' '}
                      <InlineCode>metric</InlineCode> is the join key: a robots.txt block is{' '}
                      <InlineCode>"AI Access Rules"</InlineCode> in both, so findings about the same
                      check can be correlated across scopes without parsing prose.
                    </p>
                  </div>

                  <div>
                    <p className="text-sm text-slate-600 font-medium mb-1">
                      Site-scope-only fields
                    </p>
                    <p className="text-sm text-slate-500">
                      A site plan adds <InlineCode>impactTier</InlineCode>,{' '}
                      <InlineCode>affectedPageCount</InlineCode>,{' '}
                      <InlineCode>confidence</InlineCode> and <InlineCode>verifyUrls</InlineCode>.
                      These describe prevalence across a site and have no meaning for a single page,
                      so they are absent rather than filled with placeholder values. It also adds
                      the <InlineCode>discovery</InlineCode> and{' '}
                      <InlineCode>agent_readiness</InlineCode> categories, which come from site-wide
                      checks such as llms.txt and agent standards.
                    </p>
                  </div>

                  <div>
                    <p className="text-sm text-slate-600 font-medium mb-1">
                      Reading <InlineCode>confidence</InlineCode>
                    </p>
                    <p className="text-sm text-slate-500">
                      Site analysis samples pages per section rather than scanning every URL, so{' '}
                      <InlineCode>affectedPageCount</InlineCode> can be an estimate. When{' '}
                      <InlineCode>confidence</InlineCode> is not <InlineCode>"exact"</InlineCode>,
                      treat the count as extrapolated from a sample, not as a measured fact.
                    </p>
                  </div>

                  <div>
                    <p className="text-sm text-slate-600 font-medium mb-1">Ordering</p>
                    <p className="text-sm text-slate-500">
                      <InlineCode>actions</InlineCode> arrives sorted by severity, then by share of
                      the site affected. Work it top down; do not re-sort it to find the first thing
                      worth doing.
                    </p>
                  </div>

                  <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
                    <p className="text-sm text-blue-900 font-medium">
                      Site endpoints need the <InlineCode>domain:read</InlineCode> scope
                    </p>
                    <p className="text-sm text-blue-800 mt-1">
                      Keys do not carry it by default, because a site plan covers every page of a
                      site rather than one report. Check "Read site data" when you create the key.
                      An older key cannot be upgraded - create a new one. Calling without the scope
                      returns <InlineCode>403 FORBIDDEN</InlineCode>.
                    </p>
                  </div>
                </div>

                <Endpoint
                  method="GET"
                  path="/api/v1/domains"
                  description="List the domains this account monitors."
                >
                  <CodeBlock
                    language="bash"
                    code={`curl ${BASE_URL}/api/v1/domains \\
  -H "Authorization: Bearer $GENREADY_API_KEY"`}
                  />
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "domains": [
      {
        "id": "11111111-...",
        "hostname": "example.com",
        "displayName": "Example",
        "verificationStatus": "verified",
        "createdAt": "2026-08-14T10:22:03.000Z",
        "fixPlanUrl": "/api/v1/domains/11111111-.../fix-plan"
      }
    ]
  },
  "meta": { "requestId": "req_...", "timestamp": "2026-09-03T09:00:00.000Z" }
}`}
                  />
                </Endpoint>

                <CloudOnly>
                  <Endpoint
                    method="GET"
                    path="/api/v1/clients"
                    description="Agency plans: list the clients of the account and the ids of their sites."
                  >
                    <p className="text-sm text-slate-600 mb-3">
                      Needs the <InlineCode>domain:read</InlineCode> scope. A key of the owner or of
                      a colleague works. A key limited to one site gets{' '}
                      <InlineCode>404 NOT_FOUND</InlineCode>, and a plan that is not Agency gets{' '}
                      <InlineCode>403 PLAN_REQUIRED</InlineCode>.
                    </p>
                    <CodeBlock
                      language="bash"
                      code={`curl ${BASE_URL}/api/v1/clients \\
  -H "Authorization: Bearer $GENREADY_API_KEY"`}
                    />
                    <CodeBlock
                      language="json"
                      code={`{
  "data": {
    "clients": [
      {
        "id": "33333333-...",
        "name": "Acme",
        "domainIds": ["11111111-..."],
        "createdAt": "2026-12-22T10:00:00.000Z"
      }
    ]
  },
  "meta": { "requestId": "req_...", "timestamp": "2026-12-23T09:00:00.000Z" }
}`}
                    />
                  </Endpoint>
                </CloudOnly>

                <CloudOnly>
                  <Endpoint
                    method="GET"
                    path="/api/v1/clients/:id/report"
                    description="Agency plans: download the white-label PDF report of one client, across all of its active sites."
                  >
                    <p className="text-sm text-slate-600 mb-3">
                      Answers <InlineCode>application/pdf</InlineCode>. It counts against the PDF
                      limit of {PDF_EXPORTS_PER_HOUR} exports an hour, shared with every other PDF.
                      The same scope and key rules as <InlineCode>GET /api/v1/clients</InlineCode>{' '}
                      apply.
                    </p>
                    <CodeBlock
                      language="bash"
                      code={`curl ${BASE_URL}/api/v1/clients/33333333-.../report \\
  -H "Authorization: Bearer $GENREADY_API_KEY" \\
  -o client-report.pdf`}
                    />
                  </Endpoint>
                </CloudOnly>

                <Endpoint
                  method="GET"
                  path="/api/v1/domains/:id/fix-plan"
                  description="The fix plan from the domain's most recent completed analysis."
                >
                  <CodeBlock
                    language="bash"
                    code={`curl ${BASE_URL}/api/v1/domains/11111111-.../fix-plan \\
  -H "Authorization: Bearer $GENREADY_API_KEY"`}
                  />
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "domainId": "11111111-...",
    "siteAnalysisId": "22222222-...",
    "generatedAt": "2026-09-03T09:00:00.000Z",
    "actions": [
      {
        "id": "issue-links-to-sources",
        "source": "issue",
        "metric": "Links to Sources",
        "title": "Fix Links to Sources (~12 pages)",
        "severity": "high",
        "impactTier": "medium",
        "category": "content",
        "affectedPageCount": 12,
        "confidence": "estimated",
        "problem": "...",
        "fix": "...",
        "verifyUrls": ["https://example.com/blog/a"]
      }
    ]
  },
  "meta": { "requestId": "req_...", "timestamp": "2026-09-03T09:00:00.000Z" }
}`}
                  />
                  <p className="text-sm text-slate-500">
                    A domain with no completed analysis returns{' '}
                    <InlineCode>404 NOT_FOUND</InlineCode>, as does a domain owned by another
                    account. Run one from the dashboard, or start one over the API with{' '}
                    <a
                      href="#fix-loop"
                      className="text-blue-600 underline underline-offset-2 hover:text-blue-800"
                    >
                      POST /domains/:id/site-analyses
                    </a>
                    .
                  </p>
                </Endpoint>

                <Endpoint
                  method="GET"
                  path="/api/v1/site-analyses/:id/fix-plan"
                  description="The plan for one specific run, by run id."
                >
                  <p className="text-sm text-slate-500">
                    Use it when you recorded a <InlineCode>siteAnalysisId</InlineCode> and want that
                    run back. Plans are recomputed on every request and none are stored, so this is
                    the only way to ask about a particular run.
                  </p>
                  <p className="text-sm text-slate-500 mt-3">
                    Both answers hold the same plan fields. This one adds{' '}
                    <InlineCode>status</InlineCode>, the state of the run, and{' '}
                    <InlineCode>error</InlineCode>, which says why the run has no result: the
                    robots.txt of the site stopped it, or no page could be scanned. Otherwise it is{' '}
                    <InlineCode>null</InlineCode>. The domain answer adds{' '}
                    <InlineCode>blockedRun</InlineCode> instead: the ID and the reason of a newer
                    run without a result, or <InlineCode>null</InlineCode>. In both,{' '}
                    <InlineCode>failedPages</InlineCode> is the number of pages that could not be
                    scanned.
                  </p>
                  <CodeBlock
                    language="bash"
                    code={`curl ${BASE_URL}/api/v1/site-analyses/22222222-.../fix-plan \\
  -H "Authorization: Bearer $GENREADY_API_KEY"`}
                  />
                </Endpoint>
              </div>
            </Section>

            {/* Verify and Fix: the agent fix loop */}
            <Section id="fix-loop" title="Verify and Fix" icon={Code2}>
              <p className="text-slate-600 mb-6">
                These endpoints close the loop an agent runs: scan, fix, then prove the fix against
                the live site. Every finding has a stable <InlineCode>id</InlineCode>, so the same
                problem keeps the same id from one scan to the next. The same operations are
                available as MCP tools; see the{' '}
                <a
                  href="/docs/mcp"
                  className="text-blue-600 underline underline-offset-2 hover:text-blue-800"
                >
                  MCP docs
                </a>
                .
              </p>
              <div className="space-y-6">
                <Endpoint
                  method="POST"
                  path="/api/v1/domains/:id/site-analyses"
                  description="Scan a whole verified site without a person in the loop."
                >
                  <p className="text-sm text-slate-600">
                    {
                      'Discovers pages, picks the highest-impact ones (homepage first, utility pages last) and scans them. '
                    }
                    <CloudOnly>
                      <strong>A site analysis uses no API credits</strong>
                    </CloudOnly>
                    {ownText(
                      ': each site gets one analysis a week. Cap the pages of a run with',
                      `There is no limit on the number of analyses. One analysis scans up to ${PLANS.selfhost.siteAnalysisPageCap.toLocaleString('en-US')} pages. To scan fewer, use`,
                    )}{' '}
                    <InlineCode>curation.maxPages</InlineCode>. Needs the{' '}
                    <InlineCode>site:analyze</InlineCode> scope, which is off by default. Returns{' '}
                    <InlineCode>202</InlineCode> with a <InlineCode>siteAnalysisId</InlineCode>;
                    read the result from <InlineCode>GET /site-analyses/:id/fix-plan</InlineCode>.
                  </p>
                  <CodeBlock
                    language="bash"
                    code={`curl -X POST ${BASE_URL}/api/v1/domains/11111111-.../site-analyses \\
  -H "Authorization: Bearer $GENREADY_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"curation": {"mode": "auto", "maxPages": 25}}'`}
                  />
                </Endpoint>

                <Endpoint
                  method="POST"
                  path="/api/v1/findings/verify"
                  description={ownText(
                    'Check whether fixes landed, with one fetch per finding instead of a paid re-scan.',
                    'Check whether fixes landed, with one fetch per finding instead of a new scan.',
                  )}
                >
                  <p className="text-sm text-slate-600">
                    Name exactly one of <InlineCode>reportId</InlineCode>,{' '}
                    <InlineCode>domainId</InlineCode> or <InlineCode>siteAnalysisId</InlineCode>,
                    and optionally the <InlineCode>findingIds</InlineCode> to check. Each result is{' '}
                    <InlineCode>verified</InlineCode>, <InlineCode>still_failing</InlineCode> or{' '}
                    <InlineCode>unverifiable</InlineCode> (with a <InlineCode>reason</InlineCode>{' '}
                    {ownText(
                      'saying what would prove it). Included with paid plans, up to 500 checks a day, and it uses no credits.',
                      'saying what would prove it). You can make up to 500 checks a day.',
                    )}
                  </p>
                  <CodeBlock
                    language="bash"
                    code={`curl -X POST ${BASE_URL}/api/v1/findings/verify \\
  -H "Authorization: Bearer $GENREADY_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"reportId": "acae9782-..."}'`}
                  />
                </Endpoint>

                <Endpoint
                  method="PATCH"
                  path="/api/v1/findings/:id"
                  description="Record what you did about a finding."
                >
                  <p className="text-sm text-slate-600">
                    Set <InlineCode>status</InlineCode> to <InlineCode>fixed_pending</InlineCode>{' '}
                    after shipping a fix, <InlineCode>ignored</InlineCode> with a{' '}
                    <InlineCode>reason</InlineCode>, or back to <InlineCode>open</InlineCode>.{' '}
                    <InlineCode>verified</InlineCode> can't be set here: it is earned by calling{' '}
                    <InlineCode>POST /findings/verify</InlineCode> after deploying.
                  </p>
                  <CodeBlock
                    language="bash"
                    code={`curl -X PATCH ${BASE_URL}/api/v1/findings/robots.gptbot_blocked~a1b2c3d4e5f6a7b8 \\
  -H "Authorization: Bearer $GENREADY_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"status": "fixed_pending"}'`}
                  />
                </Endpoint>

                <Endpoint
                  method="GET"
                  path="/api/v1/artifacts/:kind"
                  description="Get a robots.txt, llms.txt or JSON-LD block to commit."
                >
                  <p className="text-sm text-slate-600">
                    <InlineCode>kind</InlineCode> is <InlineCode>robots_txt</InlineCode>,{' '}
                    <InlineCode>llms_txt</InlineCode> or <InlineCode>jsonld</InlineCode>. Pass{' '}
                    <InlineCode>reportId</InlineCode> for a page, or{' '}
                    <InlineCode>domainId</InlineCode>
                    {withoutPlanSentences(
                      " for a site (JSON-LD is per page). Anything GenReady didn't measure comes back as a TODO for a person, never a guess, and a generated robots.txt never widens crawler access. Included with paid plans, no credits.",
                    )}
                  </p>
                  <CodeBlock
                    language="bash"
                    code={`curl "${BASE_URL}/api/v1/artifacts/robots_txt?domainId=11111111-..." \\
  -H "Authorization: Bearer $GENREADY_API_KEY"`}
                  />
                </Endpoint>
              </div>
            </Section>

            {/* Webhook Endpoints */}
            <Section id="webhook-endpoints" title="Webhooks" icon={Webhook}>
              <div className="space-y-6">
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <p className="text-slate-600">
                    Register webhook URLs to receive notifications when analyses complete - no
                    polling required. Manage webhooks via the CRUD endpoints below, and verify
                    payloads with the signing secret returned at creation.
                  </p>
                  <SimpleTable
                    headers={['Event', 'When it fires']}
                    rows={[
                      [
                        'report.completed',
                        'An analysis finished. The default when you name no events.',
                      ],
                      ['report.failed', 'An analysis could not complete.'],
                      [
                        'finding.regressed',
                        'A finding that verification proved fixed is failing again. Never fires on a first scan.',
                      ],
                    ]}
                  />
                  <div>
                    <p className="text-sm text-slate-600 font-medium mb-2">
                      Webhook payload format:
                    </p>
                    <CodeBlock
                      language="json"
                      code={`{
  "event": "report.completed",
  "reportId": "acae9782-...",
  "url": "https://example.com/page",
  "scope": "full",
  "scores": { "overall": 78, "content": 71, "crawlability": 85 },
  "reportUrl": "${BASE_URL}/api/v1/reports/acae9782-...",
  "timestamp": "2026-03-17T06:01:30Z"
}`}
                    />
                  </div>

                  <div>
                    <p className="text-sm text-slate-600 font-medium mb-2">
                      Signature verification:
                    </p>
                    <p className="text-sm text-slate-500 mb-3">
                      Every webhook includes an <InlineCode>X-GenReady-Timestamp</InlineCode> and an{' '}
                      <InlineCode>X-GenReady-Signature</InlineCode> header. The signature is an
                      HMAC-SHA256 of the timestamp, a dot and the raw request body, made with the{' '}
                      <InlineCode>secret</InlineCode> returned when you created the webhook. Read
                      the body as raw bytes, before any JSON parsing, and reject deliveries whose
                      timestamp is more than 5 minutes old.
                    </p>
                    <Tabs defaultValue="node">
                      <TabsList>
                        <TabsTrigger value="node">Node.js</TabsTrigger>
                        <TabsTrigger value="python">Python</TabsTrigger>
                      </TabsList>
                      <TabsContent value="node">
                        <CodeBlock
                          language="javascript"
                          code={`const crypto = require('crypto');

// rawBody: the request body exactly as received (a Buffer or string).
function verifyWebhook(rawBody, headers, secret) {
  const timestamp = headers['x-genready-timestamp'];
  const signature = headers['x-genready-signature'] || '';
  const expected =
    'sha256=' +
    crypto
      .createHmac('sha256', secret)
      .update(\`\${timestamp}.\${rawBody}\`)
      .digest('hex');
  const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) < 300;
  return (
    fresh &&
    signature.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
  );
}`}
                        />
                      </TabsContent>
                      <TabsContent value="python">
                        <CodeBlock
                          language="python"
                          code={`import hashlib, hmac, time

# raw_body: the request body exactly as received, as bytes.
def verify_webhook(raw_body: bytes, headers, secret: str) -> bool:
    timestamp = headers["X-GenReady-Timestamp"]
    signature = headers.get("X-GenReady-Signature", "")
    signed = timestamp.encode() + b"." + raw_body
    expected = "sha256=" + hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()
    fresh = abs(time.time() - int(timestamp)) < 300
    return fresh and hmac.compare_digest(expected, signature)`}
                        />
                      </TabsContent>
                    </Tabs>
                  </div>

                  <div className="bg-slate-50 rounded-lg p-4">
                    <p className="text-sm text-slate-600">
                      <strong>Retry behavior:</strong> A delivery that gets no 2xx response is
                      retried 3 times, after about 30 seconds, 2 minutes and 10 minutes. Each retry
                      carries a new timestamp and signature. Webhook URLs must be HTTPS.
                    </p>
                  </div>
                </div>

                {/* POST /webhooks */}
                <Endpoint
                  method="POST"
                  path="/webhooks"
                  description="Create a new webhook. The signing secret is returned only once - store it securely."
                >
                  <p className="text-sm text-slate-600 font-medium">Request body:</p>
                  <CodeBlock
                    language="json"
                    code={`{
  "url": "https://your-app.com/hooks/genready",
  "events": ["report.completed"]
}`}
                  />
                  <p className="text-sm text-slate-600 font-medium mt-4">Response (201):</p>
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "id": "d290f1ee-6c54-4b01-90e6-d701748f0851",
    "apiKeyId": "key-id-...",
    "url": "https://your-app.com/hooks/genready",
    "secret": "whsec_abc123...",
    "events": ["report.completed"],
    "active": true,
    "createdAt": "2026-03-17T06:00:00Z"
  }
}`}
                  />
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mt-3 flex gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <p className="text-sm text-amber-800">
                      The <InlineCode>secret</InlineCode> is shown only at creation. You'll need it
                      to verify webhook signatures.
                    </p>
                  </div>
                </Endpoint>

                {/* GET /webhooks */}
                <Endpoint method="GET" path="/webhooks" description="List all your webhooks.">
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "webhooks": [
      {
        "id": "d290f1ee-...",
        "apiKeyId": "key-id-...",
        "url": "https://your-app.com/hooks/genready",
        "secret": "whsec_****",
        "events": ["report.completed"],
        "active": true,
        "failCount": 0,
        "lastDeliveryAt": "2026-03-17T06:01:30Z",
        "lastDeliveryStatus": 200,
        "createdAt": "2026-03-17T06:00:00Z",
        "updatedAt": "2026-03-17T06:00:00Z"
      }
    ]
  }
}`}
                  />
                  <p className="text-sm text-slate-500 mt-2">
                    The <InlineCode>secret</InlineCode> is always masked (
                    <InlineCode>whsec_****</InlineCode>) - it's only shown once at creation.
                  </p>
                </Endpoint>

                {/* PATCH /webhooks/:id */}
                <Endpoint
                  method="PATCH"
                  path="/webhooks/:id"
                  description="Update a webhook's URL, events, or active status."
                >
                  <p className="text-sm text-slate-600 font-medium">
                    Request body (all fields optional):
                  </p>
                  <CodeBlock
                    language="json"
                    code={`{
  "url": "https://your-app.com/hooks/new-endpoint",
  "events": ["report.completed"],
  "active": false
}`}
                  />
                  <p className="text-sm text-slate-600 font-medium mt-4">Response (200):</p>
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "id": "d290f1ee-...",
    "apiKeyId": "key-id-...",
    "url": "https://your-app.com/hooks/new-endpoint",
    "secret": "whsec_****",
    "events": ["report.completed"],
    "active": false,
    "failCount": 0,
    "updatedAt": "2026-03-17T07:00:00Z"
  }
}`}
                  />
                </Endpoint>

                {/* DELETE /webhooks/:id */}
                <Endpoint
                  method="DELETE"
                  path="/webhooks/:id"
                  description="Delete a webhook permanently."
                >
                  <CodeBlock
                    language="json"
                    code={`{
  "data": { "deleted": true }
}`}
                  />
                </Endpoint>

                {/* GET /webhooks/:id/deliveries */}
                <Endpoint
                  method="GET"
                  path="/webhooks/:id/deliveries"
                  description="View delivery history for a webhook (paginated)."
                >
                  <p className="text-sm text-slate-600 font-medium">Query parameters:</p>
                  <SimpleTable
                    headers={['Param', 'Default', 'Description']}
                    rows={[
                      ['page', '1', 'Page number'],
                      ['limit', '20', 'Items per page (max 100)'],
                    ]}
                  />
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "deliveries": [
      {
        "id": "del-uuid-...",
        "event": "report.completed",
        "reportId": "acae9782-...",
        "statusCode": 200,
        "responseBody": "OK",
        "attempt": 1,
        "durationMs": 142,
        "deliveredAt": "2026-03-17T06:01:30Z"
      }
    ],
    "pagination": { "page": 1, "limit": 20, "total": 5, "totalPages": 1 }
  }
}`}
                  />
                </Endpoint>

                {/* POST /webhooks/:id/test */}
                <Endpoint
                  method="POST"
                  path="/webhooks/:id/test"
                  description="Send a test webhook payload to verify your endpoint."
                >
                  <CodeBlock
                    language="json"
                    code={`{
  "data": {
    "success": true,
    "statusCode": 200,
    "durationMs": 87,
    "responseBody": "OK"
  }
}`}
                  />
                </Endpoint>
              </div>
            </Section>

            {/* Rate Limits */}
            <Section id="rate-limits" title="Rate Limits" icon={Gauge}>
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <p className="text-slate-600">
                  All API key users share the same rate limit:{' '}
                  <strong>60 requests per minute</strong>.
                </p>
                <SimpleTable
                  headers={['Limit', 'Value']}
                  rows={[
                    ['Requests per minute', '60'],
                    ['Rate limit window', '1 minute (sliding)'],
                  ]}
                />

                <CloudOnly>
                  <p className="text-sm text-slate-500">
                    Higher rate limits for Business and Enterprise plans are planned for the future.
                    API credit quotas vary by plan - check <InlineCode>GET /usage</InlineCode> for
                    your current limits.
                  </p>
                </CloudOnly>

                <div>
                  <p className="text-sm text-slate-600 font-medium mb-2">Rate limit headers:</p>
                  <p className="text-sm text-slate-500 mb-3">
                    Every API response includes these headers:
                  </p>
                  <SimpleTable
                    headers={['Header', 'Description']}
                    rows={[
                      ['RateLimit-Limit', 'Maximum requests per minute'],
                      ['RateLimit-Remaining', 'Requests remaining in current window'],
                      ['RateLimit-Reset', 'Seconds until the window resets'],
                    ]}
                  />
                </div>

                <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex gap-3">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <p className="text-sm text-amber-800">
                    When rate limited, you'll receive a <InlineCode>429</InlineCode> response. Wait
                    60 seconds before retrying.
                  </p>
                </div>
              </div>
            </Section>

            {/* Errors */}
            <Section id="errors" title="Error Handling" icon={AlertTriangle}>
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <div>
                  <p className="text-sm text-slate-600 font-medium mb-2">Error envelope:</p>
                  <CodeBlock
                    language="json"
                    code={`{
  "error": {
    "code": "RATE_LIMITED",
    "message": "Too many requests. Please slow down.",
    "details": { "retryAfterSeconds": 60 }
  },
  "meta": {
    "requestId": "req_abc123",
    "timestamp": "2026-03-17T06:00:00Z"
  }
}`}
                  />
                </div>

                <div>
                  <p className="text-sm text-slate-600 font-medium mb-2">Common error codes:</p>
                  <SimpleTable
                    headers={['Code', 'Status', 'Description']}
                    rows={[
                      ['UNAUTHORIZED', '401', 'Missing or invalid API key'],
                      ['INVALID_URL', '400', 'URL failed validation (malformed, private IP, etc.)'],
                      ['INVALID_SCOPE', '400', 'Scope must be full, content, or crawlability'],
                      ['INVALID_ID', '400', 'Report/webhook ID is not a valid UUID'],
                      ['VALIDATION_ERROR', '400', 'Request body failed validation'],
                      ...inCloud(['CREDITS_EXHAUSTED', '402', 'Monthly API credits used up']),
                      ['NOT_FOUND', '404', 'Report or webhook not found'],
                      ['RATE_LIMITED', '429', 'Too many requests - check rate limit headers'],
                      ['INTERNAL_ERROR', '500', 'Something went wrong on our end'],
                    ]}
                  />
                </div>

                <p className="text-sm text-slate-500">
                  Every error response includes a <InlineCode>meta.requestId</InlineCode>
                  {ownText(
                    ' - include it when contacting support.',
                    ' - include it when you report a problem.',
                  )}
                </p>
              </div>
            </Section>

            {/* Code Examples */}
            <Section id="examples" title="Code Examples" icon={BookOpen}>
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <Tabs defaultValue="curl">
                  <div className="border-b border-slate-200 px-5 pt-4">
                    <TabsList>
                      <TabsTrigger value="curl">cURL</TabsTrigger>
                      <TabsTrigger value="python">Python</TabsTrigger>
                      <TabsTrigger value="javascript">JavaScript</TabsTrigger>
                      <TabsTrigger value="node">Node.js</TabsTrigger>
                    </TabsList>
                  </div>
                  <div className="p-5">
                    <TabsContent value="curl">
                      <CodeBlock
                        code={`# Synchronous analysis (simplest)
curl -X POST ${BASE_URL}/api/v1/analyze \\
  -H "Authorization: Bearer gr_live_xxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://example.com", "options": {"waitForCompletion": true}}'

# Async analysis
curl -X POST ${BASE_URL}/api/v1/analyze \\
  -H "Authorization: Bearer gr_live_xxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://example.com"}'

# Poll status
curl ${BASE_URL}/api/v1/reports/REPORT_ID/status \\
  -H "Authorization: Bearer gr_live_xxxxx"

# Get report
curl ${BASE_URL}/api/v1/reports/REPORT_ID \\
  -H "Authorization: Bearer gr_live_xxxxx"

# Content-only analysis
curl -X POST ${BASE_URL}/api/v1/analyze \\
  -H "Authorization: Bearer gr_live_xxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://example.com", "scope": "content"}'`}
                      />
                    </TabsContent>
                    <TabsContent value="python">
                      <CodeBlock
                        language="python"
                        code={`import os
import requests

# Keep the key out of your source. Set GENREADY_API_KEY in the environment.
API_KEY = os.environ["GENREADY_API_KEY"]
BASE = "${BASE_URL}/api/v1"
headers = {"Authorization": f"Bearer {API_KEY}"}

# Simplest: synchronous analysis
resp = requests.post(f"{BASE}/analyze",
    headers=headers,
    json={
        "url": "https://example.com",
        "options": {"waitForCompletion": True}
    })
report = resp.json()["data"]
print(f"AI Readiness Score: {report['scores']['overall']}/100")

# Check fix checklist
for item in report.get("fixChecklist", []):
    print(f"[{item['severity']}] {item['metric']}: {item['problem']}")
    print(f"  Fix: {item['fix']}")`}
                      />
                    </TabsContent>
                    <TabsContent value="javascript">
                      <CodeBlock
                        language="javascript"
                        code={`// Keep the key server-side. Never ship it to a browser bundle.
const API_KEY = process.env.GENREADY_API_KEY;
const BASE = '${BASE_URL}/api/v1';
const headers = {
  'Authorization': \`Bearer \${API_KEY}\`,
  'Content-Type': 'application/json'
};

// Synchronous - wait for completion
const resp = await fetch(\`\${BASE}/analyze\`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    url: 'https://example.com',
    options: { waitForCompletion: true }
  })
});
const { data } = await resp.json();
console.log(\`Score: \${data.scores.overall}/100\`);

// Show fix checklist
data.fixChecklist?.forEach(item => {
  console.log(\`[\${item.severity}] \${item.metric}: \${item.problem}\`);
});`}
                      />
                    </TabsContent>
                    <TabsContent value="node">
                      <CodeBlock
                        language="javascript"
                        code={`// Keep the key server-side. Never ship it to a browser bundle.
const API_KEY = process.env.GENREADY_API_KEY;
const BASE = '${BASE_URL}/api/v1';
const headers = {
  'Authorization': \`Bearer \${API_KEY}\`,
  'Content-Type': 'application/json'
};

// Submit analysis (async)
const analyzeResp = await fetch(\`\${BASE}/analyze\`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ url: 'https://example.com' })
});
const { data: { reportId } } = await analyzeResp.json();

// Poll until complete
let status;
do {
  await new Promise(r => setTimeout(r, 3000));
  const statusResp = await fetch(
    \`\${BASE}/reports/\${reportId}/status\`,
    { headers }
  );
  status = (await statusResp.json()).data.status;
} while (status !== 'completed' && status !== 'failed');

// Get report
const reportResp = await fetch(
  \`\${BASE}/reports/\${reportId}\`,
  { headers }
);
const report = await reportResp.json();
console.log(\`AI Readiness Score: \${report.data.scores.overall}/100\`);`}
                      />
                    </TabsContent>
                  </div>
                </Tabs>
              </div>
            </Section>

            {/* Playground */}
            <Section id="playground" title="API Playground" icon={Terminal}>
              <ApiPlayground />
            </Section>

            {/* SDKs */}
            <Section id="sdks" title="SDKs">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex items-center gap-2 mb-3">
                  <Badge variant="outline">Coming Soon</Badge>
                </div>
                <p className="text-slate-600 mb-2">
                  Official Python and Node.js SDKs are in development.
                </p>
                <p className="text-sm text-slate-500">
                  In the meantime, the REST API works great with any HTTP library. See the{' '}
                  <a
                    href="#examples"
                    className="text-blue-600 underline underline-offset-2 hover:text-blue-800"
                  >
                    code examples
                  </a>{' '}
                  above for quick integration patterns.
                </p>
              </div>
            </Section>
          </main>
        </div>
      </div>

      <Footer />
    </div>
  );
}
