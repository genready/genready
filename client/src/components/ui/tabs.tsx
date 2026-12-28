import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * Built on native radio inputs instead of @radix-ui/react-tabs. Radix's
 * Tabs.Content only mounts the active panel into the DOM - SSR always
 * renders just the default tab, so a crawler that never runs JS never sees
 * any other panel (the same bug the Accordion component fixes for
 * accordions; see accordion.tsx). Every TabsContent panel stays in the DOM
 * here; a hidden radio inside each trigger's <label> drives visibility via
 * a small per-panel CSS rule keyed to that radio's globally unique
 * (React.useId()) name+value pair, so switching tabs works without JS and a
 * crawler sees every panel's content regardless. The unique-name scoping
 * also keeps nested <Tabs> (e.g. admin.tsx) from cross-triggering each
 * other, and doesn't depend on TabsContent being a direct child of Tabs -
 * both matter since real call sites do both.
 *
 * With `value` and `onValueChange` the page decides which tab is open, for
 * example from its address (pages/report). Without them the browser does it.
 *
 * API surface matches the current call sites only - not the full Radix Tabs API.
 */

function escapeCssString(value: string): string {
  return value.replace(/[\\"]/g, (char) => `\\${char}`);
}

interface TabsContextValue {
  name: string;
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
}

const TabsContext = React.createContext<TabsContextValue | null>(null);

function useTabsContext(component: string): TabsContextValue {
  const ctx = React.useContext(TabsContext);
  if (!ctx) throw new Error(`<${component}> must be rendered inside <Tabs>`);
  return ctx;
}

interface TabsProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'defaultValue'> {
  defaultValue?: string;
  /** The open tab, when the page decides it. Give `onValueChange` with it. */
  value?: string;
  onValueChange?: (value: string) => void;
}

const Tabs = React.forwardRef<HTMLDivElement, TabsProps>(
  ({ defaultValue, value, onValueChange, className, children, ...props }, ref) => {
    const name = React.useId();
    return (
      <TabsContext.Provider value={{ name, defaultValue, value, onValueChange }}>
        <div ref={ref} className={cn('tabs-root', className)} {...props}>
          {children}
        </div>
      </TabsContext.Provider>
    );
  },
);
Tabs.displayName = 'Tabs';

const TabsList = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'tabs-list inline-flex h-10 max-md:h-auto items-center justify-center rounded-md bg-muted p-1 text-muted-foreground',
        className,
      )}
      {...props}
    />
  ),
);
TabsList.displayName = 'TabsList';

interface TabsTriggerProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  value: string;
}

const TabsTrigger = React.forwardRef<HTMLLabelElement, TabsTriggerProps>(
  ({ value, className, children, ...props }, ref) => {
    const tabs = useTabsContext('TabsTrigger');
    const checked =
      tabs.value === undefined
        ? { defaultChecked: value === tabs.defaultValue }
        : { checked: value === tabs.value };
    return (
      <label
        ref={ref}
        className={cn(
          'tabs-trigger inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1.5 max-md:min-h-11 text-sm font-medium text-slate-600 cursor-pointer transition-all has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:checked]:bg-background has-[:checked]:text-foreground has-[:checked]:shadow-sm',
          className,
        )}
        {...props}
      >
        {/* Implicit label/input association - the input doesn't need an id,
            clicking anywhere in the label checks it. */}
        <input
          type="radio"
          name={tabs.name}
          value={value}
          {...checked}
          onChange={() => tabs.onValueChange?.(value)}
          className="sr-only"
        />
        {children}
      </label>
    );
  },
);
TabsTrigger.displayName = 'TabsTrigger';

interface TabsContentProps extends React.HTMLAttributes<HTMLElement> {
  value: string;
}

const TabsContent = React.forwardRef<HTMLElement, TabsContentProps>(
  ({ value, className, children, ...props }, ref) => {
    const { name } = useTabsContext('TabsContent');
    const panelKey = `${name}::${value}`;
    // dangerouslySetInnerHTML, not a text child: a <style> tag's content is
    // raw CSS text (like <script>), but JSX text children go through React's
    // normal HTML-entity escaping, which turns our quotes into `&quot;` -
    // invalid CSS the browser silently fails to parse. The interpolated
    // name/value are pre-escaped above for the CSS string context.
    const css = `html:has(input[name="${escapeCssString(name)}"][value="${escapeCssString(value)}"]:checked) [data-tabs-panel="${escapeCssString(panelKey)}"]{display:block}`;
    return (
      <>
        <style dangerouslySetInnerHTML={{ __html: css }} />
        <section
          ref={ref}
          data-tabs-panel={panelKey}
          className={cn(
            'tabs-panel mt-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
            className,
          )}
          {...props}
        >
          {children}
        </section>
      </>
    );
  },
);
TabsContent.displayName = 'TabsContent';

export { Tabs, TabsList, TabsTrigger, TabsContent };
