import { describe, it, expect } from 'vitest';
import { scanForC2pa } from '../services/c2paService';

// ── Fixture builders: real container structures, minimal payloads ──────────

function pngChunk(type: string, data: Buffer = Buffer.alloc(0)): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)]); // CRC not verified
}

function png(...chunks: Buffer[]): Uint8Array {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(Buffer.concat([sig, ...chunks, pngChunk('IEND')]));
}

function jpegSegment(marker: number, payload: Buffer): Buffer {
  const len = Buffer.alloc(2);
  len.writeUInt16BE(payload.length + 2);
  return Buffer.concat([Buffer.from([0xff, marker]), len, payload]);
}

function jpeg(...segments: Buffer[]): Uint8Array {
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0xff, 0xd8]), // SOI
      ...segments,
      Buffer.from([0xff, 0xda]), // SOS — entropy data follows, walk must stop
      Buffer.from('scan data with the literal text c2pa buried in it', 'ascii'),
    ]),
  );
}

function webpChunk(fourcc: string, data: Buffer = Buffer.alloc(0)): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(data.length);
  const padding = data.length % 2 === 1 ? Buffer.alloc(1) : Buffer.alloc(0);
  return Buffer.concat([Buffer.from(fourcc, 'ascii'), size, data, padding]);
}

function webp(...chunks: Buffer[]): Uint8Array {
  const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), ...chunks]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return new Uint8Array(Buffer.concat([Buffer.from('RIFF', 'ascii'), size, body]));
}

/** Spec-shaped JUMBF payload: 'JP' + box instance/seq, jumb > jumd > label. */
function jumbfPayload(label: string): Buffer {
  const jumd = Buffer.concat([
    Buffer.from('jumd', 'ascii'),
    Buffer.alloc(16), // content-type UUID
    Buffer.from([0x03]), // toggle: label present
    Buffer.from(`${label}\0`, 'ascii'),
  ]);
  return Buffer.concat([
    Buffer.from('JP', 'ascii'),
    Buffer.alloc(6), // box instance number + packet sequence
    Buffer.from('jumb', 'ascii'),
    jumd,
  ]);
}

// ── PNG ───────────────────────────────────────────────────────────────────

describe('scanForC2pa — PNG', () => {
  it('finds a manifest in the caBX chunk', () => {
    const bytes = png(
      pngChunk('IHDR', Buffer.alloc(13)),
      pngChunk('caBX', Buffer.from('jumbc2pa')),
    );
    const result = scanForC2pa(bytes);

    expect(result.container).toBe('png');
    expect(result.hasManifest).toBe(true);
    expect(result.evidence).toBe('PNG caBX chunk');
  });

  it('reports no manifest for a PNG without a caBX chunk', () => {
    const bytes = png(pngChunk('IHDR', Buffer.alloc(13)), pngChunk('IDAT', Buffer.alloc(32)));
    const result = scanForC2pa(bytes);

    expect(result.container).toBe('png');
    expect(result.hasManifest).toBe(false);
    expect(result.truncated).toBe(false);
  });
});

// ── JPEG ──────────────────────────────────────────────────────────────────

describe('scanForC2pa — JPEG', () => {
  it('finds a manifest in an APP11 JUMBF segment', () => {
    const bytes = jpeg(
      jpegSegment(0xe0, Buffer.from('JFIF\0')),
      jpegSegment(0xeb, jumbfPayload('c2pa')),
    );
    const result = scanForC2pa(bytes);

    expect(result.container).toBe('jpeg');
    expect(result.hasManifest).toBe(true);
    expect(result.evidence).toBe('JPEG APP11 JUMBF segment');
  });

  it('does not mistake the literal string c2pa in scan data for a manifest', () => {
    const bytes = jpeg(jpegSegment(0xe0, Buffer.from('JFIF\0')));
    const result = scanForC2pa(bytes);

    expect(result.container).toBe('jpeg');
    expect(result.hasManifest).toBe(false);
  });
});

// ── WebP ──────────────────────────────────────────────────────────────────

describe('scanForC2pa — WebP', () => {
  it('finds a manifest in the C2PA RIFF chunk', () => {
    const bytes = webp(webpChunk('VP8 ', Buffer.alloc(16)), webpChunk('C2PA', Buffer.from('x')));
    const result = scanForC2pa(bytes);

    expect(result.container).toBe('webp');
    expect(result.hasManifest).toBe(true);
    expect(result.evidence).toBe('WebP C2PA chunk');
  });
});

// ── SVG ───────────────────────────────────────────────────────────────────

describe('scanForC2pa — SVG', () => {
  it('finds a manifest in the c2pa XML namespace', () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><metadata><c2pa:manifest xmlns:c2pa="http://ns.adobe.com/c2pa/1.0/">x</c2pa:manifest></metadata></svg>',
      'utf8',
    );
    const result = scanForC2pa(new Uint8Array(svg));

    expect(result.container).toBe('svg');
    expect(result.hasManifest).toBe(true);
  });

  it('reports no manifest for an SVG that merely mentions c2pa in a title', () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><title>How c2pa works</title></svg>',
      'utf8',
    );
    const result = scanForC2pa(new Uint8Array(svg));

    expect(result.hasManifest).toBe(false);
  });
});

// ── Truncation honesty ────────────────────────────────────────────────────

describe('scanForC2pa — truncation', () => {
  it('marks the result truncated when the prefix ends mid-container', () => {
    const full = png(pngChunk('IHDR', Buffer.alloc(13)), pngChunk('IDAT', Buffer.alloc(4096)));
    const result = scanForC2pa(full.slice(0, 40));

    expect(result.hasManifest).toBe(false);
    expect(result.truncated).toBe(true);
  });

  it('reports an unrecognised container rather than guessing', () => {
    const result = scanForC2pa(new Uint8Array(Buffer.from('not an image at all', 'ascii')));

    expect(result.container).toBe('unknown');
    expect(result.hasManifest).toBe(false);
  });
});

describe('scanForC2pa — bounds beyond the declared container', () => {
  it('ignores a C2PA fourcc that sits past the RIFF-declared end of a WebP', () => {
    const valid = Buffer.from(webp(webpChunk('VP8 ', Buffer.alloc(8))));
    // Bytes appended after the container: not part of the image at all.
    const trailing = Buffer.concat([webpChunk('C2PA', Buffer.from('x'))]);
    const result = scanForC2pa(new Uint8Array(Buffer.concat([valid, trailing])));

    expect(result.container).toBe('webp');
    expect(result.hasManifest).toBe(false);
  });

  it('skips 0xFF fill bytes between JPEG marker segments', () => {
    const bytes = new Uint8Array(
      Buffer.concat([
        Buffer.from([0xff, 0xd8]),
        jpegSegment(0xe0, Buffer.from('JFIF\0')),
        Buffer.from([0xff, 0xff, 0xff]), // legal fill padding before the next marker
        jpegSegment(0xeb, jumbfPayload('c2pa')),
        Buffer.from([0xff, 0xda]),
      ]),
    );

    const result = scanForC2pa(bytes);

    expect(result.hasManifest).toBe(true);
    expect(result.evidence).toBe('JPEG APP11 JUMBF segment');
  });
});

describe('scanForC2pa — JUMBF label precision', () => {
  it('ignores a JUMBF box whose payload merely mentions c2pa in a text field', () => {
    // A non-C2PA JUMBF box (label 'xmp ') that happens to carry the word in
    // free text must not be read as a provenance manifest. A false positive on
    // a trust signal is worse than a missed one.
    const payload = Buffer.concat([
      jumbfPayload('xmp '),
      Buffer.from('<note>exported before c2pa was adopted</note>', 'ascii'),
    ]);
    const bytes = jpeg(jpegSegment(0xeb, payload));

    expect(scanForC2pa(bytes).hasManifest).toBe(false);
  });
});
