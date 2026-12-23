import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { fetchReportPdf, messageOf } from '../lib/api-clients';

interface ClientReportButtonProps extends Pick<ButtonProps, 'variant' | 'size' | 'className'> {
  /** The PDF endpoint of the client. */
  path: string;
  label: string;
  /** For a screen reader: which report the button makes. */
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * Makes the client report and saves it. The render takes up to 60 seconds, so
 * the button says what happens and blocks a second click. The limiter and a
 * failed render answer with a message: the toast shows it as it is.
 */
export function ClientReportButton({
  path,
  label,
  ariaLabel,
  disabled,
  variant = 'outline',
  size = 'sm',
  className,
}: ClientReportButtonProps) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const download = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { blob, filename } = await fetchReportPdf(path);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      toast({
        title: 'We could not make the report',
        description: messageOf(err, 'Try again in a moment.'),
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      disabled={disabled || busy}
      aria-busy={busy}
      aria-label={busy ? undefined : ariaLabel}
      onClick={download}
    >
      {busy ? (
        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
      ) : (
        <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden />
      )}
      {busy ? 'Preparing the report...' : label}
    </Button>
  );
}
