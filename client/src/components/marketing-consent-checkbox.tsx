import { MARKETING_CONSENT_TEXT } from '@shared/marketingConsent';

interface MarketingConsentCheckboxProps {
  /** Unique per page: the label points at it. */
  id: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}

/**
 * The one marketing consent box (GDPR). Unchecked by default; the caller owns
 * the state. A native checkbox keeps keyboard and screen reader support, and
 * the whole sentence is the click target through the label.
 */
export function MarketingConsentCheckbox({
  id,
  checked,
  onCheckedChange,
  disabled,
}: MarketingConsentCheckboxProps) {
  return (
    <div className="flex items-start gap-2">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onCheckedChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 accent-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        data-testid="checkbox-marketing-consent"
      />
      <label htmlFor={id} className="cursor-pointer text-sm leading-snug text-slate-700">
        {MARKETING_CONSENT_TEXT}
      </label>
    </div>
  );
}
