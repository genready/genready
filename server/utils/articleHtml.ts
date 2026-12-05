import DOMPurify from 'isomorphic-dompurify';

/**
 * Clean article HTML before it is stored (security audit run-1, defense in
 * depth). Article content is rendered with dangerouslySetInnerHTML and in SSR,
 * so script, event handlers, javascript: URLs, frames, forms and style blocks
 * are removed once, at write time. The allow-list is the set of tags and
 * attributes the 79 published articles used on 2026-11-13, plus close
 * relatives an editor can produce (h4-h6, figure, sup/sub, caption, span).
 */
const ARTICLE_TAGS = [
  'p',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'ins',
  'mark',
  'sup',
  'sub',
  'small',
  'code',
  'pre',
  'kbd',
  'blockquote',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'a',
  'img',
  'figure',
  'figcaption',
  'table',
  'caption',
  'colgroup',
  'col',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'div',
  'span',
];

const ARTICLE_ATTRS = [
  'href',
  'target',
  'rel',
  'title',
  'src',
  'alt',
  'width',
  'height',
  'loading',
  'class',
  'id',
  'style',
  'colspan',
  'rowspan',
  'scope',
  'start',
  'cite',
];

/**
 * DOMPurify keeps '<' and '>' in an attribute value and writes them back raw.
 * The article page and the help drawer cut the HTML with regexes, which then
 * read an '<h2>' inside alt="..." as a heading and the rest as live markup
 * (security audit run-3). No real alt, title, link or style needs them.
 */
const dropMarkupInAttribute = (_node: Element, data: { attrValue: string; keepAttr: boolean }) => {
  if (/[<>]/.test(data.attrValue)) data.keepAttr = false;
};

export function sanitizeArticleHtml(html: string): string {
  // The hook is on the shared DOMPurify instance: added and removed around
  // this synchronous call, so other callers never see it.
  DOMPurify.addHook('uponSanitizeAttribute', dropMarkupInAttribute);
  try {
    return DOMPurify.sanitize(html, {
      ALLOWED_TAGS: ARTICLE_TAGS,
      ALLOWED_ATTR: ARTICLE_ATTRS,
      ALLOW_DATA_ATTR: false,
    });
  } finally {
    DOMPurify.removeHook('uponSanitizeAttribute', dropMarkupInAttribute);
  }
}

/** Clean `content` when a write includes it; leave other fields unchanged. */
export function withSanitizedContent<T extends { content?: string | null }>(data: T): T {
  if (typeof data.content !== 'string') return data;
  return { ...data, content: sanitizeArticleHtml(data.content) };
}
