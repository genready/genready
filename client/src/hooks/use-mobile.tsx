import * as React from 'react';

const MOBILE_BREAKPOINT = 768;

// Read the width during the first render, not only in an effect: answering
// "desktop" first made a phone paint the desktop report layout and then snap
// to mobile (a 0.35 layout shift). Only client-rendered pages (the report and
// the dashboard) use this hook, so there is no server HTML to disagree with;
// the typeof guard covers tests that render without a window.
function isMobileNow(): boolean | undefined {
  return typeof window === 'undefined' ? undefined : window.innerWidth < MOBILE_BREAKPOINT;
}

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(isMobileNow);

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    };
    mql.addEventListener('change', onChange);
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  return !!isMobile;
}
