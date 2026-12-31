const MAX_LENGTH = 160;

/** The hash that the build puts into a file name. It changes with each release. */
const FILE_HASH = /-[\w-]{8}(?=\.(?:js|css)\b)/g;
const UUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi;
const LONG_NUMBER = /\d{4,}/g;

/** 32 bits of FNV-1a. It only tells two long texts apart. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * The type of an error: the same for two releases, two reports and two
 * durations. `place` is a route, never an address with a value in it.
 */
export function errorFingerprint(kind: string, place: string, message: string): string {
  const type = `${kind}|${place}|${message}`
    .replace(UUID, ':id')
    .replace(FILE_HASH, '')
    .replace(LONG_NUMBER, ':n');
  if (type.length <= MAX_LENGTH) return type;
  // The end of a long message can be the part that differs.
  return `${type.slice(0, MAX_LENGTH - 9)}#${shortHash(type)}`;
}
