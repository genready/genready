/**
 * The prompts of the form, by group. A prompt is one line of text until the user
 * opens it. An open prompt stays in its section, also when its group changes:
 * a move would take the focus away from the field.
 */
import { useEffect, useRef } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { PROMPT_GROUPS, type PromptGroup } from '@shared/aiTracking';
import { COPY, GROUP_LABELS } from '@/lib/ai-visibility';
import { editPrompt, type FormErrors, type PromptField } from '@/lib/prompt-form';
import { bodyText, divider, errorText, quietText, secondaryButton, strongText } from './ui';

type Section = PromptGroup | 'new';
type OpenPrompts = Record<string, Section>;
type Change = Parameters<typeof editPrompt>[1];

interface PromptListProps {
  prompts: PromptField[];
  open: OpenPrompts;
  errors: FormErrors['byPrompt'];
  onOpen: (open: OpenPrompts) => void;
  onEdit: (key: string, change: Change) => void;
  onDelete: (key: string) => void;
}

const SECTIONS: Section[] = ['new', ...PROMPT_GROUPS];
const iconButton =
  'inline-flex shrink-0 items-center justify-center rounded-md p-2 max-md:h-11 max-md:w-11 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white';
const input =
  'mt-1 block w-full max-md:min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-blue-500 aria-[invalid]:border-red-500 dark:border-slate-600 dark:bg-slate-800 text-slate-900 dark:text-slate-50';

interface OpenPromptProps {
  prompt: PromptField;
  errors: FormErrors['byPrompt'][string] | undefined;
  onEdit: (change: Change) => void;
  onDone: () => void;
  onDelete: () => void;
}

function OpenPrompt({ prompt, errors, onEdit, onDone, onDelete }: OpenPromptProps) {
  const id = `aiv-${prompt.key}`;
  const textField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => textField.current?.focus(), []);
  // The server moves a prompt without a brand name out of this group.
  const groups = PROMPT_GROUPS.filter((g) => g !== 'branded' || prompt.group === 'branded');
  return (
    <div className="space-y-3 rounded-lg bg-slate-100/80 p-3 text-sm dark:bg-slate-800/60">
      <div>
        <label htmlFor={`${id}-text`} className={`font-medium ${strongText}`}>
          {COPY.promptLabel}
        </label>
        <textarea
          ref={textField}
          id={`${id}-text`}
          rows={3}
          value={prompt.text}
          onChange={(e) => onEdit({ text: e.target.value })}
          aria-invalid={errors?.text ? true : undefined}
          aria-describedby={errors?.text ? `${id}-text-error` : undefined}
          className={input}
        />
        {errors?.text && (
          <p id={`${id}-text-error`} className={`mt-1 ${errorText}`}>
            {errors.text}
          </p>
        )}
      </div>
      <div>
        <label htmlFor={`${id}-search`} className={`font-medium ${strongText}`}>
          {COPY.searchLabel}
        </label>
        <input
          id={`${id}-search`}
          type="text"
          value={prompt.searchQuery}
          onChange={(e) => onEdit({ searchQuery: e.target.value })}
          aria-invalid={errors?.searchQuery ? true : undefined}
          aria-describedby={
            errors?.searchQuery ? `${id}-search-error ${id}-search-hint` : `${id}-search-hint`
          }
          className={input}
        />
        {errors?.searchQuery && (
          <p id={`${id}-search-error`} className={`mt-1 ${errorText}`}>
            {errors.searchQuery}
          </p>
        )}
        <p id={`${id}-search-hint`} className={`mt-1 ${quietText}`}>
          {COPY.searchHint}
        </p>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <label htmlFor={`${id}-group`} className={`font-medium ${strongText}`}>
            {COPY.groupLabel}
          </label>
          <select
            id={`${id}-group`}
            value={prompt.group}
            onChange={(e) => onEdit({ group: e.target.value as PromptGroup })}
            className={input}
          >
            {groups.map((g) => (
              <option key={g} value={g}>
                {GROUP_LABELS[g]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onDelete} className={secondaryButton}>
            Delete
          </button>
          <button
            type="button"
            onClick={onDone}
            disabled={prompt.text.trim() === ''}
            className={secondaryButton}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

interface ClosedPromptProps {
  prompt: PromptField;
  onOpen: () => void;
  onDelete: () => void;
}

function ClosedPrompt({ prompt, onOpen, onDelete }: ClosedPromptProps) {
  const search = prompt.searchQuery.trim() || prompt.text;
  return (
    <div className="flex items-start gap-1">
      <div className="min-w-0 flex-1 py-1 text-sm">
        <p className={`break-words ${strongText}`}>{prompt.text}</p>
        <p className={`break-words text-xs ${quietText}`}>
          {COPY.searchLabel}: {search}
        </p>
      </div>
      <button
        type="button"
        id={`aiv-edit-${prompt.key}`}
        aria-label={`Edit prompt: ${prompt.text}`}
        onClick={onOpen}
        className={iconButton}
      >
        <Pencil className="h-4 w-4" aria-hidden />
      </button>
      <button
        type="button"
        aria-label={`Delete prompt: ${prompt.text}`}
        onClick={onDelete}
        className={iconButton}
      >
        <Trash2 className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

export function PromptList({ prompts, open, errors, onOpen, onEdit, onDelete }: PromptListProps) {
  const list = useRef<HTMLDivElement>(null);
  /** The prompt that gets the focus after the next render: the button that had it is gone. */
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (focusNext.current === null) return;
    (document.getElementById(focusNext.current) ?? list.current)?.focus();
    focusNext.current = null;
  });

  const sections = SECTIONS.map((section) => ({
    section,
    prompts: prompts.filter((p) => (open[p.key] ?? p.group) === section),
  })).filter((s) => s.prompts.length > 0);
  const ordered = sections.flatMap((s) => s.prompts);

  const close = (key: string) => {
    const { [key]: _closed, ...rest } = open;
    onOpen(rest);
  };
  const remove = (key: string) => {
    const index = ordered.findIndex((p) => p.key === key);
    const neighbor = ordered[index + 1] ?? ordered[index - 1];
    focusNext.current = `aiv-edit-${neighbor?.key ?? ''}`;
    close(key);
    onDelete(key);
  };

  return (
    <div ref={list} tabIndex={-1} className="focus:outline-none">
      {sections.map(({ section, prompts: rows }) => (
        <div key={section} className="mt-4">
          <h4 className={`text-sm font-medium ${bodyText}`}>
            {section === 'new' ? 'New' : GROUP_LABELS[section]}
          </h4>
          <ul className="mt-1">
            {rows.map((prompt) => (
              <li key={prompt.key} className={`border-t py-1.5 ${divider}`}>
                {open[prompt.key] ? (
                  <OpenPrompt
                    prompt={prompt}
                    errors={errors[prompt.key]}
                    onEdit={(change) => onEdit(prompt.key, change)}
                    onDone={() => {
                      focusNext.current = `aiv-edit-${prompt.key}`;
                      close(prompt.key);
                    }}
                    onDelete={() => remove(prompt.key)}
                  />
                ) : (
                  <ClosedPrompt
                    prompt={prompt}
                    onOpen={() => onOpen({ ...open, [prompt.key]: prompt.group })}
                    onDelete={() => remove(prompt.key)}
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
