/** On a form that must not lose an Enter that comes before React starts. */
export const EARLY_SUBMIT_ATTRIBUTE = 'data-early-submit';

/**
 * Runs in the page of the server, before our app loads. Until React starts, a
 * browser sends the form itself: the page loads again and the typed address is
 * gone. This script stops that and marks the form with aria-busy. The form
 * removes the attribute when it starts, and then does what the person asked.
 */
export const EARLY_SUBMIT_SCRIPT = `document.addEventListener('submit',function(e){var f=e.target;if(f.hasAttribute('${EARLY_SUBMIT_ATTRIBUTE}')){e.preventDefault();f.setAttribute('aria-busy','true')}},true)`;
