import { EARLY_SUBMIT_SCRIPT } from '@shared/earlySubmit';
import type { PageMeta } from '@shared/pageMeta';
import { isSelfHosted } from '../selfHost/mode';
import { NO_INDEX } from '../selfHost/noIndex';
import { countsVisits, selfHostTag } from '../utils/ownAddress';
import { serializeState } from './serializeState';
import { NONCE_PLACEHOLDER } from './htmlCache';

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Counts the visits of genready.ai. A self-hosted copy and a development server send nothing to us.
 * "async", never "defer": a browser runs "defer" scripts and our module in order, so a statistics
 * server that does not answer would stop the app. The same tag is in client/index.html. The page views come from client/src/components/page-views.tsx. */
const ANALYTICS_TAG =
  '<script async src="https://analytics.hdrobots.com/script.js" data-website-id="0fa48154-1aac-40c4-857d-10adc2e7daaf" data-auto-track="false" data-exclude-search="true" data-exclude-hash="true"></script>';

export function buildDocument(opts: {
  appHtml: string;
  meta: PageMeta;
  dehydratedState: unknown;
  assetTags: string;
}): string {
  const { appHtml, meta, dehydratedState, assetTags } = opts;
  const jsonLd = (meta.jsonLd ?? [])
    .map((block) => `<script type="application/ld+json">${serializeState(block)}</script>`)
    .join('');
  const selfHosted = isSelfHosted();

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeAttr(meta.title)}</title>
    <meta name="description" content="${escapeAttr(meta.description)}">
    <meta name="robots" content="${escapeAttr(selfHosted ? NO_INDEX : meta.robots)}">
    <link rel="canonical" href="${escapeAttr(meta.canonical)}">
    <link rel="icon" type="image/png" href="/favicon.png">
    <meta property="og:type" content="${escapeAttr(meta.ogType)}">
    <meta property="og:site_name" content="GenReady">
    <meta property="og:title" content="${escapeAttr(meta.title)}">
    <meta property="og:description" content="${escapeAttr(meta.description)}">
    <meta property="og:url" content="${escapeAttr(meta.ogUrl)}">
    ${meta.ogImage ? `<meta property="og:image" content="${escapeAttr(meta.ogImage)}">` : ''}
    <meta name="twitter:card" content="${meta.ogImage ? 'summary_large_image' : 'summary'}">
    <meta name="twitter:title" content="${escapeAttr(meta.title)}">
    <meta name="twitter:description" content="${escapeAttr(meta.description)}">
    ${jsonLd}
    <script nonce="${NONCE_PLACEHOLDER}">${EARLY_SUBMIT_SCRIPT}</script>
    ${countsVisits() ? ANALYTICS_TAG : ''}
    ${selfHostTag()}${assetTags}
  </head>
  <body>
    <div id="root">${appHtml}</div>
    <script nonce="${NONCE_PLACEHOLDER}">window.__QUERY_STATE__ = ${serializeState(dehydratedState)}</script>
  </body>
</html>`;
}
