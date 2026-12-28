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
import { SetupSteps } from './setup-steps';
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
        className={`mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 max-md:min-h-11 focus-visible:ring-2 focus-visible:ring-blue-500 aria-[invalid]:border-red-500 dark:border-slate-600 dark:bg-slate-800 ${strongText}`}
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

/** Prompts, brand, country. */
const LAST_STEP = 2;
const STEP_TITLES = [COPY.reviewTitle, COPY.brandTitle, COPY.countryTitle] as const;
const STEP_TEXTS = [COPY.reviewText, COPY.brandText, COPY.countryText] as const;

const hasPromptErrors = (e: FormErrors) => Boolean(e.prompts) || Object.keys(e.byPrompt).length > 0;

/** The step that shows the first error, or null. */
function stepOf(errors: FormErrors): number | null {
  if (hasPromptErrors(errors)) return 0;
  if (errors.brandNames) return 1;
  if (errors.country) return 2;
  return null;
}

/** The errors that block a step: the prompts on step 1, also the brand names on step 2. */
function errorsUpTo(errors: FormErrors, step: number): FormErrors | null {
  const found: FormErrors = {
    byPrompt: errors.byPrompt,
    prompts: errors.prompts,
    ...(step >= 1 ? { brandNames: errors.brandNames } : {}),
  };
  const s = stepOf(found);
  return s !== null && s <= step ? found : null;
}

export function PromptEditor(props: PromptEditorProps) {
  const { domainId, initial, firstSave, onGuard, onCancel, onClose } = props;
  const [form, setForm] = useState(initial);
  const [nameInput, setNameInput] = useState('');
  /** The open prompts, and the section each one stays in until it is closed. */
  const [open, setOpen] = useState<Record<string, PromptGroup | 'new'>>({});
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [formError, setFormError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const [step, setStep] = useState(0);
  // The edit may open every step. The setup opens a step after the checks of the ones before it.
  const [reached, setReached] = useState(firstSave ? 0 : LAST_STEP);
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

  // The step before is gone, and the focus with it.
  useEffect(() => {
    title.current?.focus();
    body.current?.scrollTo?.({ top: 0 });
  }, [step]);
  useEffect(() => {
    if (failures === 0) return;
    const first = body.current?.querySelector<HTMLElement>('[aria-invalid], [data-error]');
    first?.focus();
    first?.scrollIntoView?.({ block: 'center' });
  }, [failures]);

  const goTo = (target: number) => {
    setStep(target);
    setReached((prev) => Math.max(prev, target));
  };

  const fail = (next: FormErrors, text: string) => {
    setStep((current) => stepOf(next) ?? current);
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

  /** A name that is typed and not added yet is meant to be in the list. Null after a refused name. */
  const withTypedName = (): PromptForm | null => {
    const typed = toSingleLine(nameInput);
    if (!typed) return form;
    const problem = brandNameProblem(typed, form.brandNames);
    if (problem) {
      fail({ byPrompt: {}, brandNames: problem }, COPY.checkFields);
      return null;
    }
    const complete = { ...form, brandNames: [...form.brandNames, typed] };
    setForm(complete);
    setNameInput('');
    return complete;
  };

  const goOn = () => {
    const complete = step === 1 ? withTypedName() : form;
    if (!complete) return;
    const checked = checkForm(complete);
    const blocking = checked.ok ? null : errorsUpTo(checked.errors, step);
    if (blocking) return fail(blocking, COPY.checkFields);
    setErrors(NO_ERRORS);
    setFormError(null);
    goTo(step + 1);
  };

  const submit = () => {
    if (busy.current) return;
    const complete = withTypedName();
    if (!complete) return;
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
          {firstSave ? STEP_TITLES[step] : COPY.editTitle}
        </DialogTitle>
        <SetupSteps labels={COPY.stepLabels} step={step} reached={reached} onGo={goTo} />
      </DialogHeader>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
        <DialogDescription className={`leading-relaxed ${bodyText}`}>
          {STEP_TEXTS[step]}
        </DialogDescription>

        {step === 1 && (
          <div className="mt-5 max-w-md">
            <BrandNamesField
              names={form.brandNames}
              input={nameInput}
              error={errors.brandNames}
              onInput={setNameInput}
              onChange={changeNames}
            />
          </div>
        )}
        {step === 2 && (
          <div className="mt-5 max-w-md">
            <CountryField
              value={form.country}
              error={errors.country}
              onChange={(country) => {
                update({ country });
                setErrors((prev) => ({ ...prev, country: undefined }));
              }}
            />
          </div>
        )}

        {step === 0 && (
          <div className="mt-5">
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
        )}
      </div>

      <div
        className={`flex flex-wrap items-center justify-end gap-3 border-t px-5 py-3 sm:px-6 ${divider}`}
      >
        {formError && (
          <p role="alert" className={`w-full sm:w-auto sm:flex-1 ${errorText}`}>
            {formError}
          </p>
        )}
        {firstSave && step > 0 ? (
          <button
            type="button"
            onClick={() => goTo(step - 1)}
            disabled={save.isPending}
            className={secondaryButton}
          >
            {COPY.back}
          </button>
        ) : (
          <button
            type="button"
            onClick={onCancel}
            disabled={save.isPending}
            className={secondaryButton}
          >
            Cancel
          </button>
        )}
        {firstSave && step < LAST_STEP ? (
          <button type="button" onClick={goOn} className={primaryButton}>
            {COPY.next}
          </button>
        ) : (
          <button
            type="button"
            onClick={submit}
            disabled={save.isPending}
            className={primaryButton}
          >
            {save.isPending && (
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
            )}
            {save.isPending ? COPY.saving : firstSave ? COPY.start : COPY.save}
          </button>
        )}
      </div>
    </>
  );
}
