import { isTag, type AnyNode, type Element } from 'domhandler';

/** For each element looked up so far: does the nearest `vocab` above it name schema.org? */
const underSchemaVocab = new WeakMap<AnyNode, boolean>();

function isUnderSchemaVocab(element: Element): boolean {
  const path: AnyNode[] = [];
  let result = false;
  for (let node: AnyNode | null = element; node; node = node.parent) {
    const vocab = isTag(node) ? node.attribs.vocab : undefined;
    const known = vocab === undefined ? underSchemaVocab.get(node) : /schema\.org/i.test(vocab);
    path.push(node);
    if (known !== undefined) {
      result = known;
      break;
    }
  }
  for (const node of path) underSchemaVocab.set(node, result);
  return result;
}

/**
 * The schema.org type an RDFa `typeof` names, or null when it names another
 * vocabulary. MediaWiki marks up templates as typeof="mw:Transclusion", and
 * those were reported as schema types ("Found: Article, Transclusion, ...").
 * Accepted: schema:Type, a full schema.org URL, or a bare Type under a
 * schema.org `vocab`.
 */
export function schemaOrgTypeOf(element: Element, typeofAttr: string): string | null {
  for (const token of typeofAttr.trim().split(/\s+/)) {
    const url = token.match(/^https?:\/\/schema\.org\/([A-Za-z]+)$/);
    if (url) return url[1];
    const prefixed = token.match(/^schema:([A-Za-z]+)$/);
    if (prefixed) return prefixed[1];
    if (!token.includes(':') && /^[A-Z][A-Za-z]+$/.test(token) && isUnderSchemaVocab(element))
      return token;
  }
  return null;
}
