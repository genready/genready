import { useState, useEffect, useRef, useId } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Globe, Shield } from 'lucide-react';

interface UrlInputFormProps {
  onSubmit: (url: string) => void;
  isLoading?: boolean;
  initialUrl?: string;
  serverError?: string | null;
  onErrorClear?: () => void;
  autoFocus?: boolean;
  variant?: 'light' | 'dark';
}

interface ValidationState {
  isValid: boolean;
  error?: string;
  warning?: string;
  info?: string;
}

export function UrlInputForm({
  onSubmit,
  isLoading,
  initialUrl,
  serverError,
  onErrorClear,
  autoFocus = false,
  variant = 'light',
}: UrlInputFormProps) {
  // Home renders this form twice, so a fixed id would point both labels at the first input.
  const inputId = useId();
  const [url, setUrl] = useState(initialUrl || '');
  const [validation, setValidation] = useState<ValidationState>({ isValid: true });
  const [hasInteracted, setHasInteracted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialUrl) {
      setUrl(initialUrl);
    }
  }, [initialUrl]);

  // Auto-select text on mount
  useEffect(() => {
    if (inputRef.current && url) {
      inputRef.current.select();
    }
  }, []);

  // Validate URL on change (with debounce effect)
  useEffect(() => {
    if (!hasInteracted || !url.trim()) {
      setValidation({ isValid: true });
      return;
    }

    const timer = setTimeout(() => {
      validateUrlInput(url);
    }, 500);

    return () => clearTimeout(timer);
  }, [url, hasInteracted]);

  const validateUrlInput = (inputUrl: string) => {
    const trimmedUrl = inputUrl.trim();

    // Check for empty input
    if (!trimmedUrl) {
      setValidation({ isValid: false, error: 'Please enter a URL' });
      return;
    }

    // Add protocol if missing
    let processedUrl = trimmedUrl;
    if (!processedUrl.startsWith('http://') && !processedUrl.startsWith('https://')) {
      processedUrl = 'https://' + processedUrl;
    }

    // Try to parse the URL
    try {
      const urlObj = new URL(processedUrl);

      // Check for valid hostname format
      const hostname = urlObj.hostname;

      // Hostname must contain at least one dot (for TLD) or be an IP address
      const hasValidDomain = hostname.includes('.') || /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname);

      if (!hasValidDomain) {
        setValidation({
          isValid: false,
          error: 'Please enter a valid domain name (e.g., example.com)',
        });
        return;
      }

      // Check for basic domain name validity (no spaces, valid characters)
      if (
        !/^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/.test(
          hostname,
        )
      ) {
        setValidation({
          isValid: false,
          error: 'Domain name contains invalid characters',
        });
        return;
      }

      // Check for suspicious patterns
      if (
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname.startsWith('192.168.') ||
        hostname.startsWith('10.') ||
        hostname.startsWith('172.')
      ) {
        setValidation({
          isValid: false,
          error: 'Local and private network URLs are not allowed for security reasons',
        });
        return;
      }

      // Check for non-HTTP(S) protocols
      if (!['http:', 'https:'].includes(urlObj.protocol)) {
        setValidation({
          isValid: false,
          error: `Only HTTP and HTTPS protocols are allowed. Found: ${urlObj.protocol}`,
        });
        return;
      }

      // Check URL length
      if (processedUrl.length > 2048) {
        setValidation({
          isValid: false,
          error: 'URL is too long (maximum 2048 characters)',
        });
        return;
      }

      // Warn about HTTP (but allow it)
      if (urlObj.protocol === 'http:') {
        setValidation({
          isValid: true,
          warning:
            'This site uses HTTP instead of HTTPS. The analysis will proceed, but the site may have security limitations.',
          info: 'We recommend analyzing sites that use HTTPS for better security.',
        });
        return;
      }

      // All checks passed
      setValidation({
        isValid: true,
        info: 'URL looks good! Ready to analyze.',
      });
    } catch {
      setValidation({
        isValid: false,
        error: 'Please enter a valid URL format (e.g., https://example.com)',
      });
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!url.trim()) {
      setHasInteracted(true);
      setValidation({ isValid: false, error: 'Enter a valid URL' });
      return;
    }

    let processedUrl = url.trim();
    if (!processedUrl.startsWith('http://') && !processedUrl.startsWith('https://')) {
      processedUrl = 'https://' + processedUrl;
    }

    try {
      const urlObj = new URL(processedUrl);

      // Final security check before submission
      if (
        urlObj.hostname === 'localhost' ||
        urlObj.hostname === '127.0.0.1' ||
        urlObj.hostname.startsWith('192.168.') ||
        urlObj.hostname.startsWith('10.') ||
        urlObj.hostname.startsWith('172.')
      ) {
        setValidation({
          isValid: false,
          error: 'Local and private network URLs are not allowed for security reasons',
        });
        return;
      }

      onSubmit(processedUrl);
    } catch {
      setValidation({
        isValid: false,
        error: 'Please enter a valid URL format',
      });
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex items-center gap-2">
        <Label
          htmlFor={inputId}
          className={`block text-sm font-medium ${variant === 'dark' ? 'text-white' : 'text-slate-700'}`}
        >
          Website URL
        </Label>
        <Shield className={`h-4 w-4 ${variant === 'dark' ? 'text-slate-300' : 'text-slate-400'}`} />
      </div>

      <div className="relative">
        <Input
          ref={inputRef}
          id={inputId}
          type="text"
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
          className={`pl-6 pr-36 text-lg h-16 bg-white rounded-full border-2 shadow-sm transition-all duration-200 focus-visible:ring-0 focus:ring-offset-0 focus:shadow-md ${
            hasInteracted && validation.error
              ? 'border-red-400 focus:border-red-500'
              : hasInteracted && validation.warning
                ? 'border-yellow-400 focus:border-yellow-500'
                : hasInteracted && validation.info && validation.isValid
                  ? 'border-emerald-400 focus:border-emerald-500'
                  : 'border-slate-200 focus:border-blue-500'
          }`}
          disabled={isLoading}
          autoFocus={autoFocus}
          data-testid="input-url"
        />
        <div className="absolute inset-y-0 right-0 flex items-center pr-2">
          <Button
            type="submit"
            variant="primary"
            disabled={isLoading || (hasInteracted && !!url.trim() && !validation.isValid)}
            data-testid="button-analyze"
          >
            {isLoading ? (
              <>
                <div className="animate-spin rounded-full h-4 w-4 border-2 border-white/30 border-t-white mr-2"></div>
                <span>Analyzing...</span>
              </>
            ) : (
              <span>Analyze</span>
            )}
          </Button>
        </div>
      </div>

      {serverError ? (
        <p className={`text-sm pl-2 ${variant === 'dark' ? 'text-red-400' : 'text-red-600'}`}>
          {serverError}
        </p>
      ) : hasInteracted && validation.error ? (
        <p className={`text-sm pl-2 ${variant === 'dark' ? 'text-red-400' : 'text-red-600'}`}>
          {validation.error}
        </p>
      ) : hasInteracted && validation.warning ? (
        <p className={`text-sm pl-2 ${variant === 'dark' ? 'text-yellow-400' : 'text-yellow-600'}`}>
          {validation.warning}
        </p>
      ) : !hasInteracted || !url.trim() ? (
        <p className={`text-sm pl-2 ${variant === 'dark' ? 'text-slate-300' : 'text-slate-500'}`}>
          Enter a public website URL to analyze.
        </p>
      ) : (
        // Keep the line's height. The form has autofocus, and removing this
        // line on blur moved everything below it up between mouse-down and
        // mouse-up, so the first click on a button below the form was lost.
        <p className="text-sm pl-2" aria-hidden="true">
          &nbsp;
        </p>
      )}
    </form>
  );
}
