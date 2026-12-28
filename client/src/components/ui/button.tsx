import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'rounded-lg bg-primary text-primary-foreground hover:bg-link',
        primary:
          'rounded-full text-base font-semibold bg-blue-600 text-white hover:bg-blue-700 shadow-lg shadow-blue-500/25 hover:shadow-xl hover:shadow-blue-500/30 transition-all duration-300 hover:scale-[1.02] active:scale-[0.98]',
        destructive:
          'rounded-lg bg-destructive text-destructive-foreground hover:bg-destructive-hover',
        outline:
          'rounded-lg border border-input bg-background hover:bg-accent hover:text-accent-foreground',
        secondary: 'rounded-lg bg-secondary text-secondary-foreground hover:bg-secondary-hover',
        ghost: 'rounded-lg hover:bg-accent hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      // On a phone every button is 44 px high, for a finger. A minimum, so that
      // a height from the caller counts only on a larger screen.
      size: {
        default: 'h-10 px-4 py-2 max-md:min-h-11',
        sm: 'h-9 px-3 max-md:min-h-11',
        lg: 'h-11 px-8',
        icon: 'h-10 w-10 max-md:min-h-11 max-md:min-w-11',
      },
    },
    compoundVariants: [
      {
        variant: 'primary',
        class: 'h-12 px-6',
      },
    ],
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        // Marks button-styled links, which the global a:hover rule skips.
        data-button=""
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';

export { Button, buttonVariants };
