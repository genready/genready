// The `punycode` package ships no types for its ESM subpath (only its CJS
// main entry, which `@types/punycode` covers). The subpath import is
// deliberate - see url-display.ts - so this declares just what we use.
declare module 'punycode/punycode.es6.js' {
  export function toUnicode(domain: string): string;
  export function toASCII(domain: string): string;
}
