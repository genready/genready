import * as React from 'react';
import { ChevronDown } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * Built on native <details>/<summary> instead of @radix-ui/react-accordion.
 * Radix's Collapsible.Content never renders children unless the item is
 * open - even with forceMount, it still gates on `isOpen` internally
 * (@radix-ui/react-collapsible dist/index.mjs: `children: isOpen && children`)
 * and sets the native `hidden` attribute when closed. That made every FAQ
 * answer invisible to non-JS crawlers, since SSR always renders the closed
 * state. <details> content is always present in the DOM; only CSS hides it
 * when closed, so crawlers see the text regardless of JS.
 *
 * `group/accordion` has a name, so that `group-hover:` inside an item does not
 * answer to the whole item.
 *
 * API surface matches the current call sites only - not the full Radix
 * Accordion API. An item takes `open` and `onToggle` of <details>.
 */

const AccordionGroupContext = React.createContext<string | undefined>(undefined);

interface AccordionProps extends React.HTMLAttributes<HTMLDivElement> {
  type?: 'single' | 'multiple';
  collapsible?: boolean;
}

const Accordion = React.forwardRef<HTMLDivElement, AccordionProps>(
  ({ type = 'single', collapsible: _collapsible, className, children, ...props }, ref) => {
    // A shared `name` makes sibling <details> mutually exclusive natively
    // (Baseline since 2023) - the native equivalent of Radix's type="single".
    const groupName = React.useId();
    return (
      <div ref={ref} className={className} {...props}>
        <AccordionGroupContext.Provider value={type === 'single' ? groupName : undefined}>
          {children}
        </AccordionGroupContext.Provider>
      </div>
    );
  },
);
Accordion.displayName = 'Accordion';

interface AccordionItemProps extends React.DetailsHTMLAttributes<HTMLDetailsElement> {
  value?: string;
}

const AccordionItem = React.forwardRef<HTMLDetailsElement, AccordionItemProps>(
  ({ className, value: _value, ...props }, ref) => {
    const groupName = React.useContext(AccordionGroupContext);
    return (
      <details
        ref={ref}
        name={groupName}
        className={cn('group/accordion border-b', className)}
        {...props}
      />
    );
  },
);
AccordionItem.displayName = 'AccordionItem';

const AccordionTrigger = React.forwardRef<HTMLElement, React.HTMLAttributes<HTMLElement>>(
  ({ className, children, ...props }, ref) => (
    <summary
      ref={ref as React.Ref<HTMLElement>}
      className={cn(
        'flex flex-1 cursor-pointer list-none items-center justify-between gap-3 transition-all hover:underline [&::-webkit-details-marker]:hidden',
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown className="h-4 w-4 shrink-0 transition-transform duration-200 group-open/accordion:rotate-180" />
    </summary>
  ),
);
AccordionTrigger.displayName = 'AccordionTrigger';

const AccordionContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, children, ...props }, ref) => (
    <div ref={ref} className={cn('pb-4 pt-0 text-sm', className)} {...props}>
      {children}
    </div>
  ),
);
AccordionContent.displayName = 'AccordionContent';

export { Accordion, AccordionItem, AccordionTrigger, AccordionContent };
