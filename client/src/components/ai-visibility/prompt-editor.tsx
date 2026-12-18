/**
 * Step 2 of the prompt dialog: the brand names, the country and the prompts by
 * group. The form owns a copy of its data from the first render on, so nothing
 * that loads later changes it. A failed save keeps every edit.
 */
import { useEffect, useRef, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { DEFAULT_COUNTRY, MAX_TRACK_PROMPTS, type PromptGroup } from '@shared/aiTracking';
import { toSingleLine } from '@shared/aiVisibilityTypes';
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { apiErrorCode, useAiCountries, useSaveProfile } from '@/hooks/use-ai-visibility';
import { useToast } from '@/hooks/use-toast';
import { COPY, countryName, promptCountLine, saveErrorOf } from '@/lib/ai-visibility';
import {
  brandNameProblem,
  checkForm,
  editPrompt,
  isChanged,
  type FormErrors,
  type PromptField,
  type PromptForm,
} from '@/lib/prompt-form';
import { BrandNamesField } from './brand-names-field';
import { PromptList } from './prompt-list';
import type { CloseGuard } from './prompt-review-dialog';
import {
  bodyText,
  divider,
  errorText,
  primaryButton,
  quietText,
  secondaryButton,
  strongText,
} from './ui';

interface PromptEditorProps {
  domainId: string;
  initial: PromptForm;
  /** The first save starts the tracking. */
  firstSave: boolean;
  onGuard: (guard: CloseGuard) => void;
  onCancel: () => void;
  onClose: () => void;
}

interface CountryFieldProps {
  value: string;
  error?: string;
  onChange: (country: string) => void;
}

function CountryField({ value, error, onChange }: CountryFieldProps) {
  const countries = useAiCountries(true);
  const codes = new Set([value, DEFAULT_COUNTRY, ...(countries.data ?? [])]);
  const options = [...codes]
    .map((code) => ({ code, name: countryName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="text-sm">
      <label htmlFor="aiv-country" className={`font-medium ${strongText}`}>
        {COPY.countryLabel}
      </label>
      <select
        id="aiv-country"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'aiv-country-error aiv-country-hint' : 'aiv-country-hint'}
        className={`mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 focus-visible:ring-2 focus-visible:ring-blue-500 aria-[invalid]:border-red-500 dark:border-slate-600 dark:bg-slate-800 ${strongText}`}
      >
        {options.map(({ code, name }) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
      {error && (
        <p id="aiv-country-error" className={`mt-1 ${errorText}`}>
          {error}
        </p>
      )}
      <p id="aiv-country-hint" className={`mt-1 ${quietText}`}>
        {countries.isError ? COPY.countriesFailed : COPY.countryHint}
      </p>
    </div>
  );
}

const NO_ERRORS: FormErrors = { byPrompt: {} };

export function PromptEditor(props: PromptEditorProps) {
  const { domainId, initial, firstSave, onGuard, onCancel, onClose } = props;
  const [form, setForm] = useState(initial);
  const [nameInput, setNameInput] = useState('');
  /** The open prompts, and the section each one stays in until it is closed. */
  const [open, setOpen] = useState<Record<string, PromptGroup | 'new'>>({});
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [formError, setFormError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const added = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const save = useSaveProfile(domainId);
  // isPending reaches the button one render later, so a double click needs its own lock.
  const busy = useRef(false);
  const { toast } = useToast();

  const unsaved =
    isChanged(form, initial) || nameInput.trim() !== '' || (firstSave && form.prompts.length > 0);
  const guard: CloseGuard = save.isPending ? 'saving' : unsaved ? 'changed' : 'none';
  useEffect(() => onGuard(guard), [guard, onGuard]);

  // Step 1 is gone, and the focus with it.
  useEffect(() => title.current?.focus(), []);
  useEffect(() => {
    if (failures === 0) return;
    const first = body.current?.querySelector<HTMLElement>('[aria-invalid], [data-error]');
    first?.focus();
    first?.scrollIntoView?.({ block: 'center' });
  }, [failures]);

  const fail = (next: FormErrors, text: string) => {
    setErrors(next);
    setFormError(text);
    setFailures((n) => n + 1);
    const broken = form.prompts.filter((p) => next.byPrompt[p.key]);
    setOpen((prev) => ({ ...Object.fromEntries(broken.map((p) => [p.key, p.group])), ...prev }));
  };

  const update = (change: Partial<PromptForm>) => {
    setForm((prev) => ({ ...prev, ...change }));
    setFormError(null);
  };
  const changePrompts = (prompts: PromptField[], key?: string) => {
    update({ prompts });
    setErrors(({ prompts: _list, byPrompt, ...rest }) => ({
      ...rest,
      byPrompt: Object.fromEntries(Object.entries(byPrompt).filter(([k]) => k !== key)),
    }));
  };
  const changeNames = (brandNames: string[]) => {
    update({ brandNames });
    setErrors((prev) => ({ ...prev, brandNames: undefined }));
  };

  const addPrompt = () => {
    if (form.prompts.length >= MAX_TRACK_PROMPTS) return;
    added.current += 1;
    const key = `new-${added.current}`;
    changePrompts([
      { key, text: '', searchQuery: '', group: 'topic', source: 'user' },
      ...form.prompts,
    ]);
    setOpen((prev) => ({ ...prev, [key]: 'new' }));
  };

  const submit = () => {
    if (busy.current) return;
    // A name that is typed and not added yet is meant to be in the list.
    const typed = toSingleLine(nameInput);
    const problem = typed && brandNameProblem(typed, form.brandNames);
    if (problem) return fail({ byPrompt: {}, brandNames: problem }, COPY.checkFields);
    const complete = typed ? { ...form, brandNames: [...form.brandNames, typed] } : form;
    if (typed) {
      setForm(complete);
      setNameInput('');
    }
    const checked = checkForm(complete);
    if (!checked.ok) return fail(checked.errors, COPY.checkFields);
    setErrors(NO_ERRORS);
    setFormError(null);
    busy.current = true;
    save.mutate(checked.body, {
      onSuccess: ({ activated }) => {
        toast({ title: activated ? COPY.started : COPY.saved });
        onClose();
      },
      onError: (err) => {
        const { field, text } = saveErrorOf(apiErrorCode(err), err.message);
        if (field === 'form') return setFormError(text);
        fail({ byPrompt: {}, [field]: text }, COPY.checkFields);
      },
      onSettled: () => {
        busy.current = false;
      },
    });
  };

  const count = form.prompts.length;
  return (
    <>
      {/* Above the scroll area, so the close button never covers a prompt. */}
      <DialogHeader className={`border-b p-5 pr-12 text-left sm:px-6 ${divider}`}>
        <DialogTitle ref={title} tabIndex={-1} className="focus:outline-none">
          {firstSave ? COPY.reviewTitle : COPY.editTitle}
        </DialogTitle>
      </DialogHeader>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
        <DialogDescription className={`leading-relaxed ${bodyText}`}>
          {COPY.reviewText}
        </DialogDescription>

        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <BrandNamesField
            names={form.brandNames}
            input={nameInput}
            error={errors.brandNames}
            onInput={setNameInput}
            onChange={changeNames}
          />
          <CountryField
            value={form.country}
            error={errors.country}
            onChange={(country) => {
              update({ country });
              setErrors((prev) => ({ ...prev, country: undefined }));
            }}
          />
        </div>

        <div className={`mt-6 border-t pt-5 ${divider}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className={`font-semibold tabular-nums ${strongText}`} aria-live="polite">
              {promptCountLine(count, MAX_TRACK_PROMPTS)}
            </h3>
            <button
              type="button"
              onClick={addPrompt}
              disabled={count >= MAX_TRACK_PROMPTS}
              className={secondaryButton}
            >
              <Plus className="h-4 w-4" aria-hidden />
              {COPY.addPrompt}
            </button>
          </div>
          {errors.prompts && (
            <p data-error tabIndex={-1} className={`mt-2 focus:outline-none ${errorText}`}>
              {errors.prompts}
            </p>
          )}
          {count === 0 && <p className={`mt-3 text-sm ${quietText}`}>{COPY.noPrompts}</p>}
          <PromptList
            prompts={form.prompts}
            open={open}
            errors={errors.byPrompt}
            onOpen={setOpen}
            onEdit={(key, change) =>
              changePrompts(
                form.prompts.map((p) => (p.key === key ? editPrompt(p, change) : p)),
                key,
              )
            }
            onDelete={(key) =>
              changePrompts(
                form.prompts.filter((p) => p.key !== key),
                key,
              )
            }
          />
        </div>
      </div>

      <div
        className={`flex flex-wrap items-center justify-end gap-3 border-t px-5 py-3 sm:px-6 ${divider}`}
      >
        {formError && (
          <p role="alert" className={`w-full sm:w-auto sm:flex-1 ${errorText}`}>
            {formError}
          </p>
        )}
        <button
          type="button"
          onClick={onCancel}
          disabled={save.isPending}
          className={secondaryButton}
        >
          Cancel
        </button>
        <button type="button" onClick={submit} disabled={save.isPending} className={primaryButton}>
          {save.isPending && (
            <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
          )}
          {save.isPending ? COPY.saving : firstSave ? COPY.start : COPY.save}
        </button>
      </div>
    </>
  );
}
