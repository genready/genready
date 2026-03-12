import { spawn } from "child_process";
import path from "path";

const SCRIPT_PATH = path.resolve(process.cwd(), "scripts/prerender.cjs");
const ROOT_DIR = process.cwd();

/**
 * Prerender a single page and reload PM2 in the background.
 * Non-blocking — errors are logged but don't affect the caller.
 */
export function prerenderPage(urlPath: string): void {
  console.log(`[prerender] Triggering prerender for ${urlPath}`);

  const child = spawn("node", [SCRIPT_PATH, "--page", urlPath], {
    cwd: ROOT_DIR,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });

  let output = "";
  child.stdout?.on("data", (d) => (output += d.toString()));
  child.stderr?.on("data", (d) => (output += d.toString()));

  child.on("close", (code) => {
    if (code === 0) {
      console.log(`[prerender] ✓ ${urlPath} prerendered successfully`);
      // Reload PM2 to pick up the new prerendered file
      const reload = spawn("pm2", ["reload", "genready"], {
        cwd: ROOT_DIR,
        stdio: "ignore",
        detached: true,
      });
      reload.unref();
    } else {
      console.error(`[prerender] ✗ ${urlPath} failed (code ${code})`);
      if (output) console.error(`[prerender] Output: ${output.slice(-300)}`);
    }
  });

  child.unref();
}

/**
 * Prerender an article page and the listing page for its category.
 */
export function prerenderArticle(category: string, slug: string): void {
  const articlePath = `/${category}/${slug}`;
  const listPath = `/${category}`;

  // Small delay between renders to avoid port conflicts
  prerenderPage(articlePath);
  setTimeout(() => prerenderPage(listPath), 20000);
}
