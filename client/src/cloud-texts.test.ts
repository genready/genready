import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

vi.stubEnv('SELF_HOSTED', '1');
import { isHiddenPage } from '@shared/selfHostPages';
import { withoutPlanSentences } from '@shared/planSentences';

/**
 * A self-hosted copy shows no upgrade text and no link to a page that it does
 * not have. This test reads the source: each such text or link must be inside
 * <CloudOnly>, inCloud() or ownText(), or be a link through cloudPage() or
 * <CloudPageLink>. The lists below hold the files that a self-hosted copy never shows, with the reason.
 */
const ROOT = path.resolve(import.meta.dirname);

const PAGES_OF_THE_CLOUD =
  /^(ee\/|components\/(pricing|billing|ai-bot-visits|home|public)\/|components\/(article-nav|blog-card|home-below-fold)\.tsx$|pages\/(ai-bot-visits|ai-visibility|article|blog-list|bot|for-agencies|help-list|how-the-score-works|js-rendering|pricing|privacy|refund|site-scans|support|terms|wordpress|profile\/(billing|branding))\.tsx$)/;

const NOT_FOR_SELFHOST = 'an answer that the plan of a self-hosted copy never gets';
const PLACEHOLDER = 'an example of an address, not a link';

/** The number of texts in the file, and why a self-hosted copy does not show them. */
const OTHER_FILES: Record<string, [number, string]> = {
  'App.tsx': [32, 'the routes: isHiddenPage() stands before all of them'],
  'components/ai-bots/ai-bots-section.tsx': [1, 'a key of the code'],
  'components/ai-bots/test-fixtures.ts': [1, PLACEHOLDER],
  'components/app-sidebar/sidebar-footer.tsx': [2, 'shown through <CloudPageLink>'],
  'components/docs-index.tsx': [6, 'shownLinks() takes these links out'],
  'components/docs-shell.tsx': [1, 'shownLinks() takes this link out'],
  'components/domain-pdf-download-dialog.tsx': [1, 'only for a site with a client'],
  'components/fix-files-section.tsx': [1, 'the link of a button inside <CloudOnly>'],
  'components/header.tsx': [3, 'isHiddenPage() takes the links out of the menu'],
  'components/js-visibility-gap.tsx': [2, 'used through cloudPage()'],
  'components/locked-section.tsx': [1, 'the link of a button inside <CloudOnly>'],
  'components/mcp-tool-reference.tsx': [8, 'a copy gets `copy`, or withoutPlanSentences()'],
  'components/page-type-curation-table.tsx': [1, PLACEHOLDER],
  'components/search-console/fix-impact-dialog.tsx': [1, NOT_FOR_SELFHOST],
  'components/search-console/test-utils.tsx': [1, 'only for tests'],
  'components/section-curation-table.tsx': [1, PLACEHOLDER],
  'components/self-host-footer.tsx': [1, 'shown through <CloudPageLink>'],
  'hooks/use-hidden-site-parts.ts': [1, 'a key of the code'],
  'hooks/use-pdf-download.ts': [4, NOT_FOR_SELFHOST],
  'hooks/use-scan-launcher.ts': [1, 'a key of the code'],
  'lib/add-domain-errors.ts': [5, NOT_FOR_SELFHOST],
  'lib/ai-bots.ts': [3, 'used through cloudPage() and in the upgrade card'],
  'lib/ai-visibility.ts': [
    4,
    'the upgrade card, a limit that a copy does not have, and a content plan',
  ],
  'lib/plan-texts.ts': [1, 'only the public pages and the plan cards of the cloud use it'],
  'lib/fix-checklist-lock.ts': [1, 'used in <LockedSection>'],
  'layouts/dashboard-layout.tsx': [
    6,
    'the routes: isHiddenPage() in App.tsx stands before them, and AppFooter() picks the other footer',
  ],
  'lib/app-nav.ts': [5, 'isHiddenPage() takes the links out of the menu'],
  'lib/app-paths.ts': [2, 'a list of addresses, not links'],
  'lib/pricing-links.ts': [1, 'used in <LockedSection> and on the pricing page'],
  'lib/public-nav.ts': [
    17,
    'shownLinks() and docsLink() take the links out for a copy, and Footer() picks the other footer',
  ],
  'lib/scan-error.ts': [1, 'a key of the code'],
  'lib/schedule-errors.ts': [4, NOT_FOR_SELFHOST],
  'lib/search-console.ts': [1, 'used through cloudPage()'],
  'lib/section-curation-utils.ts': [4, 'selfHost() picks the other text'],
  'lib/site-run-errors.ts': [2, NOT_FOR_SELFHOST],
  'pages/admin.tsx': [4, 'the switch inside <CloudOnly>, and the key of a tab'],
  'pages/home.tsx': [1, 'the homepage of the cloud'],
  'pages/mcp-docs.tsx': [1, 'an example of a report'],
  'pages/domains.tsx': [1, 'only for a site with a client'],
  'pages/profile.tsx': [3, 'after a payment, and routes behind isHiddenPage() in App.tsx'],
};

const UPGRADE_TEXT =
  /\bupgrad(e|ing)\b|paid plan|\bfree (account|plan|trial)\b|(pro|agency) plan|see (the )?plans|sign up (to|for)|\/pricing\b|\byour plan\b|\bcredits?\b|CREDITS_|@genready\.ai/i;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const tagOf = (node: ts.Node): string | null =>
  ts.isJsxElement(node) ? node.openingElement.tagName.getText() : null;

function insideCloudOnly(node: ts.Node): boolean {
  for (let at: ts.Node | undefined = node; at; at = at.parent) {
    if (tagOf(at) === 'CloudOnly') return true;
  }
  return false;
}

/** The text of a literal, or null. `/help/${slug}` becomes "/help/x". */
function textOf(node: ts.Node): string | null {
  if (ts.isJsxText(node) || ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((span) => `x${span.literal.text}`).join('');
  }
  return null;
}

/** A test id, an import or a type is not a text that somebody reads. */
function isCodeName(node: ts.Node): boolean {
  const { parent } = node;
  return (
    ts.isImportDeclaration(parent) ||
    ts.isLiteralTypeNode(parent) ||
    (ts.isJsxAttribute(parent) && parent.name.getText() === 'data-testid')
  );
}

/** The part of ownText() and inCloud() that a self-hosted copy does not show. */
function isCloudArgument(node: ts.Node): boolean {
  for (let at = node; at.parent; at = at.parent) {
    const { parent } = at;
    if (!ts.isCallExpression(parent)) continue;
    const name = parent.expression.getText();
    if (name === 'inCloud' || (name === 'ownText' && parent.arguments[0] === at)) return true;
  }
  return false;
}

/** The text as a self-hosted copy shows it. */
function shownText(node: ts.Node, text: string): string {
  const { parent } = node;
  const cut = ts.isCallExpression(parent) && parent.expression.getText() === 'withoutPlanSentences';
  return cut ? withoutPlanSentences(text) : text;
}

/** The link goes through a helper that sends it to genready.ai. */
function isCloudLink(node: ts.Node): boolean {
  const { parent } = node;
  if (ts.isCallExpression(parent)) return parent.expression.getText() === 'cloudPage';
  return (
    ts.isJsxAttribute(parent) && parent.parent.parent.getChildAt(1).getText() === 'CloudPageLink'
  );
}

function cloudTexts(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const own = textOf(node);
    if (own !== null) {
      const text = shownText(node, own);
      const bad = UPGRADE_TEXT.test(text) || (/^\/[\w/-]+(#.*)?$/.test(text) && isHiddenPage(text));
      if (
        bad &&
        !isCodeName(node) &&
        !isCloudLink(node) &&
        !isCloudArgument(node) &&
        !insideCloudOnly(node)
      ) {
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        found.push(`${line}: ${text.trim().replace(/\s+/g, ' ').slice(0, 90)}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const found = new Map(
  sourceFiles(ROOT)
    .map((file) => [path.relative(ROOT, file), cloudTexts(file)] as const)
    .filter(([name, texts]) => texts.length > 0 && !PAGES_OF_THE_CLOUD.test(name)),
);

describe('texts that only the cloud shows', () => {
  it('are inside <CloudOnly>, or the file is on the list with a reason', () => {
    const open = [...found].filter(([name, texts]) => OTHER_FILES[name]?.[0] !== texts.length);
    expect(
      open.map(([name, texts]) => `${name} (${texts.length})\n  ${texts.join('\n  ')}`).join('\n'),
      'A self-hosted copy would show these texts. Wrap each new one in <CloudOnly>, give the copy its own text with ownText(), or change the count in OTHER_FILES with a reason',
    ).toBe('');
  });

  it('has no file on the list that needs no reason any more', () => {
    expect(Object.keys(OTHER_FILES).filter((name) => !found.has(name))).toEqual([]);
  });
});
