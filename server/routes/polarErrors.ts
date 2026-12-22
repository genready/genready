/** Reading the error that the Polar SDK throws. Pure helpers, no I/O. */

/** HTTP status of an SDK error, when it has one. */
export function polarStatus(err: unknown): number | undefined {
  const e = err as { statusCode?: unknown; status?: unknown } | null;
  const status = e?.statusCode ?? e?.status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * The reason Polar gave for a 4xx answer, with ids and tokens removed. null
 * when the error is not a 4xx or carries no readable reason.
 */
export function polarRefusalDetail(err: unknown): string | null {
  const status = polarStatus(err);
  if (status === undefined || status < 400 || status >= 500) return null;
  const e = err as { detail?: unknown; body?: unknown };
  let detail: unknown = e?.detail;
  if (detail === undefined && typeof e?.body === 'string') {
    try {
      detail = (JSON.parse(e.body) as { detail?: unknown }).detail;
    } catch {
      detail = undefined;
    }
  }
  if (Array.isArray(detail)) {
    detail = detail
      .map((d) =>
        typeof (d as { msg?: unknown })?.msg === 'string' ? (d as { msg: string }).msg : '',
      )
      .filter(Boolean)
      .join(' ');
  }
  const text =
    typeof detail === 'string'
      ? detail
          .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]')
          .replace(/\b(?:polar_[a-z]+_|sub_|prod_|cus_)[A-Za-z0-9_]+/g, '[id]')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 200)
      : '';
  return text || 'The request was not accepted.';
}
