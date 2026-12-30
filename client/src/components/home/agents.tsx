import { Link } from 'wouter';
import { CodeText } from '@/components/home/code-text';
import { PublicSection } from '@/components/public/section';
import { TEXT_LINK, WRAP } from '@/components/public/styles';
import { Button } from '@/components/ui/button';
import { AGENTS } from '@/lib/agents';

/** One line directly below the hero. */
export function AgentStrip() {
  return (
    <section aria-label="AI agents" className="border-y border-slate-200 bg-white py-5">
      <div
        className={`${WRAP} flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-slate-700`}
      >
        <p className="font-bold text-slate-900">Connect your AI agent</p>
        <p>{AGENTS.map((agent) => agent.name).join(', ')} and others</p>
        <a href="#agents" className={`${TEXT_LINK} max-md:py-2.5`}>
          See how it works
        </a>
      </div>
    </section>
  );
}

const STEPS = [
  'Scanned example.com: score 78, 6 fixes',
  'Changed 4 files in your project',
  'Checked the live site: 4 fixes work',
] as const;

function Conversation() {
  return (
    <figure className="min-w-0">
      <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-5 shadow-xl shadow-slate-300/40 sm:p-6">
        <p className="ml-auto w-fit rounded-xl bg-blue-700 px-4 py-2.5 text-white">
          Make my site AI-ready
        </p>
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-slate-700">
          <p className="font-bold text-slate-900">Your agent</p>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5">
            {STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="mt-3">2 fixes need your decision. Do you want to see them?</p>
        </div>
      </div>
      <figcaption className="mt-3 text-sm text-slate-500">
        Example conversation with made-up numbers
      </figcaption>
    </figure>
  );
}

export function AgentsSection() {
  return (
    <PublicSection id="agents" title="Ask your AI agent to make your site AI-ready" tone="white">
      <div className="mt-6 grid items-start gap-10 lg:grid-cols-[5fr_6fr] lg:gap-16">
        <div>
          <p className="text-lg leading-relaxed text-slate-600">
            Your agent scans your site and gets the scores and the list of fixes. A coding agent can
            also change your files and check each fix on your live site.
          </p>
          <p className="mt-6 text-sm text-slate-600">
            Works with any agent that supports MCP, on every plan. The check of a fix on your live
            site needs a paid plan.
          </p>
          <Button asChild size="lg" className="mt-6 text-base">
            <Link href="/docs/mcp">Connect your agent</Link>
          </Button>
        </div>
        <Conversation />
      </div>
      <div className="mt-12 grid gap-8 lg:grid-cols-3">
        {AGENTS.map(({ name, how, code, listing }) => (
          <div key={name} className="flex min-w-0 flex-col">
            <h3 className="text-lg font-bold text-slate-900">{name}</h3>
            <p className="mb-4 mt-1 leading-relaxed text-slate-600">{how}</p>
            {listing && (
              <p className="mb-4">
                <a href={listing} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>
                  GenReady in the {name} directory
                </a>
              </p>
            )}
            <CodeText>{code}</CodeText>
          </div>
        ))}
      </div>
      <p className="mt-8 text-slate-600">
        For Grok Build (Cursor), Devin Desktop (Windsurf) and other agents, see{' '}
        <Link href="/docs/mcp" className={TEXT_LINK}>
          the MCP guide
        </Link>
        .
      </p>
    </PublicSection>
  );
}
