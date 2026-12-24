// Throwaway. Usage: node .spike/patch.mjs pg|proxy [docker]
import { readFileSync, writeFileSync } from 'node:fs';
const [mode, docker] = process.argv.slice(2);
const swap = (file, pairs) => {
  let s = readFileSync(file, 'utf8');
  for (const [a, b] of pairs) {
    if (!s.includes(a)) throw new Error(`${file}: not found: ${a}`);
    s = s.replace(a, () => b);
  }
  writeFileSync(file, s);
};
if (mode === 'pg') {
  swap('server/db.ts', [
    ["import { Pool, neonConfig } from '@neondatabase/serverless';", "import pg from 'pg';\nconst { Pool } = pg;"],
    ["import { drizzle } from 'drizzle-orm/neon-serverless';", "import { drizzle } from 'drizzle-orm/node-postgres';"],
    ["import ws from 'ws';\n", ''],
    ['neonConfig.webSocketConstructor = ws;', ''],
  ]);
} else if (mode === 'proxy') {
  swap('server/db.ts', [
    ['neonConfig.webSocketConstructor = ws;',
      "neonConfig.webSocketConstructor = ws;\nneonConfig.wsProxy = () => 'localhost:5433/v1';\nneonConfig.useSecureWebSocket = false;\nneonConfig.pipelineTLS = false;\nneonConfig.pipelineConnect = false;"],
  ]);
}
if (docker) {
  swap('Dockerfile', [
    ['RUN npm run build', 'RUN npx vite build && npx vite build --ssr src/entry-server.tsx --outDir ../dist/server && node build-server.js'],
    ['COPY package.json ./\n\n# Install', 'COPY package.json tsconfig.json drizzle.config.ts ./\nCOPY shared ./shared\nENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright\n\n# Install'],
  ]);
}
