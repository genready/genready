// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { AgentReadiness, type AgentReadinessData } from './agent-readiness';
import { MD_HELP_PATH, MD_SETUP_LINK_TEXT } from '@shared/content/markdownForAgents';

vi.mock('@/components/ui/learn-more-button', () => ({ LearnMore: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const off = { status: 'not_detected' as const, message: 'off' };
const data: AgentReadinessData = {
  mcpServerCard: off,
  a2aAgentCard: off,
  webmcp: off,
  nlweb: off,
  markdownNegotiation: { status: 'not_detected', message: 'old server text' },
  agentSkillsIndex: off,
  ucp: off,
  x402: off,
  detectedCount: 0,
  bonusPoints: 0,
  summary: '',
};

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

function renderRow(base?: string, path = '/report/r1') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const { hook } = memoryLocation({ path });
  act(() =>
    root!.render(
      <Router hook={hook} base={base}>
        <AgentReadiness data={data} pageUrl="https://example.com/pricing" />
      </Router>,
    ),
  );
  return Array.from(container.querySelectorAll('a')).find(
    (a) => a.textContent === MD_SETUP_LINK_TEXT,
  );
}

describe('Markdown setup guide link', () => {
  it('keeps the top-level help path inside a nested router', () => {
    expect(renderRow('/dashboard', '/dashboard/report/r1')?.getAttribute('href')).toBe(
      `${MD_HELP_PATH}#platform-guides`,
    );
  });

  it('navigates inside the app without a full page load', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const { hook } = memoryLocation({ path: '/report/r1' });

    act(() =>
      root!.render(
        <Router hook={hook}>
          <AgentReadiness data={data} pageUrl="https://example.com/pricing" />
        </Router>,
      ),
    );

    const link = Array.from(container.querySelectorAll('a')).find(
      (a) => a.textContent === MD_SETUP_LINK_TEXT,
    );
    expect(link).toBeDefined();
    expect(link!.getAttribute('href')).toBe(`${MD_HELP_PATH}#platform-guides`);

    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    act(() => {
      link!.dispatchEvent(click);
    });
    // A router Link handles the click itself; a plain anchor lets the browser load the page.
    expect(click.defaultPrevented).toBe(true);
  });
});
