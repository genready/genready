const MAX_LENGTH = 160;

/** The hash that the build puts into a file name. It changes with each release. */
const FILE_HASH = /-[\w-]{8}(?=\.(?:js|css)\b)/g;
const UUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi;
const TIMESTAMP = /\b\d{4}-\d\d-\d\dT[\d:.]+Z?/g;
const IP_ADDRESS = /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g;
/** Such as rep_a8Xk2Lq9. The codes of Node have capital letters: ERR_HTTP2_STREAM_ERROR. */
const PREFIXED_ID = /\b([a-z]{2,8}_)(?=[A-Za-z]*\d)[A-Za-z\d]{8,}\b/g;
const HEX_ID = /\b(?=[a-f]*\d)[\da-f]{12,}\b/gi;
const DURATION = /\b\d+(?:\.\d+)?\s?(?:ms|s|seconds?|minutes?)\b/g;
const POSITION = /\b(position|line|column) \d+/g;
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
    .replace(TIMESTAMP, ':time')
    .replace(IP_ADDRESS, ':ip')
    .replace(PREFIXED_ID, '$1:id')
    .replace(HEX_ID, ':id')
    .replace(DURATION, ':n')
    .replace(POSITION, '$1 :n')
    .replace(LONG_NUMBER, ':n');
  if (type.length <= MAX_LENGTH) return type;
  // The end of a long message can be the part that differs.
  return `${type.slice(0, MAX_LENGTH - 9)}#${shortHash(type)}`;
}
