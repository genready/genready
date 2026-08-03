import express, { type Express } from "express";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express) {
  const distPath = path.resolve(import.meta.dirname, "public");
  const prerenderPath = path.resolve(import.meta.dirname, "prerendered");

  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  // Build a Set of prerendered paths at startup (avoid fs.existsSync on every request)
  const prerenderIndex = new Set<string>();
  if (fs.existsSync(prerenderPath)) {
    (function scan(dir, prefix) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          scan(path.join(dir, entry.name), `${prefix}/${entry.name}`);
        } else if (entry.name.endsWith(".html")) {
          const route = `${prefix}/${entry.name.replace(/\.html$/, "")}`;
          prerenderIndex.add(route);
        }
      }
    })(prerenderPath, "");
    console.log(`[static] ${prerenderIndex.size} prerendered pages loaded`);
  } else {
    console.log(`[static] No prerendered pages found — serving SPA only`);
  }

  const spaFallback = path.resolve(distPath, "index.html");

  // Hashed assets (JS, CSS) — immutable, cache forever (filename changes on content change)
  app.use("/assets", express.static(path.join(distPath, "assets"), {
    maxAge: "1y",
    immutable: true,
    index: false,
  }));

  // Other static files (favicon, images) — cache for 1 hour, revalidate
  app.use(express.static(distPath, {
    maxAge: "1h",
    index: false,
  }));

  // Serve prerendered HTML when available, SPA shell otherwise
  app.use("*", (req, res) => {
    if (prerenderIndex.size > 0) {
      // Strip query string and hash, normalize trailing slash
      const rawPath = req.originalUrl.split("?")[0].split("#")[0];
      const cleanPath = (rawPath === "/" ? "/index" : rawPath).replace(/\/$/, "") || "/index";

      if (prerenderIndex.has(cleanPath)) {
        const prerenderFile = path.join(prerenderPath, cleanPath + ".html");
        // Prerendered HTML: cache briefly, allow CDN/proxy caching, revalidate
        res.set("Cache-Control", "public, max-age=300, s-maxage=600, stale-while-revalidate=86400");
        return res.sendFile(prerenderFile);
      }
    }

    // SPA fallback: no cache (dynamic routes need fresh auth state) and never
    // indexable - these are authenticated app routes or unknown paths.
    res.set("Cache-Control", "no-cache");
    res.set("X-Robots-Tag", "noindex, nofollow");
    res.sendFile(spaFallback);
  });
}
