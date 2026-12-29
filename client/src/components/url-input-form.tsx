import { useState, useEffect, useRef, useId } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Shield } from 'lucide-react';
import { EARLY_SUBMIT_ATTRIBUTE } from '@shared/earlySubmit';

/** Add https:// unless the input has a scheme. Case-blind: iOS types "Https://". */
export function withScheme(input: string): string {
  return /^https?:\/\//i.test(input) ? input : `https://${input}`;
}

interface UrlInputFormProps {
  onSubmit: (url: string) => void;
  isLoading?: boolean;
  initialUrl?: string;
  serverError?: string | null;
  onErrorClear?: () => void;
  autoFocus?: boolean;
  variant?: 'light' | 'dark';
  /** The look and the words of the signed-in app. */
  inApp?: boolean;
  /** 'outline' beside another main button: a view has only one. */
  buttonVariant?: 'default' | 'outline';
}

interface ValidationState {
  isValid: boolean;
  error?: string;
  warning?: string;
  info?: string;
}

const HOST_NAME =
  /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/;
const MAX_LENGTH = 2048;

/** Private and local addresses are refused by the server (server/utils/ipSafety.ts). */
function checkAddress(input: string): ValidationState {
  const refuse = (error: string): ValidationState => ({ isValid: false, error });
  if (!input.trim()) return refuse('Enter a valid URL');

  const address = withScheme(input.trim());
  let parsed: URL;
  try {
    parsed = new URL(address);
  } catch {
    return refuse('Please enter a valid URL format (e.g., https://example.com)');
  }
  if (!parsed.hostname.includes('.')) {
    return refuse('Enter a full address, for example example.com');
  }
  if (!HOST_NAME.test(parsed.hostname)) {
    return refuse('This address has a character that is not valid');
  }
  if (address.length > MAX_LENGTH) {
    return refuse(`URL is too long (maximum ${MAX_LENGTH} characters)`);
  }
  if (parsed.protocol === 'http:') {
    return {
      isValid: true,
      warning:
        'This address starts with http://. We scan the page that it leads to, also when that is an https:// page.',
    };
  }
  return { isValid: true, info: 'URL looks good! Ready to analyze.' };
}

export function UrlInputForm({
  onSubmit,
  isLoading,
  initialUrl,
  serverError,
  onErrorClear,
  autoFocus = false,
  variant = 'light',
  inApp = false,
  buttonVariant = 'default',
}: UrlInputFormProps) {
  // Home renders this form twice, so a fixed id would point both labels at the first input.
  const inputId = useId();
  const [url, setUrl] = useState(initialUrl || '');
  const [validation, setValidation] = useState<ValidationState>({ isValid: true });
  const [hasInteracted, setHasInteracted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (initialUrl) {
      setUrl(initialUrl);
    }
  }, [initialUrl]);

  // Auto-select text on mount. In Chrome, select() also takes the focus.
  useEffect(() => {
    if (autoFocus && inputRef.current && url) {
      inputRef.current.select();
    }
  }, []);

  // Check while the person types. An empty field says nothing until Enter.
  useEffect(() => {
    if (!url.trim()) {
      setValidation({ isValid: true });
      return;
    }
    const timer = setTimeout(() => setValidation(checkAddress(url)), 500);
    return () => clearTimeout(timer);
  }, [url]);

  const submit = (input: string) => {
    // The state can be half a second old, so check what is in the field now.
    const result = checkAddress(input);
    setHasInteracted(true);
    setValidation(result);
    if (result.isValid) onSubmit(withScheme(input.trim()));
  };

  // The page of the server shows the field before React starts. Take over what
  // a person typed in that time, and an Enter (shared/earlySubmit.ts).
  useEffect(() => {
    const form = formRef.current;
    const typed = inputRef.current?.value ?? '';
    if (typed && typed !== url) {
      setUrl(typed);
      setHasInteracted(true);
    }
    if (!form) return;
    const isWaiting = form.hasAttribute('aria-busy');
    form.removeAttribute('aria-busy');
    form.removeAttribute(EARLY_SUBMIT_ATTRIBUTE);
    if (isWaiting) submit(typed);
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submit(url);
  };

  const hint = inApp ? 'text-sm' : 'text-sm pl-2';

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      className={`aria-busy:cursor-progress aria-busy:opacity-70 ${inApp ? 'space-y-2' : 'space-y-4'}`}
      {...{ [EARLY_SUBMIT_ATTRIBUTE]: '' }}
    >
      <div className="flex items-center gap-2">
        <Label
          htmlFor={inputId}
          className={`block text-sm font-medium ${variant === 'dark' ? 'text-white' : 'text-slate-700'}`}
        >
          {inApp ? 'Address of the page' : 'Website URL'}
        </Label>
        {!inApp && (
          <Shield
            className={`h-4 w-4 ${variant === 'dark' ? 'text-slate-300' : 'text-slate-400'}`}
          />
        )}
      </div>

      <div className={inApp ? 'flex flex-col gap-2 sm:flex-row' : 'relative'}>
        <Input
          ref={inputRef}
          id={inputId}
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="https://example.com"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            if (!hasInteracted) setHasInteracted(true);
            if (onErrorClear) onErrorClear();
          }}
          onBlur={() => {
            if (!hasInteracted) setHasInteracted(true);
          }}
          className={`${
            inApp
              ? 'h-11 rounded-lg bg-white sm:flex-1 md:text-base'
              : 'pl-6 pr-36 text-lg h-16 bg-white rounded-full border-2 shadow-sm transition-all duration-200 focus-visible:ring-0 focus:ring-offset-0 focus:shadow-md'
          } ${
            hasInteracted && validation.error
              ? 'border-red-400 focus:border-red-500'
              : hasInteracted && validation.warning
                ? 'border-yellow-400 focus:border-yellow-500'
                : hasInteracted && validation.info && validation.isValid
                  ? 'border-emerald-400 focus:border-emerald-500'
                  : inApp
                    ? 'border-slate-300'
                    : 'border-slate-200 focus:border-blue-500'
          }`}
          disabled={isLoading}
          autoFocus={autoFocus}
          data-testid="input-url"
        />
        <div className={inApp ? 'contents' : 'absolute inset-y-0 right-0 flex items-center pr-2'}>
          <Button
            type="submit"
            variant={inApp ? buttonVariant : 'primary'}
            size={inApp ? 'lg' : undefined}
            // Never disabled for a wrong address: Enter then does nothing, with no message.
            disabled={isLoading}
            data-testid="button-analyze"
          >
            {isLoading ? (
              <>
                <div className="animate-spin rounded-full h-4 w-4 border-2 border-white/30 border-t-white mr-2"></div>
                <span>{inApp ? 'Starting the scan...' : 'Analyzing...'}</span>
              </>
            ) : (
              <span>{inApp ? 'Scan page' : 'Analyze'}</span>
            )}
          </Button>
        </div>
      </div>

      {serverError ? (
        <p
          role="alert"
          className={`${hint} ${variant === 'dark' ? 'text-red-400' : 'text-red-600'}`}
        >
          {serverError}
        </p>
      ) : hasInteracted && validation.error ? (
        <p className={`${hint} ${variant === 'dark' ? 'text-red-400' : 'text-red-600'}`}>
          {validation.error}
        </p>
      ) : hasInteracted && validation.warning ? (
        <p className={`${hint} ${variant === 'dark' ? 'text-yellow-400' : 'text-yellow-600'}`}>
          {validation.warning}
        </p>
      ) : !hasInteracted || !url.trim() ? (
        <p className={`${hint} ${variant === 'dark' ? 'text-slate-300' : 'text-slate-500'}`}>
          {inApp ? 'Enter the address of a public page.' : 'Enter a public website URL to analyze.'}
        </p>
      ) : (
        // Keep the line's height. The form has autofocus, and removing this
        // line on blur moved everything below it up between mouse-down and
        // mouse-up, so the first click on a button below the form was lost.
        <p className={hint} aria-hidden="true">
          &nbsp;
        </p>
      )}
    </form>
  );
}
