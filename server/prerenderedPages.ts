/**
 * The prerendered files that server/static.ts may send. The list is read once
 * at the start, so no request has to look at the disk. A change of an article
 * updates the list here (server/utils/articlePages.ts), without a restart.
 */
import fs from 'node:fs';
import path from 'node:path';

let folder = '';
const routes = new Set<string>();
const fileOf = (route: string) => path.join(folder, `${route}.html`);

/** Read the list again from `dir`. Gives the number of pages. */
export function loadPrerenderedPages(dir: string): number {
  folder = dir;
  routes.clear();
  if (!fs.existsSync(dir)) return 0;
  const scan = (current: string, prefix: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        scan(path.join(current, entry.name), `${prefix}/${entry.name}`);
      } else if (entry.name.endsWith('.html')) {
        routes.add(`${prefix}/${entry.name.replace(/\.html$/, '')}`);
      }
    }
  };
  scan(dir, '');
  return routes.size;
}

/** The file for this route, or null. */
export function prerenderedFile(route: string): string | null {
  return routes.has(route) ? fileOf(route) : null;
}

/** The prerender script wrote the file of this route. */
export function addPrerenderedPage(route: string): void {
  if (folder && fs.existsSync(fileOf(route))) routes.add(route);
}

/** Send this page no longer. The file goes too, or the next start would find it. */
export function removePrerenderedPage(route: string): void {
  if (!routes.delete(route)) return;
  try {
    fs.rmSync(fileOf(route), { force: true });
  } catch (error) {
    console.error(`[prerender] Could not remove the file of ${route}:`, error);
  }
}
