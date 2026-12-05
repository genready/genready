/**
 * C2PA Service — provenance manifest detection.
 *
 * Walks image container structure to find an embedded C2PA (Content
 * Credentials) manifest. Structural walking rather than a byte search matters:
 * compressed pixel data routinely contains any four-byte sequence you care to
 * look for, so a naive scan for "c2pa" would fire on ordinary photographs.
 *
 * Detecting presence is the goal, not cryptographic validation. A manifest
 * says a C2PA-aware tool touched the file — Claude now signs the .png, .jpg
 * and .svg files it produces this way — and that is the signal worth surfacing.
 * Absence proves nothing: re-encoding, resizing and screenshotting all strip
 * manifests, and most of the web has never carried one.
 */

import { loadHtml } from '../utils/htmlDepth';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

export type C2paContainer = 'png' | 'jpeg' | 'webp' | 'svg' | 'unknown';

export interface C2paScanResult {
  container: C2paContainer;
  hasManifest: boolean;
  /** Where the manifest was found, for display. Null when none was found. */
  evidence: string | null;
  /** True when the bytes ran out before the container was fully walked. */
  truncated: boolean;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * JUMBF label for a C2PA manifest store, per ISO/IEC 19566-5 embedding.
 * Labels are null-terminated strings in the `jumd` description box, so the
 * terminator is what separates a real label from the word appearing in some
 * other box's free text. A false positive on a provenance signal is worse
 * than a miss, so we require it.
 */
const JUMBF_C2PA_LABEL = 'c2pa\0';

/** Markers that mean an SVG genuinely declares C2PA, not just mentions it. */
const SVG_MARKERS = [
  'xmlns:c2pa=',
  '<c2pa:manifest',
  'http://ns.adobe.com/c2pa/',
  'dcterms:provenance',
];

function detectContainer(buf: Buffer): C2paContainer {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg';
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }

  const head = buf.subarray(0, 1024).toString('utf8');
  if (head.includes('<svg') || head.trimStart().startsWith('<?xml')) return 'svg';

  return 'unknown';
}

/** PNG: length-prefixed chunk list. A C2PA manifest lives in a `caBX` chunk. */
function scanPng(buf: Buffer): Omit<C2paScanResult, 'container'> {
  let offset = PNG_SIGNATURE.length;

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');

    if (type === 'caBX') {
      return { hasManifest: true, evidence: 'PNG caBX chunk', truncated: false };
    }
    if (type === 'IEND') {
      return { hasManifest: false, evidence: null, truncated: false };
    }

    // 4 length + 4 type + data + 4 CRC
    offset += 12 + length;
  }

  return { hasManifest: false, evidence: null, truncated: true };
}

/**
 * JPEG: marker segments until the start of scan. C2PA rides in APP11 as a
 * JUMBF box, which is always ahead of SOS — so entropy-coded pixel data is
 * never searched, and a stray "c2pa" in the scan cannot register.
 */
function scanJpeg(buf: Buffer): Omit<C2paScanResult, 'container'> {
  let offset = 2; // past SOI

  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) return { hasManifest: false, evidence: null, truncated: true };

    // The spec allows any number of 0xFF fill bytes before a marker code.
    let markerAt = offset + 1;
    while (markerAt < buf.length && buf[markerAt] === 0xff) markerAt++;
    if (markerAt + 2 > buf.length) {
      return { hasManifest: false, evidence: null, truncated: true };
    }
    offset = markerAt - 1;

    const marker = buf[offset + 1];

    // SOS (start of scan) and EOI end the metadata region.
    if (marker === 0xda || marker === 0xd9) {
      return { hasManifest: false, evidence: null, truncated: false };
    }
    // Standalone markers carry no length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }

    const length = buf.readUInt16BE(offset + 2);
    const payloadStart = offset + 4;
    const payloadEnd = offset + 2 + length;
    if (payloadEnd > buf.length) {
      return { hasManifest: false, evidence: null, truncated: true };
    }

    // APP11 with a 'JP' identifier is a JUMBF box.
    if (marker === 0xeb) {
      const payload = buf.subarray(payloadStart, payloadEnd);
      if (
        payload.subarray(0, 2).toString('ascii') === 'JP' &&
        payload.includes(JUMBF_C2PA_LABEL, 0, 'ascii')
      ) {
        return { hasManifest: true, evidence: 'JPEG APP11 JUMBF segment', truncated: false };
      }
    }

    offset = payloadEnd;
  }

  return { hasManifest: false, evidence: null, truncated: true };
}

/** WebP: RIFF chunk list. A C2PA manifest lives in a `C2PA` chunk. */
function scanWebp(buf: Buffer): Omit<C2paScanResult, 'container'> {
  const declaredSize = buf.readUInt32LE(4);
  const truncated = declaredSize + 8 > buf.length;
  // Anything past the declared end is not part of the image; a `C2PA` fourcc
  // in appended bytes must not register as this file's manifest.
  const containerEnd = Math.min(buf.length, declaredSize + 8);
  let offset = 12; // past 'RIFF' + size + 'WEBP'

  while (offset + 8 <= containerEnd) {
    const fourcc = buf.subarray(offset, offset + 4).toString('ascii');
    const size = buf.readUInt32LE(offset + 4);

    if (fourcc === 'C2PA') {
      return { hasManifest: true, evidence: 'WebP C2PA chunk', truncated: false };
    }

    // Chunk payloads are padded to an even length.
    offset += 8 + size + (size % 2);
  }

  return { hasManifest: false, evidence: null, truncated };
}

/** SVG: a manifest is declared in XML, so a namespace check is enough. */
function scanSvg(buf: Buffer): Omit<C2paScanResult, 'container'> {
  const text = buf.toString('utf8');
  const marker = SVG_MARKERS.find((m) => text.includes(m));

  return marker
    ? { hasManifest: true, evidence: `SVG ${marker}`, truncated: false }
    : { hasManifest: false, evidence: null, truncated: false };
}

/**
 * Scan image bytes for an embedded C2PA manifest. Accepts a truncated prefix —
 * manifests sit near the head of every supported container — and reports
 * `truncated` so callers never read "no manifest" as proof of absence.
 */
export function scanForC2pa(bytes: Uint8Array): C2paScanResult {
  const buf = Buffer.from(bytes);
  const container = detectContainer(buf);

  switch (container) {
    case 'png':
      return { container, ...scanPng(buf) };
    case 'jpeg':
      return { container, ...scanJpeg(buf) };
    case 'webp':
      return { container, ...scanWebp(buf) };
    case 'svg':
      return { container, ...scanSvg(buf) };
    default:
      return { container, hasManifest: false, evidence: null, truncated: false };
  }
}

// ── Page-level analysis ─────────────────────────────────────────────────────

/** Containers that can carry an embedded manifest. Anything else is skipped. */
const SUPPORTED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg']);

/**
 * Manifests sit near the head of every supported container, so a prefix is
 * enough and we never pull a full-resolution image over the wire.
 */
const MAX_PREFIX_BYTES = 256 * 1024;
const DEFAULT_MAX_IMAGES = 5;
const FETCH_TIMEOUT_MS = 4000;

export interface C2paImageResult {
  url: string;
  status: 'manifest' | 'no_manifest' | 'error';
  evidence: string | null;
  truncated: boolean;
}

export interface PageC2paAnalysis {
  /** How many images we actually fetched and scanned. */
  checked: number;
  /**
   * Distinct images we chose not to fetch: an unsupported container, a data
   * URI, an extensionless CDN path, or anything past the cap. Reported so a
   * reader can tell "we did not look" from "we looked and found nothing" —
   * on a Cloudinary or imgix site that distinction is most of the answer.
   */
  skipped: number;
  withManifest: number;
  images: C2paImageResult[];
  verdict: 'none' | 'found';
}

export interface PageC2paOptions {
  maxImages?: number;
  fetchBytes?: (url: string) => Promise<Uint8Array | null>;
}

function hasSupportedExtension(url: string): boolean {
  try {
    const { pathname } = new URL(url);
    const dot = pathname.lastIndexOf('.');
    if (dot === -1) return false;
    return SUPPORTED_EXTENSIONS.has(pathname.slice(dot).toLowerCase());
  } catch {
    return false;
  }
}

interface ImageCandidates {
  /** Distinct fetchable URLs, document order, already trimmed to the cap. */
  urls: string[];
  /** Distinct images we are not going to look at. */
  skipped: number;
}

/** Collect distinct, absolute, manifest-capable image URLs in document order. */
function collectImageUrls(html: string, baseUrl: string, limit: number): ImageCandidates {
  const $ = loadHtml(html || '');
  const eligible: string[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  for (const el of $('img[src]').toArray()) {
    const src = ($(el).attr('src') || '').trim();
    if (!src) continue;

    // Inline images never carry a manifest and cost a fetch to discover.
    if (src.startsWith('data:')) {
      skipped++;
      continue;
    }

    let absolute: string;
    try {
      absolute = new URL(src, baseUrl).toString();
    } catch {
      skipped++;
      continue;
    }

    if (seen.has(absolute)) continue;
    seen.add(absolute);

    if (!hasSupportedExtension(absolute)) {
      skipped++;
      continue;
    }

    eligible.push(absolute);
  }

  return {
    urls: eligible.slice(0, limit),
    skipped: skipped + Math.max(0, eligible.length - limit),
  };
}

/**
 * Read at most `cap` bytes from a response body, then cancel the stream.
 *
 * Reading the whole body and slicing afterwards would be a memory hazard: a
 * server is free to ignore our Range header and answer a 40MB original, and
 * five of those in flight is a real spike on a single-process box. Capping as
 * we read means an oversized image costs us the cap, not the file.
 */
export async function readCappedBytes(
  body: ReadableStream<Uint8Array> | null,
  cap: number,
): Promise<Uint8Array> {
  if (!body) return new Uint8Array(0);

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < cap) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      chunks.push(value);
      total += value.length;
    }
  } finally {
    // Cancel rather than drain: we have what we need and the rest is waste.
    await reader.cancel().catch(() => {});
  }

  const out = new Uint8Array(Math.min(total, cap));
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= out.length) break;
    const slice = chunk.subarray(0, out.length - offset);
    out.set(slice, offset);
    offset += slice.length;
  }

  return out;
}

/** Range-limited fetch of an image prefix, reusing the SSRF-guarded fetcher. */
async function defaultFetchBytes(url: string): Promise<Uint8Array | null> {
  const response = await fetchWithTimeout(
    url,
    { headers: { Range: `bytes=0-${MAX_PREFIX_BYTES - 1}` } },
    FETCH_TIMEOUT_MS,
  );
  if (!response.ok) return null;

  return readCappedBytes(response.body, MAX_PREFIX_BYTES);
}

/**
 * Fetch a bounded sample of a page's images and report which carry a C2PA
 * manifest. Failures are recorded per image, never thrown: provenance is a
 * nice-to-have signal and must not be able to fail an analysis run.
 */
/** The result we report when a scan could not run at all. */
const EMPTY_ANALYSIS: PageC2paAnalysis = {
  checked: 0,
  skipped: 0,
  withManifest: 0,
  images: [],
  verdict: 'none',
};

/**
 * Start a scan without awaiting it, for callers that want the network round
 * trips to overlap other work.
 *
 * The returned promise never rejects. That matters more than it looks: the
 * caller holds it across a long stretch of unrelated work, so a rejection with
 * no handler attached yet would surface as an unhandled rejection rather than
 * as a failed image. Failure resolves to an empty result instead, and the
 * caller decides what to log.
 */
export function startPageC2paScan(
  html: string,
  baseUrl: string,
  options: PageC2paOptions = {},
): Promise<PageC2paAnalysis> {
  try {
    return analyzePageC2pa(html, baseUrl, options).catch(() => EMPTY_ANALYSIS);
  } catch {
    // analyzePageC2pa threw synchronously, before returning a promise.
    return Promise.resolve(EMPTY_ANALYSIS);
  }
}

export async function analyzePageC2pa(
  html: string,
  baseUrl: string,
  options: PageC2paOptions = {},
): Promise<PageC2paAnalysis> {
  const maxImages = options.maxImages ?? DEFAULT_MAX_IMAGES;
  const fetchBytes = options.fetchBytes ?? defaultFetchBytes;

  const { urls, skipped } = collectImageUrls(html, baseUrl, maxImages);
  // The async wrapper matters: a fetchBytes that throws synchronously would
  // otherwise escape allSettled and reject the whole scan instead of marking
  // one image failed.
  const settled = await Promise.allSettled(urls.map(async (url) => fetchBytes(url)));

  const images: C2paImageResult[] = settled.map((outcome, i) => {
    const url = urls[i];

    if (outcome.status === 'rejected' || outcome.value == null) {
      return { url, status: 'error', evidence: null, truncated: false };
    }

    const scan = scanForC2pa(outcome.value);
    return {
      url,
      status: scan.hasManifest ? 'manifest' : 'no_manifest',
      evidence: scan.evidence,
      truncated: scan.truncated,
    };
  });

  const withManifest = images.filter((img) => img.status === 'manifest').length;

  return {
    checked: images.length,
    skipped,
    withManifest,
    images,
    verdict: withManifest > 0 ? 'found' : 'none',
  };
}
