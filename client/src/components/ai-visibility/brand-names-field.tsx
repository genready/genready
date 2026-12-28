/** The brand names as chips with a remove button, and an input that adds one. */
import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { toSingleLine } from '@shared/aiVisibilityTypes';
import { COPY } from '@/lib/ai-visibility';
import { brandNameProblem } from '@/lib/prompt-form';
import { errorText, quietText, secondaryButton, strongText } from './ui';

interface BrandNamesFieldProps {
  names: string[];
  /** The name that is typed and not added yet. The form owns it, so a save can add it. */
  input: string;
  error?: string;
  onInput: (value: string) => void;
  onChange: (names: string[]) => void;
}

export function BrandNamesField({ names, input, error, onInput, onChange }: BrandNamesFieldProps) {
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const message = problem ?? error;

  const add = () => {
    const found = brandNameProblem(input, names);
    setProblem(found);
    field.current?.focus();
    if (found) return;
    onChange([...names, toSingleLine(input)]);
    onInput('');
  };

  return (
    <div className="min-w-0 text-sm">
      <label htmlFor="aiv-brand" className={`font-medium ${strongText}`}>
        {COPY.brandLabel}
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          ref={field}
          id="aiv-brand"
          type="text"
          value={input}
          onChange={(e) => {
            onInput(e.target.value);
            setProblem(null);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            add();
          }}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? 'aiv-brand-error aiv-brand-hint' : 'aiv-brand-hint'}
          className={`min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 max-md:min-h-11 focus-visible:ring-2 focus-visible:ring-blue-500 aria-[invalid]:border-red-500 dark:border-slate-600 dark:bg-slate-800 ${strongText}`}
        />
        <button type="button" onClick={add} className={secondaryButton}>
          {COPY.addName}
        </button>
      </div>
      {message && (
        <p id="aiv-brand-error" className={`mt-1 ${errorText}`}>
          {message}
        </p>
      )}
      {names.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2" aria-label={COPY.brandLabel}>
          {names.map((name) => (
            <li
              key={name}
              className="inline-flex max-w-full items-center rounded-full bg-slate-200/70 py-0.5 max-md:py-0 pl-3 pr-1 text-slate-800 dark:bg-slate-700 dark:text-slate-100"
            >
              <span className="min-w-0 truncate" title={name}>
                {name}
              </span>
              <button
                type="button"
                aria-label={`Remove ${name}`}
                onClick={() => {
                  onChange(names.filter((n) => n !== name));
                  field.current?.focus();
                }}
                className="ml-1 inline-flex shrink-0 items-center justify-center rounded-full p-1 max-md:h-11 max-md:w-11 transition-colors hover:bg-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-slate-600"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p id="aiv-brand-hint" className={`mt-1.5 ${quietText}`}>
        {COPY.brandHint}
      </p>
    </div>
  );
}
