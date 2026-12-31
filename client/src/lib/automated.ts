/**
 * True when software controls the browser (Playwright, Selenium). The browser
 * says it about itself, nothing is read from the device of a visitor.
 */
export const isAutomated = (): boolean =>
  typeof navigator !== 'undefined' && navigator.webdriver === true;

/** For the body of a request that the server counts as an event (server/services/traffic.ts). */
export const automatedMark = (): { automated?: true } => (isAutomated() ? { automated: true } : {});
