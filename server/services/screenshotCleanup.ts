/**
 * JavaScript Site-shot runs on the page before it takes the report
 * screenshot, so the thumbnail shows the page and not a consent wall.
 *
 * `no_cookie_popup` alone missed common consent platforms: BBC Good Food's
 * screenshot was its full-screen consent dialog and The Guardian's was a
 * donation overlay. This removes known consent containers and any large
 * fixed overlay, and lets the page scroll again. It hides them; it never
 * clicks Accept, so no consent is given on anyone's behalf.
 */
export const SCREENSHOT_CLEANUP_JS = `(() => {
  const CONSENT = /onetrust|ot-sdk|didomi|qc-cmp|sp_message|sourcepoint|cookiebot|cybotcookiebot|usercentrics|truste|trustarc|osano|fc-consent|cmp-container|cookie-?(banner|consent|notice|bar|law)|consent-?(banner|manager|modal)|gdpr/i;
  const label = (el) => (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '');
  const vw = window.innerWidth || 1200, vh = window.innerHeight || 800;
  for (const el of Array.from(document.querySelectorAll('body *'))) {
    if (!el.isConnected) continue;
    if (CONSENT.test(label(el))) { el.remove(); continue; }
    const s = getComputedStyle(el);
    if (s.position !== 'fixed' && s.position !== 'sticky') continue;
    const r = el.getBoundingClientRect();
    const big = r.width * r.height > vw * vh * 0.3;
    const z = parseInt(s.zIndex, 10);
    const modal = el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true';
    if (big || (modal && z >= 100)) el.remove();
  }
  for (const node of [document.documentElement, document.body]) {
    if (!node) continue;
    node.style.setProperty('overflow', 'auto', 'important');
    node.style.setProperty('position', 'static', 'important');
  }
})();`;
