// Throwaway. Does a plain-http localhost page work in each browser engine?
import { chromium, firefox, webkit } from '@playwright/test';
for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
  try {
    const b = await engine.launch(); const ctx = await b.newContext(); const p = await ctx.newPage();
    const failed = []; p.on('requestfailed', (r) => failed.push(r.url()));
    await p.goto('http://localhost:5000/auth', { waitUntil: 'load', timeout: 30000 }).catch((e) => failed.push(e.message.slice(0, 80)));
    await p.waitForTimeout(3000);
    const cookies = (await ctx.cookies()).map((c) => c.name);
    const inputs = await p.locator('input').count();
    const hydrated = await p.evaluate(() => { const r = document.querySelector('#root > *'); return !!r && Object.keys(r).some((k) => k.startsWith('__react')); });
    console.log(`BROWSER ${name}: inputs=${inputs} hydrated=${hydrated} cookies=${cookies} failed=${failed.length} ${failed.slice(0, 3).join(' ')}`);
    await b.close();
  } catch (e) { console.log(`BROWSER ${name}: ERROR ${e.message.slice(0, 200)}`); }
}
