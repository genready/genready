import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

interface LoadErrorProps {
  children: string;
  onRetry: () => void;
}

/** A list that did not load, with the way to ask again. */
export function LoadError({ children, onRetry }: LoadErrorProps) {
  return (
    <Alert
      variant="destructive"
      className="flex flex-wrap items-center justify-between gap-3 border-red-200 bg-red-50 text-sm text-red-800"
    >
      <p>{children}</p>
      <Button variant="outline" size="sm" className="text-slate-900" onClick={onRetry}>
        Try again
      </Button>
    </Alert>
  );
}
