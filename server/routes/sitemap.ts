import { Router } from "express";
import { storage } from "../storage";

const BASE_URL = "https://genready.ai";

const sitemapRouter = Router();

sitemapRouter.get("/sitemap.xml", async (_req, res) => {
  try {
    // Fetch all published articles
    const blogArticles = await storage.getArticles({ category: "blog", status: "published", limit: 500, offset: 0 });
    const helpArticles = await storage.getArticles({ category: "help", status: "published", limit: 500, offset: 0 });

    const now = new Date().toISOString().split("T")[0];

    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${BASE_URL}</loc>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${BASE_URL}/blog</loc>
    <changefreq>daily</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${BASE_URL}/help</loc>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>${BASE_URL}/support</loc>
    <changefreq>monthly</changefreq>
    <priority>0.4</priority>
  </url>
  <url>
    <loc>${BASE_URL}/privacy</loc>
    <changefreq>yearly</changefreq>
    <priority>0.2</priority>
  </url>
  <url>
    <loc>${BASE_URL}/terms</loc>
    <changefreq>yearly</changefreq>
    <priority>0.2</priority>
  </url>`;

    for (const article of blogArticles.articles) {
      const lastmod = (article.updatedAt || article.publishedAt || article.createdAt).toString().split("T")[0];
      xml += `
  <url>
    <loc>${BASE_URL}/blog/${article.slug}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>`;
    }

    for (const article of helpArticles.articles) {
      const lastmod = (article.updatedAt || article.publishedAt || article.createdAt).toString().split("T")[0];
      xml += `
  <url>
    <loc>${BASE_URL}/help/${article.slug}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>`;
    }

    xml += "\n</urlset>";

    res.set("Content-Type", "application/xml");
    res.set("Cache-Control", "public, max-age=3600"); // cache 1h
    res.send(xml);
  } catch (error) {
    console.error("Error generating sitemap:", error);
    res.status(500).send("Error generating sitemap");
  }
});

sitemapRouter.get("/robots.txt", (_req, res) => {
  const robotsTxt = `User-agent: *
Allow: /

Sitemap: ${BASE_URL}/sitemap.xml
`;
  res.set("Content-Type", "text/plain");
  res.send(robotsTxt);
});

export default sitemapRouter;
