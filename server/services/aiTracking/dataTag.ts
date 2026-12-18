/**
 * Wraps JSON in a data tag for a model input. Every "<" is escaped, so no text
 * from a site, a page or a prompt can close the tag.
 */
export function dataTag(tag: string, value: unknown): string {
  const json = JSON.stringify(value);
  return `<${tag}>${json.replace(/</g, '\\u003c')}</${tag}>`;
}
