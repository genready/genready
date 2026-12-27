const fs = require('fs');
const path = require('path');

// Load .env file into env vars for PM2
function loadEnv(envPath) {
  const env = {};
  try {
    const content = fs.readFileSync(envPath, 'utf8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIndex = trimmed.indexOf('=');
      if (eqIndex === -1) continue;
      const key = trimmed.slice(0, eqIndex).trim();
      let val = trimmed.slice(eqIndex + 1).trim();
      // Strip surrounding quotes
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      env[key] = val;
    }
  } catch (e) {
    console.error('Failed to load .env:', e.message);
  }
  return env;
}

const dotenv = loadEnv(path.join(__dirname, '.env'));

module.exports = {
  apps: [
    {
      // ── Trafilatura extraction sidecar (Python) ────────────────────────────
      // Simulates Camp A AI crawler extraction (GPTBot, ClaudeBot, PerplexityBot)
      // genready falls back to Readability automatically if this service is down
      name: 'extractor',
      script: '/home/petko/extractor-venv/bin/uvicorn',
      args: 'scripts.extractor:app --host 127.0.0.1 --port 5001 --workers 1',
      cwd: '/home/petko/genready-ai',
      interpreter: 'none',
      autorestart: true,
      max_restarts: 20,
      restart_delay: 2000,
      max_memory_restart: '300M',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      error_file: '/home/petko/genready-ai/logs/extractor-error.log',
      out_file: '/home/petko/genready-ai/logs/extractor-out.log',
      merge_logs: true,
      watch: false,
    },
    {
      name: 'genready',
      script: 'dist/index.js',
      cwd: '/home/petko/genready-ai',
      // Single fork instance: the startup block (scheduled scans, cleanup,
      // verification recheck) runs on every instance and is not cluster-safe,
      // so running >1 instance would double-execute those jobs.
      instances: 1,
      exec_mode: 'fork',
      // Heap limit in MB. Without it node takes a limit from the memory of the
      // host, about 2 GB, and collects garbage late: PM2 restarts the process
      // at max_memory_restart first. The 400 MB between the two limits are for
      // memory outside the heap.
      node_args: '--max-old-space-size=1000',
      env: {
        ...dotenv,
        NODE_ENV: 'production',
        PORT: 5000,
        // The cloud is never a self-hosted copy. With '1' the server changes
        // the tables of its database at start (server/selfHost/migrate.ts).
        // Set here, after the spread, so that a value in .env cannot win.
        SELF_HOSTED: '0',
        // '1' starts no scheduled scan, no cleanup and no other job
        // (server/startJobs.ts). Only scripts/prerender.cjs sets it, for its own
        // server. PM2 keeps a value until another one replaces it.
        PRERENDER_SERVER: '0',
        // SSR route allowlist (comma separated wouter patterns, or * for all).
        // Empty disables SSR entirely (SPA fallback for everything), which is
        // rollout step 1 and the state this file must stay in when merged: the
        // deploy workflow runs `pm2 startOrRestart ecosystem.config.cjs
        // --update-env`, so whatever is written here IS what production runs.
        // Advancing the rollout (step 2: '/privacy,/terms,/support,/refund') is
        // a deliberate human decision - edit this one line and restart.
        // Declared explicitly rather than left to .env so the live value is
        // visible here, and so it wins over any stale value in that file.
        SSR_ROUTES: '*',
        // Section-scoped analysis rollout. 'off' keeps discovery writing
        // sections = null, so every analysis renders through the legacy
        // byType path. Set to 'on' to enable. Declared explicitly (same
        // reasoning as SSR_ROUTES above) so the live value is visible here
        // and wins over any stale value in .env.
        SECTION_ANALYSIS: 'on',
        // glibc keeps freed memory in up to 8 pools for each CPU, so the
        // process stays large after a burst of scans. Two pools keep less.
        // Read once at the start of the process, so it must be set here.
        MALLOC_ARENA_MAX: '2',
      },
      // Restart on crash
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5000,
      // Memory limit. Raised from 512M: SSR keeps request-scoped React query
      // client trees alive during render in this long-lived process, which
      // adds memory pressure beyond the SPA-only baseline. Raised from 900M on
      // 2026-10-07 (Kris chose 1.2-1.5 GB): three long pages analysed at once
      // peak above 900 MB. The host has 7.7 GB and no swap; the shared analysis
      // limit (server/workers/analysisSlots.ts) keeps it at three pages.
      max_memory_restart: '1400M',
      // Logging
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      error_file: '/home/petko/genready-ai/logs/error.log',
      out_file: '/home/petko/genready-ai/logs/out.log',
      merge_logs: true,
      // Graceful shutdown. On stop the app waits up to 30s for running scans
      // (gracefulShutdown in server/index.ts), then closes the browser and the
      // database pool. 5000 here killed it 25s before that wait could end.
      kill_timeout: 40000,
      // Signal the app only. With the default (true) PM2 also signals
      // Chromium, which exits at once and fails every scan in a render. The
      // app closes the browser itself when the scans are done.
      treekill: false,
      // Wait for the app's process.send('ready') before marking it online.
      // If a boot hangs before binding the port, PM2 kills and restarts it
      // after listen_timeout instead of leaving it "online" but dead.
      wait_ready: true,
      listen_timeout: 30000,
      // Watch (disabled in production)
      watch: false,
    },
  ],
};
