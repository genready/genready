// Throwaway. Health, home page, sign-up, one scan. Prints one line per step.
const base = process.env.BASE || 'http://localhost:5000';
const jar = new Map();
const pw = `Aa1-${crypto.randomUUID()}`;
const say = (k, v) => console.log(`FLOW ${k}: ${v}`);
async function call(path, init = {}) {
  const headers = { ...(init.headers || {}), cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
  const r = await fetch(base + path, { ...init, headers, redirect: 'manual' });
  for (const c of r.headers.getSetCookie()) { const [k, ...v] = c.split(';')[0].split('='); jar.set(k, v.join('=')); }
  return r;
}
const post = async (path, body, token) => call(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': token }, body: JSON.stringify(body) });
let up = false;
for (let i = 0; i < 45 && !up; i++) { try { up = (await fetch(base + '/health')).ok; } catch {} if (!up) await new Promise((r) => setTimeout(r, 2000)); }
say('health', up);
if (!up) process.exit(1);
await new Promise((r) => setTimeout(r, 8000));
const home = await call('/'); const html = await home.text();
say('home', `${home.status}, h1=${html.includes('<h1')}, ssr=${html.includes('__QUERY_STATE__')}, umami=${html.includes('analytics.hdrobots.com')}`);
const token = (await (await call('/api/csrf-token')).json()).csrfToken;
const reg = await post('/api/auth/register', { username: 'selfhoster', email: 'dev@example.com', password: pw, confirmPassword: pw, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' }, token);
say('register', `${reg.status} ${(await reg.text()).slice(0, 160)}`);
const t0 = Date.now();
const scan = await post('/api/analyze', { url: process.env.SCAN_URL || 'https://example.com/' }, token);
const scanText = await scan.text(); say('analyze', `${scan.status} ${scanText.slice(0, 160)}`);
const { jobId } = scan.ok ? JSON.parse(scanText) : {};
if (!jobId) process.exit(1);
let st = {};
for (let i = 0; i < 90; i++) { st = await (await call(`/api/report/${jobId}/status`)).json(); if (['complete', 'failed', 'error'].includes(st.status)) break; await new Promise((r) => setTimeout(r, 2000)); }
say('scan', `${st.status} in ${Math.round((Date.now() - t0) / 1000)}s`);
const rep = await (await call(`/api/report/${jobId}`)).json();
say('score', rep.overallScore ?? rep.scores?.overall ?? Object.keys(rep).slice(0, 20).join(','));
say('llmData (no AI key is set)', JSON.stringify(rep.llmData)?.slice(0, 400));
process.exit(st.status === 'complete' ? 0 : 1);
