import { useState, useEffect } from "react";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChevronRight, Copy, Check, Key, Terminal, MessageSquare, Wrench, AlertCircle, ExternalLink, ArrowRight, Cpu } from "lucide-react";
import { Link } from "wouter";
import { setPageSEO } from "@/lib/seo";

/* ─── Code Block Component ─── */
function CodeBlock({ code, language = "" }: { code: string; language?: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="relative group">
      <pre className="bg-slate-900 text-slate-100 rounded-lg p-4 overflow-x-auto text-sm leading-relaxed font-mono">
        {language && <span className="text-slate-500 text-xs absolute top-2 left-4">{language}</span>}
        <code>{code}</code>
      </pre>
      <button
        onClick={handleCopy}
        className="absolute top-2 right-2 p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 opacity-0 group-hover:opacity-100 transition-opacity"
        title="Copy to clipboard"
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}

function InlineCode({ children }: { children: React.ReactNode }) {
  return <code className="bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded text-sm font-mono">{children}</code>;
}

function Section({ id, title, icon: Icon, children }: { id: string; title: string; icon?: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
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

/* ─── Step component ─── */
function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4">
      <div className="shrink-0">
        <span className="w-7 h-7 rounded-full bg-blue-100 text-blue-700 text-sm font-bold flex items-center justify-center">{number}</span>
      </div>
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-slate-900 mb-2">{title}</p>
        {children}
      </div>
    </div>
  );
}

/* ─── Tool card ─── */
function ToolCard({ name, description, params, example }: { name: string; description: string; params: { name: string; type: string; required: boolean; description: string }[]; example: string }) {
  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden">
      <div className="bg-slate-50 px-5 py-4 border-b border-slate-200">
        <code className="text-sm font-mono font-bold text-blue-700">{name}</code>
        <p className="text-sm text-slate-600 mt-1">{description}</p>
      </div>
      <div className="p-5 space-y-4">
        <div>
          <p className="text-sm text-slate-600 font-medium mb-2">Parameters:</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className="text-left py-2 px-3 font-semibold text-slate-700">Name</th>
                  <th className="text-left py-2 px-3 font-semibold text-slate-700">Type</th>
                  <th className="text-left py-2 px-3 font-semibold text-slate-700">Required</th>
                  <th className="text-left py-2 px-3 font-semibold text-slate-700">Description</th>
                </tr>
              </thead>
              <tbody>
                {params.map((p, i) => (
                  <tr key={i} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 px-3"><InlineCode>{p.name}</InlineCode></td>
                    <td className="py-2 px-3 text-slate-500">{p.type}</td>
                    <td className="py-2 px-3 text-slate-500">{p.required ? "Yes" : "No"}</td>
                    <td className="py-2 px-3 text-slate-600">{p.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <p className="text-sm text-slate-600 font-medium mb-2">Example prompt:</p>
          <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3">
            <p className="text-sm text-blue-800 italic">"{example}"</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Sidebar nav ─── */
const navItems = [
  { id: "what-is-mcp", label: "What is MCP?" },
  { id: "installation", label: "Installation" },
  { id: "tools", label: "Available Tools" },
  { id: "conversations", label: "Example Conversations" },
  { id: "troubleshooting", label: "Troubleshooting" },
];

export default function McpDocs() {
  const [activeSection, setActiveSection] = useState("what-is-mcp");

  useEffect(() => {
    setPageSEO({
      title: "MCP Server Installation Guide — GenReady",
      description: "Connect AI agents directly to GenReady. Analyze websites from Claude Desktop, Cursor, Windsurf, and any MCP-compatible tool.",
      path: "/docs/mcp",
    });
  }, []);

  useEffect(() => {
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.text = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: "GenReady MCP Server Installation Guide",
      description: "Connect AI agents to GenReady via the Model Context Protocol.",
      url: "https://genready.ai/docs/mcp",
    });
    document.head.appendChild(script);
    return () => { document.head.removeChild(script); };
  }, []);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveSection(entry.target.id);
        }
      },
      { rootMargin: "-20% 0px -70% 0px" }
    );
    navItems.forEach(({ id }) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />

      {/* Hero */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
          <div className="flex items-center gap-2 text-sm text-slate-500 mb-4">
            <Link href="/" className="hover:text-slate-700 transition-colors">Home</Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <Link href="/docs/api" className="hover:text-slate-700 transition-colors">Docs</Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <span className="text-slate-800 font-medium">MCP Server</span>
          </div>
          <div className="max-w-3xl">
            <div className="flex items-center gap-3 mb-3 flex-wrap">
              <h1 className="text-3xl sm:text-4xl font-bold text-slate-900">GenReady MCP Server</h1>
              <Badge className="bg-purple-100 text-purple-800 hover:bg-purple-100">Model Context Protocol</Badge>
            </div>
            <p className="text-lg text-slate-600 mb-6">
              Connect AI agents directly to GenReady. Analyze websites from Claude Desktop, Cursor, Windsurf, and any MCP-compatible tool.
            </p>
            <div className="flex flex-wrap gap-3">
              <Link href="/api-keys">
                <Button className="gap-2">
                  <Key className="w-4 h-4" />
                  Get API Key
                </Button>
              </Link>
              <Link href="/docs/api">
                <Button variant="outline" className="gap-2">
                  <Terminal className="w-4 h-4" />
                  REST API Docs
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 flex-1 w-full">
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
                      ? "bg-blue-50 text-blue-700 font-medium"
                      : "text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                  }`}
                >
                  {label}
                </a>
              ))}
            </nav>
          </aside>

          {/* Main content */}
          <main className="flex-1 min-w-0 space-y-12">
            {/* What is MCP */}
            <Section id="what-is-mcp" title="What is MCP?" icon={Cpu}>
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <p className="text-slate-600">
                  The <strong>Model Context Protocol (MCP)</strong> is an open standard that lets AI assistants connect to external tools and data sources. Think of it as a USB port for AI — plug in GenReady, and your AI agent can analyze websites directly.
                </p>
                <p className="text-slate-600">
                  Instead of copying URLs and pasting results, just ask your AI assistant to analyze a website. GenReady handles the rest.
                </p>
                <a
                  href="https://modelcontextprotocol.io"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm text-blue-600 hover:text-blue-700 font-medium"
                >
                  Learn more about MCP <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </Section>

            {/* Installation */}
            <Section id="installation" title="Installation" icon={Wrench}>
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <Tabs defaultValue="claude">
                  <div className="border-b border-slate-200 px-5 pt-4">
                    <TabsList>
                      <TabsTrigger value="claude">Claude Desktop</TabsTrigger>
                      <TabsTrigger value="cursor">Cursor</TabsTrigger>
                      <TabsTrigger value="sse">Remote SSE</TabsTrigger>
                    </TabsList>
                  </div>

                  <div className="p-5">
                    {/* Claude Desktop */}
                    <TabsContent value="claude">
                      <div className="space-y-6">
                        <Step number={1} title="Get your API key">
                          <p className="text-sm text-slate-600">
                            Create an API key at{" "}
                            <Link href="/api-keys" className="text-blue-600 hover:underline">genready.ai/api-keys</Link>.
                            Copy it — you'll need it in step 3.
                          </p>
                        </Step>

                        <Step number={2} title="Open Claude Desktop settings">
                          <p className="text-sm text-slate-600">
                            Go to <strong>Settings → Developer → Edit Config</strong> to open your <InlineCode>claude_desktop_config.json</InlineCode> file.
                          </p>
                        </Step>

                        <Step number={3} title="Add the GenReady MCP server">
                          <p className="text-sm text-slate-600 mb-3">
                            Add the following to your config file (replace the API key with your own):
                          </p>
                          <CodeBlock language="json" code={`{
  "mcpServers": {
    "genready": {
      "command": "npx",
      "args": ["@genready/mcp-server"],
      "env": {
        "GENREADY_API_KEY": "gr_live_your_key_here"
      }
    }
  }
}`} />
                        </Step>

                        <Step number={4} title="Restart Claude Desktop">
                          <p className="text-sm text-slate-600">
                            Close and reopen Claude Desktop. The GenReady tools will appear in the tools menu (hammer icon).
                          </p>
                        </Step>

                        <Step number={5} title="Start analyzing!">
                          <p className="text-sm text-slate-600">
                            Try asking: <em>"Analyze https://example.com for AI readiness"</em>
                          </p>
                        </Step>
                      </div>
                    </TabsContent>

                    {/* Cursor */}
                    <TabsContent value="cursor">
                      <div className="space-y-6">
                        <Step number={1} title="Get your API key">
                          <p className="text-sm text-slate-600">
                            Create an API key at{" "}
                            <Link href="/api-keys" className="text-blue-600 hover:underline">genready.ai/api-keys</Link>.
                          </p>
                        </Step>

                        <Step number={2} title="Open Cursor MCP settings">
                          <p className="text-sm text-slate-600">
                            Go to <strong>Cursor Settings → MCP</strong> and add a new MCP server.
                          </p>
                        </Step>

                        <Step number={3} title="Add the GenReady server config">
                          <CodeBlock language="json" code={`{
  "mcpServers": {
    "genready": {
      "command": "npx",
      "args": ["@genready/mcp-server"],
      "env": {
        "GENREADY_API_KEY": "gr_live_your_key_here"
      }
    }
  }
}`} />
                        </Step>

                        <Step number={4} title="Restart Cursor">
                          <p className="text-sm text-slate-600">
                            Restart Cursor to load the new MCP server. GenReady tools will be available in agent mode.
                          </p>
                        </Step>
                      </div>
                    </TabsContent>

                    {/* Remote SSE */}
                    <TabsContent value="sse">
                      <div className="space-y-4">
                        <p className="text-sm text-slate-600">
                          For cloud-based or custom MCP clients that support remote connections via Server-Sent Events:
                        </p>
                        <CodeBlock language="json" code={`{
  "mcpServers": {
    "genready": {
      "url": "https://genready.ai/mcp/sse",
      "headers": {
        "Authorization": "Bearer gr_live_your_key_here"
      }
    }
  }
}`} />
                        <p className="text-sm text-slate-500">
                          This connects directly to GenReady's hosted MCP endpoint — no local installation needed. Uses the same API key authentication and credits as the REST API.
                        </p>
                      </div>
                    </TabsContent>
                  </div>
                </Tabs>
              </div>
            </Section>

            {/* Available Tools */}
            <Section id="tools" title="Available Tools" icon={Wrench}>
              <div className="space-y-6">
                <ToolCard
                  name="analyze_website"
                  description="Analyze a website's readiness for AI search engines. Returns an AI readiness score with detailed breakdown and actionable recommendations."
                  params={[
                    { name: "url", type: "string", required: true, description: "The full URL to analyze (e.g., https://example.com/page)" },
                    { name: "scope", type: "string", required: false, description: '"full" (default), "content" (quality only), or "crawlability" (technical only)' },
                    { name: "wait", type: "boolean", required: false, description: "Wait for analysis to complete (default: true)" },
                  ]}
                  example="Analyze https://example.com for AI readiness"
                />

                <ToolCard
                  name="get_report"
                  description="Retrieve a previously generated AI readiness report by its ID."
                  params={[
                    { name: "report_id", type: "string", required: true, description: "The report ID returned from analyze_website" },
                  ]}
                  example="Get the report for ID acae9782-f6aa-46d0-ae79-8aca8eb5a3bf"
                />

                <ToolCard
                  name="check_status"
                  description="Check the progress of a running analysis. Returns completion percentage and step-by-step status."
                  params={[
                    { name: "report_id", type: "string", required: true, description: "The report ID to check" },
                  ]}
                  example="Check the status of analysis acae9782-f6aa-46d0-ae79-8aca8eb5a3bf"
                />
              </div>
            </Section>

            {/* Example Conversations */}
            <Section id="conversations" title="Example Conversations" icon={MessageSquare}>
              <div className="space-y-4">
                {[
                  {
                    prompt: "Is my website ready for AI search engines? Check https://mysite.com",
                    response: "I'll run a full AI readiness analysis on your site. The analysis checks both content quality and technical crawlability...\n\n**Overall Score: 72/100** — Your site has good technical foundations but could improve content structure for better AI citation."
                  },
                  {
                    prompt: "Just run a crawlability check on https://mysite.com after my deploy",
                    response: "Running a technical crawlability check (faster and cheaper than a full scan)...\n\n**Crawlability Score: 88/100** ✅ HTTPS, robots.txt, and SSR all look good. One issue: your sitemap lastmod dates are stale."
                  },
                  {
                    prompt: "Check the status of my analysis and then get the full report",
                    response: "Let me check... The analysis is complete (100%). Retrieving the full report now.\n\n**AI Readiness Report — mysite.com**\nOverall: 72 | Content: 65 | Crawlability: 79\n\nTop recommendations:\n1. Add more cited statistics to key pages\n2. Implement FAQ schema markup\n3. Improve heading structure on /blog posts"
                  },
                ].map((conv, i) => (
                  <div key={i} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="bg-slate-50 px-5 py-3 border-b border-slate-200">
                      <p className="text-sm font-medium text-slate-900">
                        <span className="text-blue-600">You:</span> {conv.prompt}
                      </p>
                    </div>
                    <div className="px-5 py-4">
                      <p className="text-sm text-slate-600 whitespace-pre-line">
                        <span className="font-medium text-slate-800">Claude:</span> {conv.response}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </Section>

            {/* Troubleshooting */}
            <Section id="troubleshooting" title="Troubleshooting" icon={AlertCircle}>
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                {[
                  {
                    issue: '"GENREADY_API_KEY not set"',
                    fix: <>Make sure the <InlineCode>GENREADY_API_KEY</InlineCode> environment variable is set in your MCP config. The key must start with <InlineCode>gr_live_</InlineCode> or <InlineCode>gr_test_</InlineCode>. Double-check there are no extra spaces or quotes around the key value.</>
                  },
                  {
                    issue: '"Connection refused" or server won\'t start',
                    fix: <>Ensure <InlineCode>npx</InlineCode> is available in your system PATH and can download npm packages. Try running <InlineCode>npx @genready/mcp-server --version</InlineCode> in your terminal to verify the package installs correctly.</>
                  },
                  {
                    issue: '"Invalid API key" or "Unauthorized"',
                    fix: <>Verify your API key is active at <Link href="/api-keys" className="text-blue-600 hover:underline">genready.ai/api-keys</Link>. Keys may have been revoked or expired. Generate a new key if needed — remember, keys are only shown once at creation.</>
                  },
                  {
                    issue: "Tools not showing in Claude Desktop",
                    fix: <>Make sure you've restarted Claude Desktop after editing the config. Check that the JSON is valid (no trailing commas, correct brackets). The tools menu (hammer icon) should show GenReady's three tools.</>
                  },
                ].map((item, i) => (
                  <div key={i} className="px-5 py-4">
                    <p className="font-semibold text-slate-900 text-sm mb-2">{item.issue}</p>
                    <p className="text-sm text-slate-600">{item.fix}</p>
                  </div>
                ))}
              </div>

              <div className="mt-6 bg-blue-50 border border-blue-200 rounded-xl p-5">
                <p className="text-sm text-blue-800">
                  Still stuck?{" "}
                  <Link href="/support" className="font-medium underline">Contact support</Link> and include your <InlineCode>meta.requestId</InlineCode> from any error responses.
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
