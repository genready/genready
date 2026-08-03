/**
 * JSON for embedding in an inline <script>. Escapes the characters that let
 * scraped page content break out of the script element or out of a JS string
 * literal. `<` covers `</script>`; U+2028 and U+2029 are literal line
 * terminators in JS source but legal inside JSON strings.
 */
export function serializeState(state: unknown): string {
  return JSON.stringify(state)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(new RegExp('\u2028', 'g'), '\\u2028')
    .replace(new RegExp('\u2029', 'g'), '\\u2029');
}
