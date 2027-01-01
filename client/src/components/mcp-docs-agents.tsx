/**
 * The parts of the MCP guide for the three agents that the home page names. Each signs in with
 * the GenReady account, so nobody needs an API key.
 *
 * The steps follow the guides of the agents, read on 2026-12-29:
 * - ChatGPT: developers.openai.com/plugins/deploy/connect-chatgpt
 * - Claude: claude.com/docs/connectors/custom/add-unlisted
 * - Hermes: hermesagent.com/docs/user-guide/features/mcp
 */
import type { ReactNode } from 'react';
import { MessageSquare, Terminal } from 'lucide-react';
import { CodeBlock, Section, Step } from '@/components/mcp-docs-blocks';
import { TEXT_LINK } from '@/components/public/styles';
import { CLAUDE_CONNECTOR, CLAUDE_PLUGIN } from '@/lib/agents';
import { selfHost } from '@/lib/self-host';
import { BASE_URL } from '@shared/pageMeta';

const MCP_URL = `${BASE_URL}/mcp`;

interface AgentStep {
  title: string;
  text: ReactNode;
  code?: string;
}

const SIGN_IN: AgentStep = {
  title: 'Sign in to GenReady',
  text: 'A browser window opens. Sign in and approve the access. You do not need an API key.',
};

function AgentSection({
  id,
  title,
  icon,
  steps,
  note,
}: {
  id: string;
  title: string;
  icon: typeof Terminal;
  steps: readonly AgentStep[];
  note?: ReactNode;
}) {
  return (
    <Section id={id} title={title} icon={icon}>
      <div className="space-y-6 rounded-xl border border-slate-200 bg-white p-5">
        {note && <p className="text-sm text-slate-600">{note}</p>}
        {steps.map(({ title: step, text, code }, index) => (
          <Step key={step} number={index + 1} title={step}>
            <p className="text-sm text-slate-600">{text}</p>
            {code && (
              <div className="mt-3">
                <CodeBlock code={code} />
              </div>
            )}
          </Step>
        ))}
      </div>
    </Section>
  );
}

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>
      {children}
    </a>
  );
}

/** ChatGPT and Claude connect from their own servers, so they cannot reach a private address. */
const mustReach = (agent: string) =>
  selfHost()
    ? `${agent} connects from the internet, so your copy of GenReady needs a public HTTPS address. `
    : '';

export function McpAgentSections() {
  return (
    <>
      <AgentSection
        id="chatgpt"
        title="Connect ChatGPT"
        icon={MessageSquare}
        note={`${mustReach('ChatGPT')}In a company workspace, an admin can block custom servers.`}
        steps={[
          {
            title: 'Add a custom MCP server',
            text: (
              <>
                Open <Out href="https://chatgpt.com/plugins">ChatGPT Plugins</Out>, select the plus
                button, then <strong>Add custom MCP server</strong>. Name it GenReady.
              </>
            ),
          },
          { title: 'Enter the server address', text: 'Under Connection, enter:', code: MCP_URL },
          {
            title: 'Create the plugin',
            text: (
              <>
                For authentication, choose <strong>OAuth</strong> and leave the client ID and secret
                empty. Read the warning, confirm it, and select <strong>Create as a plugin</strong>.
              </>
            ),
          },
          SIGN_IN,
          {
            title: 'Ask for a scan',
            text: (
              <>
                Start a new conversation, type <strong>@</strong> and select GenReady. Then ask:{' '}
                <em>"Scan example.com and tell me what to fix first."</em>
              </>
            ),
          },
        ]}
      />
      <AgentSection
        id="claude"
        title="Connect Claude"
        icon={MessageSquare}
        note={
          <>
            {CLAUDE_PLUGIN && (
              <>
                The simplest way is our plugin. Open{' '}
                <Out href={CLAUDE_PLUGIN}>GenReady in the Claude directory</Out> and select{' '}
                <strong>Add</strong>. You get the connection and three skills, in the Claude app and
                in Claude Code. For the connection alone, use{' '}
                <Out href={CLAUDE_CONNECTOR}>the GenReady connector</Out> or the steps below.{' '}
              </>
            )}
            {mustReach('Claude')}On a Team or Enterprise plan, an Owner has to add the connector
            first.
          </>
        }
        steps={[
          {
            title: 'Add a custom connector',
            text: (
              <>
                Open <Out href="https://claude.ai/customize/connectors">Connectors in Claude</Out>,
                select <strong>Add</strong>, then <strong>Add custom connector</strong>.
              </>
            ),
          },
          {
            title: 'Enter the server address',
            text: 'Keep the sign-in settings that Claude detects, then select Add.',
            code: MCP_URL,
          },
          {
            title: 'Connect and sign in',
            text: 'Select Connect. Sign in to GenReady and approve the access. You do not need an API key.',
          },
          {
            title: 'Ask for a scan',
            text: (
              <>
                Start a new chat and ask:{' '}
                <em>"Check example.com with GenReady and tell me what to fix first."</em>
              </>
            ),
          },
        ]}
      />
      <AgentSection
        id="hermes"
        title="Connect Hermes"
        icon={Terminal}
        steps={[
          {
            title: 'Add the server',
            text: 'Run this command in your terminal:',
            code: `hermes mcp add genready --url ${MCP_URL} --auth oauth`,
          },
          SIGN_IN,
          {
            title: 'Load the tools',
            text: (
              <>
                Start a new session, or type <code>/reload mcp</code> in the open one.
              </>
            ),
          },
        ]}
      />
    </>
  );
}
