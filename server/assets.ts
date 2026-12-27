/**
 * The hashed files of the build (/assets): scripts, styles and pictures.
 *
 * One page view loads about 50 of them. They used to pass the sessions, the
 * CSRF check and every router, and were compressed again for each request,
 * although the build writes a .br and a .gz copy next to each file. Now they
 * go out before all of that.
 */
import compression from 'compression';
import express, { type Express, type RequestHandler } from 'express';
import path from 'path';

/** The compressed copies that the build writes, the smallest first (vite.config.ts). */
const COPIES = [
  { encoding: 'br', extension: '.br' },
  { encoding: 'gzip', extension: '.gz' },
] as const;

// The name of a file changes with its content, so a browser may keep it.
const OPTIONS = { maxAge: '1y', immutable: true, index: false } as const;

/** How much a client wants an encoding: 0 is not at all. */
function encodingWeights(header: string): (encoding: string) => number {
  const weights = new Map<string, number>();
  for (const part of header.toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map((text) => text.trim());
    if (!name) continue;
    const q = params.find((param) => param.startsWith('q='));
    weights.set(name, q ? Number(q.slice(2)) || 0 : 1);
  }
  return (encoding) => weights.get(encoding) ?? weights.get('*') ?? 0;
}

/** The copies that a client takes, the best one first. */
function copiesFor(header: string) {
  const weight = encodingWeights(header);
  // The plain file is the best answer only when the client says so by name.
  const plain = /\bidentity\b/i.test(header) ? weight('identity') : 0;
  return COPIES.filter(({ encoding }) => weight(encoding) > 0 && weight(encoding) >= plain).sort(
    (a, b) => weight(b.encoding) - weight(a.encoding),
  );
}

/** Source maps are for debugging on the server ('hidden' in vite.config.ts) and never sent. */
export function isSourceMap(pathname: string): boolean {
  try {
    return /\.map(\.(br|gz))?$/i.test(decodeURIComponent(pathname));
  } catch {
    return false; // Not a valid address: express.static refuses it.
  }
}

/** Sends the compressed copy of a file, or goes on when there is none for this client. */
function compressedCopies(folder: string): RequestHandler {
  const senders = new Map(
    COPIES.map(({ encoding, extension }) => [
      encoding,
      express.static(folder, {
        ...OPTIONS,
        redirect: false,
        setHeaders: (res, file) => {
          res.type(path.extname(file.slice(0, -extension.length)));
          res.set('Content-Encoding', encoding);
        },
      }),
    ]),
  );
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (isSourceMap(req.path)) return res.status(404).end();
    res.vary('Accept-Encoding');
    // A part of a file is always a part of the plain file.
    if (req.headers.range) return next();

    const { url } = req;
    const [pathname, query] = url.split(/\?(.*)/s);
    const copies = copiesFor(String(req.headers['accept-encoding'] ?? ''));
    const sendNext = (err?: unknown) => {
      req.url = url;
      const copy = err ? undefined : copies.shift();
      if (!copy) return next(err);
      req.url = `${pathname}${copy.extension}${query === undefined ? '' : `?${query}`}`;
      senders.get(copy.encoding)!(req, res, sendNext);
    };
    sendNext();
  };
}

/**
 * Sends /assets, and compresses every other answer. `rootDir` is the folder of
 * the server bundle. In development it has no `public` folder, so each request
 * goes on to Vite.
 */
export function useAssets(app: Express, rootDir: string): void {
  const folder = path.resolve(rootDir, 'public', 'assets');
  app.use('/assets', compressedCopies(folder));
  // Before the compression: a file never costs that work for each request.
  app.use('/assets', express.static(folder, { ...OPTIONS, redirect: false }));
  // Gzip/deflate compression for all other answers.
  app.use(compression());
}
