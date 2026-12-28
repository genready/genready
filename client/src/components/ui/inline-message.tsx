import { CheckCircle2, XCircle, Info, AlertTriangle, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export type InlineMessageVariant = 'success' | 'error' | 'info' | 'warning';

interface InlineMessageProps {
  variant: InlineMessageVariant;
  title?: string;
  message?: string;
  onDismiss?: () => void;
  className?: string;
}

interface VariantConfig {
  icon: React.ElementType;
  wrapper: string;
  iconClass: string;
}

const config: Record<InlineMessageVariant, VariantConfig> = {
  success: {
    icon: CheckCircle2,
    wrapper: 'bg-green-50 border border-green-200 text-green-800',
    iconClass: 'text-green-500',
  },
  error: {
    icon: XCircle,
    wrapper: 'bg-red-50 border border-red-200 text-red-800',
    iconClass: 'text-red-500',
  },
  info: {
    icon: Info,
    wrapper: 'bg-blue-50 border border-blue-200 text-blue-800',
    iconClass: 'text-blue-500',
  },
  warning: {
    icon: AlertTriangle,
    wrapper: 'bg-yellow-50 border border-yellow-200 text-yellow-800',
    iconClass: 'text-yellow-500',
  },
};

export function InlineMessage({
  variant,
  title,
  message,
  onDismiss,
  className,
}: InlineMessageProps) {
  const { icon: Icon, wrapper, iconClass } = config[variant];

  return (
    <div
      role="alert"
      className={cn('flex items-start gap-3 rounded-lg px-4 py-3 text-sm', wrapper, className)}
    >
      <Icon className={cn('h-5 w-5 flex-shrink-0 mt-0.5', iconClass)} />
      <div className="flex-1 min-w-0">
        {title && <p className="font-semibold leading-snug">{title}</p>}
        {message && <p className="mt-0.5 leading-snug">{message}</p>}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="relative max-md:before:absolute max-md:before:-inset-[14px] max-md:before:content-[''] flex-shrink-0 opacity-60 hover:opacity-100 transition-opacity"
          aria-label="Dismiss"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
