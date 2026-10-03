import { memo, Suspense, type ComponentType } from 'react';

/**
 * Wraps a prop-less, server-rendered component so the browser hydrates it
 * after the rest of the page instead of in the same long task.
 *
 * How: a server-rendered <Suspense> boundary arrives "dehydrated". React 18
 * skips it during the first hydration pass and hydrates it later at offscreen
 * priority, in 5ms slices that yield to the main thread. The server HTML stays
 * on screen the whole time, so nothing visibly changes. A click or keypress
 * inside it before then hydrates that boundary first and replays the event.
 *
 * Prop-less and memoised on purpose: if a parent re-render reached the
 * boundary before it hydrated, React would have to hydrate it right away at
 * the parent's priority, which brings back the long task this avoids.
 */
export function deferHydration(Component: ComponentType): ComponentType {
  function Deferred() {
    return (
      <Suspense fallback={null}>
        <Component />
      </Suspense>
    );
  }
  Deferred.displayName = `DeferHydration(${Component.displayName || Component.name || 'Component'})`;
  return memo(Deferred);
}
