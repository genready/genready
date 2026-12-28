/**
 * Each prompt with its newest result on each engine. A result with a stored
 * answer is a button that opens it. On a narrow screen each prompt is a block:
 * the roles are written out, because `display: grid` removes them from a table.
 */
import { useState } from 'react';
import { Check, CheckCheck, CircleSlash, Clock, Link2, Minus, TriangleAlert } from 'lucide-react';
import { AI_ENGINES, type AiEngine } from '@shared/aiTracking';
import type { PromptRow, RunResult } from '@shared/aiVisibilityTypes';
import { ENGINE_LABELS, GROUP_LABELS, RESULT_LABELS } from '@/lib/ai-visibility';
import { promptsByGroup } from '@/lib/prompt-form';
import { AnswerDialog, type OpenAnswer } from './answer-dialog';
import { divider, quietText, secondaryButton, strongText } from './ui';

const FIRST_ROWS = 10;

// Each result has its own icon and text, so the color is never the only sign.
const named = 'text-emerald-800 dark:text-emerald-300';
const neutral = 'text-slate-600 dark:text-slate-300';
const RESULT_STYLE: Record<RunResult, { Icon: typeof Check; color: string }> = {
  named: { Icon: Check, color: named },
  named_cited: { Icon: CheckCheck, color: named },
  cited: { Icon: Link2, color: 'text-blue-800 dark:text-blue-300' },
  not_named: { Icon: Minus, color: neutral },
  no_aio: { Icon: CircleSlash, color: neutral },
  failed: { Icon: TriangleAlert, color: 'text-amber-800 dark:text-amber-300' },
  pending: { Icon: Clock, color: 'text-slate-500 dark:text-slate-400' },
};

interface ResultProps {
  prompt: PromptRow;
  engine: AiEngine;
  onOpen: (answer: OpenAnswer) => void;
}

function Result({ prompt, engine, onOpen }: ResultProps) {
  const run = prompt.latest[engine];
  const result = run?.result ?? 'pending';
  const { Icon, color } = RESULT_STYLE[result];
  const label = RESULT_LABELS[result];
  const content = (
    <>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      {label}
    </>
  );
  const layout = `inline-flex items-start gap-1.5 py-1 text-left text-sm ${color}`;
  if (!run || result === 'pending' || result === 'failed') {
    return (
      <span data-testid="aiv-result" className={layout}>
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      data-testid="aiv-result"
      aria-label={`${ENGINE_LABELS[engine]}: ${label}. Show the answer to "${prompt.text}"`}
      onClick={() =>
        onOpen({ runId: run.runId, runDate: run.runDate, engine, prompt: prompt.text })
      }
      className={`${layout} -mx-1.5 rounded-md px-1.5 max-md:min-h-11 max-md:items-center underline decoration-slate-300 underline-offset-4 transition-colors hover:bg-slate-100 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:decoration-slate-500 dark:hover:bg-slate-700`}
    >
      {content}
    </button>
  );
}

function PromptLine({ prompt, onOpen }: Omit<ResultProps, 'engine'>) {
  return (
    <tr
      role="row"
      data-testid="aiv-prompt"
      className={`grid gap-x-4 border-t py-3 sm:grid-cols-4 lg:table-row lg:py-0 ${divider}`}
    >
      <th
        scope="row"
        role="rowheader"
        className={`col-span-full min-w-0 break-words pb-1.5 text-left font-medium lg:py-2.5 lg:pr-4 lg:align-top ${strongText}`}
      >
        {prompt.text}
      </th>
      {AI_ENGINES.map((engine) => (
        <td
          key={engine}
          role="cell"
          className="flex min-w-0 items-start justify-between gap-2 max-sm:min-h-11 max-sm:items-center sm:block sm:py-1 lg:table-cell lg:py-1.5 lg:pr-3 lg:align-top"
        >
          <span
            className={`block shrink-0 py-1 text-sm sm:py-0 lg:hidden ${quietText}`}
            aria-hidden
          >
            {ENGINE_LABELS[engine]}
          </span>
          <Result prompt={prompt} engine={engine} onOpen={onOpen} />
        </td>
      ))}
    </tr>
  );
}

export function PromptResultsTable({
  domainId,
  prompts,
}: {
  domainId: string;
  prompts: PromptRow[];
}) {
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<OpenAnswer | null>(null);
  const ordered = promptsByGroup(prompts).flatMap((section) => section.prompts);
  const shown = showAll ? ordered : ordered.slice(0, FIRST_ROWS);

  return (
    <>
      <table
        role="table"
        aria-labelledby="aiv-prompts-heading"
        className="block w-full text-sm lg:table lg:table-fixed"
      >
        <thead role="rowgroup" className="sr-only lg:not-sr-only lg:table-header-group">
          <tr role="row" className={`text-left text-xs lg:table-row ${quietText}`}>
            <th scope="col" role="columnheader" className="pb-2 font-medium lg:w-[38%]">
              Prompt
            </th>
            {AI_ENGINES.map((engine) => (
              <th key={engine} scope="col" role="columnheader" className="pb-2 pr-3 font-medium">
                {ENGINE_LABELS[engine]}
              </th>
            ))}
          </tr>
        </thead>
        {promptsByGroup(shown).map(({ group, prompts: rows }) => (
          <tbody key={group} role="rowgroup" className="block lg:table-row-group">
            <tr role="row" className={`block border-t lg:table-row ${divider}`}>
              <th
                scope="rowgroup"
                role="rowheader"
                colSpan={AI_ENGINES.length + 1}
                className={`block pb-1.5 pt-4 text-left text-xs font-medium lg:table-cell ${quietText}`}
              >
                {GROUP_LABELS[group]}
              </th>
            </tr>
            {rows.map((prompt) => (
              <PromptLine key={prompt.id} prompt={prompt} onOpen={setOpen} />
            ))}
          </tbody>
        ))}
      </table>
      {shown.length < ordered.length && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className={`mt-3 ${secondaryButton}`}
        >
          Show all {ordered.length} prompts
        </button>
      )}
      {open && <AnswerDialog domainId={domainId} answer={open} onClose={() => setOpen(null)} />}
    </>
  );
}
