import type { ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';
import { cn } from '@/lib/utils';

/**
 * An error in the team and invite screens. The shared destructive Alert sets
 * white text on a pale pink background, which cannot be read, so the colors
 * are set here.
 */
export function ErrorNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Alert
      variant="destructive"
      className={cn('border-red-200 bg-red-50 text-sm text-red-800', className)}
    >
      {children}
    </Alert>
  );
}
