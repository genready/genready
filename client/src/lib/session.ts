const SESSION_ID_KEY = 'analysis_session_id';

function generateSessionId(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function getSessionId(): string {
  if (typeof window === 'undefined') {
    // Server render: no storage to read and nothing to persist. A fresh id
    // keeps callers working; it never reaches the browser.
    return generateSessionId();
  }

  let sessionId = localStorage.getItem(SESSION_ID_KEY);

  if (!sessionId) {
    sessionId = generateSessionId();
    localStorage.setItem(SESSION_ID_KEY, sessionId);
  }

  return sessionId;
}

export function clearSessionId(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(SESSION_ID_KEY);
}
