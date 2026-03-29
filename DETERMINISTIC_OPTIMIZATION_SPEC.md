# Deterministic Content Optimization — Full Implementation Spec

## Overview

Improve entity detection accuracy, add richer per-sentence suggestions, generate a page-level summary, and build a deterministic optimization prompt — all without AI calls. Everything runs during the existing analysis or is computed client-side.

## Implementation Order

```
Phase 1: Entity detection fixes in densityService.ts (1A → 1B → 1C → 1D → 1E)
Phase 2: Richer per-sentence suggestions in densityService.ts
Phase 3: Page summary + optimization prompt builder (new service)
Phase 4: Frontend entity display improvements
Phase 5: Frontend summary card + prompt component
```

---

## Phase 1: Entity Detection Fixes

All changes in `server/services/densityService.ts`. Apply to BOTH the page-level entity extraction (lines ~130-165) AND the sentence-level extraction (lines ~380-400).

### 1A — Expand GENERIC_NOUNS set

Add these words to the existing GENERIC_NOUNS set:

```
solution, solutions, platform, platforms, tool, tools, service, services,
product, products, team, teams, company, companies, business, businesses,
customer, customers, client, clients, market, markets, industry, industries,
technology, technologies, system, systems, software, application, applications,
data, experience, experiences, value, growth, performance, quality, success,
strategy, strategies, brand, brands, enterprise, enterprises, organization,
organizations, world, future, goal, goals, challenge, challenges,
opportunity, opportunities, insight, insights, innovation, innovations,
resource, resources, network, networks, score, scores, request, requests,
response, responses, second, seconds, minute, minutes, hour, hours,
ability, abilities, benefit, benefits, advantage, advantages, way, ways,
power, factor, factors, aspect, aspects, element, elements, practice, practices,
framework, frameworks, model, models, standard, standards, principle, principles,
concept, concepts, function, functions, role, roles, task, tasks, project, projects,
effort, efforts, measure, measures, action, actions, decision, decisions
```

**Important:** These only filter SINGLE-WORD nouns. Multi-word chunks with a capitalized proper noun are kept (the existing logic handles this).

### 1B — Strip leading determiners from noun chunks

Add a DETERMINERS set and strip them before checking against GENERIC_NOUNS:

```ts
const DETERMINERS = new Set([
  'the', 'a', 'an', 'our', 'your', 'their', 'my', 'his', 'her', 'its',
  'this', 'that', 'these', 'those', 'some', 'any', 'every', 'each',
]);
```

In BOTH the page-level and sentence-level noun filtering functions, before checking GENERIC_NOUNS for multi-word chunks, strip the leading determiner:

```ts
// Current logic checks words.length === 1 for GENERIC_NOUNS
// For multi-word chunks, strip leading determiner before checking
const wordsToCheck = words.length > 1 && DETERMINERS.has(words[0]) ? words.slice(1) : words;
// If after stripping it becomes single-word, check against GENERIC_NOUNS
if (wordsToCheck.length === 1 && GENERIC_NOUNS.has(wordsToCheck[0].replace(/[.,!?;:'"]+$/, ''))) {
  // Only filter if NO capitalized proper noun in the original
  const hasProperNoun = noun.split(/\s+/).some(w => /^[A-Z]/.test(w) && !DETERMINERS.has(w.toLowerCase()));
  if (!hasProperNoun) return false;
}
```

This makes "The product" → "product" → filtered. But "The Gartner Report" → still kept.

### 1C — Strip trailing punctuation from entities

Add a cleanup function and apply it to ALL entityItems.add() calls (both page-level and sentence-level):

```ts
const cleanEntity = (s: string) => s.replace(/[.,!?;:'"()]+$/, '').replace(/^['"(]+/, '').trim();
```

Use it:
```ts
entityItems.add(cleanEntity(n.toLowerCase().trim()));
// instead of
entityItems.add(n.toLowerCase().trim());
```

Apply this in the page-level entity set AND the sentence-level entityItems set.

### 1D — Add regex-based entity detection at sentence level

After the existing sentence-level entityItems population (after the sentNumbers loop), add:

```ts
// Percentages (not already caught by .numbers())
const sentPercentages = sent.match(/\d+(\.\d+)?%/g) || [];
for (const p of sentPercentages) entityItems.add(cleanEntity(p));

// Currency values
const sentCurrencies = sent.match(/[$€£¥]\d[\d,.]+|\d[\d,.]+\s*(USD|EUR|GBP|dollars|euros)/gi) || [];
for (const c of sentCurrencies) entityItems.add(cleanEntity(c.toLowerCase()));

// Date expressions
const sentDateExprs = sent.match(/\b(?:Q[1-4]\s+\d{4})\b|(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4})\b|\b(?:in|since|by|before|after|until)\s+\d{4}\b/gi) || [];
for (const d of sentDateExprs) entityItems.add(cleanEntity(d.toLowerCase()));

// Proper nouns mid-sentence (consecutive capitalized words, not at sentence start)
// Use a lookbehind for whitespace to skip the first word
const properNounMatches = sent.match(/(?<=\s)[A-Z][a-zA-Z]*(?:\s+[A-Z][a-zA-Z]*)*/g) || [];
for (const pn of properNounMatches) {
  const pnLower = pn.toLowerCase().trim();
  // Skip if it's just a single generic noun or a determiner
  const pnWords = pnLower.split(/\s+/);
  if (pnWords.length === 1 && (GENERIC_NOUNS.has(pnLower) || DETERMINERS.has(pnLower) || PRONOUNS.has(pnLower))) continue;
  entityItems.add(cleanEntity(pnLower));
}
```

Note: some of these (percentages, currencies) may overlap with what .numbers() already catches. The Set deduplicates them, so overlapping is fine.

### 1E — Categorize entities by type

Add a new field `entityBreakdown` to the sentence data structure. Keep the existing `entities: string[]` for backward compatibility.

```ts
interface EntityBreakdown {
  names: string[];    // proper nouns, brand names, people, organizations
  stats: string[];    // percentages, currencies, metrics with units
  numbers: string[];  // plain numbers
  terms: string[];    // domain-specific nouns that passed filters
}
```

Build it during entity collection by tracking which source each entity came from:

```ts
const entityCategories = {
  names: new Set<string>(),
  stats: new Set<string>(),
  numbers: new Set<string>(),
  terms: new Set<string>(),
};

// When adding from filteredSentNouns → terms (unless it's a proper noun → names)
// When adding from sentTopics → names
// When adding from sentNumbers → check if it has % or $ → stats, else → numbers
// When adding from sentPercentages → stats
// When adding from sentCurrencies → stats
// When adding from sentDateExprs → stats (dates are statistical context)
// When adding from properNounMatches → names
```

Add to sentenceData:
```ts
sentenceData.push({
  text: sent,
  density: ...,
  class: cls,
  entities: entityList,           // keep as-is
  entityBreakdown: {              // NEW
    names: Array.from(entityCategories.names),
    stats: Array.from(entityCategories.stats),
    numbers: Array.from(entityCategories.numbers),
    terms: Array.from(entityCategories.terms),
  },
  fillerWords: sentFillers,
  suggestion,
  claimScore,
});
```

Update the `SentenceDensityItem` type in content-view-tabs.tsx to include the optional `entityBreakdown`.

---

## Phase 2: Richer Per-Sentence Suggestions

Replace the current suggestion logic (lines ~470-491 in densityService.ts) with a priority-ordered rule engine. First matching rule wins — only one suggestion per sentence.

### Context object for rules

Before running rules, build a context object from existing data:

```ts
const ctx = {
  text: sent,
  class: cls,
  entities: entityList,
  entityBreakdown: entityCategories,
  fillerWords: sentFillers,
  claimScore,
  wordCount,
  isQuestion,
  isImperative,
  hasHedging: RE_HEDGING.test(sent),
  hasAttribution: RE_ATTRIBUTION.test(sent),
  hasQuantifier: RE_QUANTIFIER.test(sent),
  hasCausation: RE_CAUSATION.test(sent),
  hasDefinition: RE_DEFINITION.test(sent),
  pronounRatio: sentWords.filter(w => PRONOUNS.has(w.toLowerCase().replace(/[.,!?;:]/g, ''))).length / wordCount,
  density,
};
```

### Rules (in priority order)

```ts
function generateSuggestion(ctx): string | undefined {
  // 1. Questions
  if (ctx.isQuestion) return 'Convert to a direct statement with the answer';

  // 2. CTA/imperative
  if (ctx.isImperative) return 'CTAs are not cited — pair with an informational sentence';

  // 3. Low class: no entities + heavy filler
  if (ctx.class === 'low' && ctx.entities.length === 0 && ctx.fillerWords.length >= 2)
    return `Remove "${ctx.fillerWords[0]}" and "${ctx.fillerWords[1]}" — nothing specific to cite`;

  // 4. Low class: no entities + no filler
  if (ctx.class === 'low' && ctx.entities.length === 0 && ctx.fillerWords.length === 0)
    return 'Add a specific name, number, or data point';

  // 5. Hedging + has entities
  if (ctx.hasHedging && ctx.entities.length > 0) {
    const hedge = sent.match(/\b(might|could|possibly|perhaps|maybe|seemingly|arguably|probably|likely|unlikely|roughly|approximately|generally|typically)\b/i);
    return `Remove hedging ("${hedge?.[0] || 'hedge'}") — state the claim directly`;
  }

  // 6. Hedging + no entities
  if (ctx.hasHedging && ctx.entities.length === 0) {
    const hedge = sent.match(/\b(might|could|possibly|perhaps|maybe|seemingly|arguably|probably|likely|unlikely)\b/i);
    return `Too vague — remove "${hedge?.[0] || 'hedge'}" and add a concrete fact`;
  }

  // 7. Pronoun-heavy
  if (ctx.pronounRatio > 0.3 && ctx.class !== 'high')
    return 'Replace pronouns with specific names or references';

  // 8. Over-length sentence
  if (ctx.wordCount > 40 && ctx.class !== 'high')
    return 'Split into two shorter sentences — each becomes independently citable';

  // 9. Has entities but heavy filler
  if (ctx.fillerWords.length >= 2 && ctx.entities.length > 0)
    return `Good details buried in filler — remove "${ctx.fillerWords[0]}", "${ctx.fillerWords[1]}"`;

  // 10. Single filler + entities
  if (ctx.fillerWords.length === 1 && ctx.entities.length > 0 && ctx.class !== 'high')
    return `Remove "${ctx.fillerWords[0]}" for a cleaner sentence`;

  // 11. Has names but no stats/numbers
  if (ctx.entityBreakdown.names.size > 0 && ctx.entityBreakdown.stats.size === 0 && ctx.entityBreakdown.numbers.size === 0 && ctx.class !== 'high')
    return 'Add a number or statistic to strengthen this';

  // 12. Has attribution but no quantifier
  if (ctx.hasAttribution && !ctx.hasQuantifier && ctx.class !== 'high')
    return 'Good source reference — add the specific data point';

  // 13. Medium class + density close to threshold
  if (ctx.class === 'medium' && ctx.density >= 0.20)
    return 'Almost "likely cited" — one more specific detail pushes it over';

  // 14. Has quantifier but no attribution (medium/low only)
  if (ctx.hasQuantifier && !ctx.hasAttribution && ctx.class !== 'high')
    return 'Strong data — add the source for credibility';

  // 15. Low claimScore + definitional
  if (ctx.hasDefinition && ctx.claimScore < 0.4)
    return 'Good structure — make the definition more specific';

  // 16. Medium class catch-all
  if (ctx.class === 'medium' && ctx.entities.length === 0)
    return 'Add specifics — names, numbers, or concrete outcomes';

  // 17. High class with stray filler (polish suggestion)
  if (ctx.class === 'high' && ctx.fillerWords.length > 0)
    return `Strong sentence — removing "${ctx.fillerWords[0]}" makes it tighter`;

  // 18. High class, no issues → no suggestion
  return undefined;
}
```

**Important:** Use `entityBreakdown` as Sets during computation (as in Phase 1E), then convert to arrays for storage. In the rules, check `.size` on the Sets.

---

## Phase 3: Backend — Page Summary + Optimization Prompt

### 3A — New service: `server/services/contentInsightsService.ts`

This service generates deterministic insights from existing report data. No AI calls.

#### Function: `generatePageSummary`

```ts
export interface IssueSummary {
  type: string;
  count: number;
  description: string;
  impact: 'high' | 'medium' | 'low';
}

export interface PageSummary {
  verdict: string;
  topIssues: IssueSummary[];
  quickWins: string[];
  pageTypeNote: string;
  stats: {
    totalSentences: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    topFillerWords: string[];
    avgClaimScore: number;
    sentencesWithNoEntities: number;
    sentencesWithHedging: number;
    sentencesOverLength: number;
  };
}

export function generatePageSummary(
  sentenceDensity: any,       // from deterministicData.density_signals.sentenceDensity
  pageType: string,
  claimDensity: any           // from deterministicData.density_signals.claimDensity
): PageSummary
```

**Verdict templates** — pick based on highPct ranges:

```ts
const pageTypeLabel = PAGE_TYPE_LABELS[pageType] || 'page';  // "homepage", "article", "product page", etc.

if (highPct >= 60) {
  // Good
  verdict = `Your ${pageTypeLabel} is well-structured for AI citation. ${highPct}% of sentences contain enough specific detail to be cited directly. Focus on the ${lowPct}% that AI engines will skip${topIssuePhrase}.`;
} else if (highPct >= 30) {
  // Mixed
  verdict = `Your ${pageTypeLabel} has a solid base — ${highPct}% of sentences are citable. The bigger opportunity is the ${mediumPct}% in the grey zone: close to citable but missing specifics. ${topQuickWinPhrase}`;
} else {
  // Needs work
  verdict = `Only ${highPct}% of your ${pageTypeLabel}'s content has enough detail for AI citation. ${topIssuePhrase}. Start with the quick wins below — small changes that affect the most sentences.`;
}
```

**Issue aggregation** — count patterns across all sentences:

```ts
const RE_HEDGING = /\b(might|could|possibly|perhaps|maybe|seemingly|arguably|probably|likely|unlikely|roughly|approximately|generally|typically)\b/i;

// Count issue types
let noEntityCount = 0, hedgingCount = 0, fillerHeavyCount = 0;
let pronounHeavyCount = 0, overLengthCount = 0, questionCount = 0, ctaCount = 0;
const fillerWordCounts: Record<string, number> = {};

for (const sent of sentences) {
  if ((sent.entities?.length ?? 0) === 0) noEntityCount++;
  if (RE_HEDGING.test(sent.text)) hedgingCount++;
  if ((sent.fillerWords?.length ?? 0) >= 2) fillerHeavyCount++;
  // ... etc
  // Track filler word frequencies
  for (const fw of (sent.fillerWords || [])) {
    fillerWordCounts[fw] = (fillerWordCounts[fw] || 0) + 1;
  }
}
```

Build IssueSummary array from these counts, sorted by count descending. Top filler words = sort fillerWordCounts by value, take top 5.

**Page type notes** — static lookup:

```ts
const PAGE_TYPE_NOTES: Record<string, string> = {
  'HomePage': 'AI engines cite homepages for company descriptions and value propositions. A clear "what we do" in the first 2-3 sentences matters most.',
  'LandingPage': 'Landing pages are rarely cited in full — AI engines extract the core value proposition and key differentiators. Lead with facts, not marketing.',
  'Article': 'Articles are heavily cited for definitions, explanations, and statistics. Each paragraph should stand alone as a potential citation.',
  'BlogPosting': 'Blog posts get cited when they contain original data, clear explanations, or expert analysis. Opinion without evidence is skipped.',
  'NewsArticle': 'News articles are cited for facts, quotes, and timeline details. Lead every paragraph with the key fact.',
  'Product': 'Product pages get cited for feature descriptions, specifications, pricing, and comparisons. Concrete outcomes beat marketing language.',
  'SoftwareApplication': 'Software pages get cited for what the tool does, technical specs, pricing, and integration details. Be specific about capabilities.',
  'WebApplication': 'Web app pages get cited for functionality descriptions, use cases, and technical details. Answer "what does it do?" concretely.',
  'FAQPage': 'FAQ pages map directly to AI Q&A. Each answer should start with a direct response — AI engines pull the first sentence.',
  'Service': 'Service pages get cited for deliverables, pricing, and qualifications. "We help you succeed" gets ignored; "We deliver X in Y weeks" gets cited.',
  'LocalBusiness': 'Local business pages get cited for location, hours, services offered, and pricing. Specificity about your service area matters.',
  'AboutPage': 'About pages get cited for entity facts — founding date, team size, location, credentials. Factual density beats narrative storytelling.',
  'ProfilePage': 'Profile pages get cited for credentials, achievements, and factual biographical details. Concrete accomplishments over self-description.',
  'Organization': 'Organization pages get cited for what the org does, its size, location, and key achievements. Make the entity clearly describable.',
  'Person': 'Person pages get cited for credentials, roles, achievements, and affiliations. Specific facts over narrative.',
  'HowTo': 'How-to pages are cited step-by-step. Each step should start with an action verb and include specifics — tool names, quantities, time estimates.',
  'Course': 'Course pages get cited for curriculum content, prerequisites, outcomes, and instructor credentials. Be specific about what students learn.',
  'Review': 'Review pages get cited for verdicts, ratings, specific pros/cons, and comparisons. Evidence-backed claims get cited; vague opinions do not.',
  'CategoryPage': 'Category pages have limited citable content. Focus optimization on the category description paragraph if one exists.',
  'CollectionPage': 'Collection pages are rarely cited directly. If there is descriptive text, make it factual and specific.',
  'ContactPage': 'Contact pages are cited for addresses, phone numbers, hours, and service areas. Ensure all contact details are in plain text.',
  'Unknown': 'Focus on general citability: specific facts, named entities, data points, and clear structure.',
};

const PAGE_TYPE_LABELS: Record<string, string> = {
  'HomePage': 'homepage',
  'LandingPage': 'landing page',
  'Article': 'article',
  'BlogPosting': 'blog post',
  'NewsArticle': 'news article',
  'Product': 'product page',
  'SoftwareApplication': 'software page',
  'WebApplication': 'web app page',
  'FAQPage': 'FAQ page',
  'Service': 'service page',
  'LocalBusiness': 'business page',
  'AboutPage': 'about page',
  'HowTo': 'how-to guide',
  'Course': 'course page',
  'Review': 'review',
  'CategoryPage': 'category page',
  'CollectionPage': 'collection page',
  'ContactPage': 'contact page',
  'Unknown': 'page',
  // Add others as needed, default to 'page'
};
```

**Quick wins** — pick based on highest count × ease:

```ts
const quickWinCandidates = [
  { condition: fillerHeavyCount >= 3, ease: 3, text: `Remove filler words from ${fillerHeavyCount} sentences — the most common are "${topFillers.slice(0,3).join('", "')}"` },
  { condition: noEntityCount >= 5, ease: 2, text: `Add specific names, numbers, or facts to ${noEntityCount} sentences that currently have none` },
  { condition: overLengthCount >= 3, ease: 3, text: `Split ${overLengthCount} long sentences (40+ words) into shorter, independently citable ones` },
  { condition: hedgingCount >= 3, ease: 3, text: `Remove hedging language from ${hedgingCount} sentences — replace "might", "could", "perhaps" with direct statements` },
  { condition: pronounHeavyCount >= 3, ease: 2, text: `Replace pronouns with specific names in ${pronounHeavyCount} sentences` },
  { condition: questionCount >= 2, ease: 2, text: `Convert ${questionCount} questions into direct statements with answers` },
];

// Sort by count × ease, take top 3
const quickWins = quickWinCandidates
  .filter(q => q.condition)
  .sort((a, b) => /* by relevance */)
  .slice(0, 3)
  .map(q => q.text);
```

#### Function: `buildOptimizationPrompt`

```ts
export function buildOptimizationPrompt(
  content: string,              // readabilityMarkdown
  sentences: SentenceData[],    // sentenceDensity.sentences
  pageType: string,
  stats: { highPct: number; mediumPct: number; lowPct: number },
  issues: IssueSummary[]
): string
```

Returns a complete prompt string built from templates. No AI call.

**Template structure:**

```
CONTEXT:
You are rewriting a ${pageTypeLabel} to improve its visibility in AI-generated
search answers (ChatGPT, Perplexity, Gemini, Google AI Overviews). The goal is
to make each sentence specific and structured enough to be cited as a source.

Currently ${highPct}% of sentences are well-structured for citation, ${mediumPct}%
are close but need improvement, and ${lowPct}% will likely be ignored.

KEY ISSUES FOUND:
${issues.map(i => `- ${i.count} sentences: ${i.description}`).join('\n')}

REWRITE RULES:
1. Lead with direct answers and key points first in each paragraph.
2. Replace vague claims with specific, verifiable statements. Where exact data
   is not available, insert [ADD SPECIFIC DATA HERE] as a placeholder.
3. Convert promotional language to informational language.
   Example: "Best-in-class solution" → "Handles [X] requests per second,
   compared to an industry average of [Y]."
4. Structure each paragraph so it can stand alone as a citation.
5. Preserve all existing facts, statistics, and technical details exactly.
6. Do not invent data, statistics, or claims. Only restructure and clarify.
7. Maintain the original tone and brand voice.
8. Keep approximately the same overall length.

${PAGE_TYPE_RULES[pageType]}

OUTPUT FORMAT:
Return the full rewritten text. Where you made significant changes, add a brief
inline comment explaining the change: <!-- CHANGED: reason -->

ANNOTATED PAGE CONTENT:
Below is the page content with annotations on sentences that need improvement.
Focus your rewrite on annotated sentences. Sentences marked [OK] can be kept
as-is or lightly polished.

${annotatedContent}
```

**Annotated content generation:**

```ts
function annotateContent(content: string, sentences: SentenceData[]): string {
  let annotated = content;
  // For each sentence, find it in the content and add annotation
  // Only annotate medium and low sentences
  for (const sent of sentences) {
    if (sent.class === 'high') {
      // [OK] or [OK - has names, stats]
      annotated = annotated.replace(sent.text, `${sent.text} [OK]`);
    } else if (sent.class === 'medium') {
      const annotation = sent.suggestion || 'Add more specifics';
      annotated = annotated.replace(sent.text, `${sent.text} [IMPROVE: ${annotation}]`);
    } else {
      const annotation = sent.suggestion || 'Needs specific facts';
      annotated = annotated.replace(sent.text, `${sent.text} [WEAK: ${annotation}]`);
    }
  }
  return annotated;
}
```

**Page-type-specific rules** — static lookup:

```ts
const PAGE_TYPE_RULES: Record<string, string> = {
  'HomePage': `PAGE-TYPE RULES (Homepage):
- Ensure the first 2-3 sentences clearly state what the company/product does.
- Convert promotional superlatives to verifiable claims.
- Include at least one concrete proof point (customer count, years in operation, key metric).`,

  'Article': `PAGE-TYPE RULES (Article):
- Open every section with the key takeaway, then support it.
- Each paragraph should work as a standalone citation.
- Convert hedged findings to direct statements with proper qualification.`,

  'Product': `PAGE-TYPE RULES (Product Page):
- Lead feature descriptions with measurable outcomes, not marketing benefits.
- State pricing or pricing model clearly if present.
- Add comparison context where possible.`,

  'FAQPage': `PAGE-TYPE RULES (FAQ Page):
- Every answer must start with a direct, complete response in the first sentence.
- Rephrase brand-specific questions to match how real people search.`,

  'Service': `PAGE-TYPE RULES (Service Page):
- Lead with concrete deliverables, not how the service makes clients feel.
- Include specifics: timelines, pricing ranges, service areas.`,

  'AboutPage': `PAGE-TYPE RULES (About Page):
- Foreground factual information: founding date, team size, location, credentials.
- Convert narrative to fact-dense statements.`,

  'HowTo': `PAGE-TYPE RULES (How-To):
- Every step should start with a clear action verb.
- Add specifics: tool names, exact settings, time estimates.`,

  'Review': `PAGE-TYPE RULES (Review):
- Lead with clear verdict and rating.
- Structure pros/cons as evidence-backed statements.`,
};
// Default for unlisted types:
// 'Focus on specificity, factual density, and clear structure.'
```

### 3B — Integrate into analysis worker

In `server/workers/analysisWorker.ts`, after the density analysis runs, call the new service:

```ts
import { generatePageSummary } from '../services/contentInsightsService';

// After density_signals is computed:
const pageType = (deterministicData as any)?.enhanced_schema_analysis?.likelyPageType ?? 'Unknown';
const sentenceDensity = densityResult.sentenceDensity;
const claimDensity = densityResult.claimDensity;

if (sentenceDensity) {
  const pageSummary = generatePageSummary(sentenceDensity, pageType, claimDensity);
  (deterministicData as any).content_insights = { pageSummary };
}
```

The optimization prompt is NOT pre-generated — it's built client-side on demand from the sentence data + readabilityMarkdown. This keeps the stored data small.

**IMPORTANT:** Do NOT store the optimization prompt in deterministicData. It includes the full page content and would bloat the DB. It's generated client-side.

---

## Phase 4: Frontend — Entity Display (content-view-tabs.tsx)

### 4A — Update SentenceDensityItem interface

```ts
interface SentenceDensityItem {
  text: string;
  density: number;
  class: 'high' | 'medium' | 'low';
  entities?: string[];
  entityBreakdown?: {
    names: string[];
    stats: string[];
    numbers: string[];
    terms: string[];
  };
  fillerWords?: string[];
  suggestion?: string;
  claimScore?: number;
}
```

### 4B — Update entity count display

Change from:
```
Likely cited · 3 details · 0 fluff
```

To (when entityBreakdown is available):
```
Likely cited · 1 name · 1 stat · 1 number · 0 fluff
```

Implementation:
```tsx
function EntityBadges({ sent }: { sent: SentenceDensityItem }) {
  const eb = sent.entityBreakdown;
  if (!eb) {
    // Fallback for old reports
    return <>{sent.entities?.length ?? 0} {(sent.entities?.length ?? 0) === 1 ? 'detail' : 'details'}</>;
  }
  const parts: JSX.Element[] = [];
  if (eb.names.length > 0) parts.push(<span className="text-blue-600">{eb.names.length} {eb.names.length === 1 ? 'name' : 'names'}</span>);
  if (eb.stats.length > 0) parts.push(<span className="text-emerald-600">{eb.stats.length} {eb.stats.length === 1 ? 'stat' : 'stats'}</span>);
  if (eb.numbers.length > 0) parts.push(<span className="text-violet-600">{eb.numbers.length} {eb.numbers.length === 1 ? 'number' : 'numbers'}</span>);
  if (eb.terms.length > 0) parts.push(<span className="text-slate-500">{eb.terms.length} {eb.terms.length === 1 ? 'term' : 'terms'}</span>);
  if (parts.length === 0) parts.push(<span className="text-red-400">0 details</span>);
  return <>{parts.reduce((prev, curr, i) => <>{prev}{i > 0 ? ' · ' : ''}{curr}</>)}</>;
}
```

Replace the two places where entity count is displayed (list view ~line 513 and card view ~line 654).

### 4C — Summary stats bar update

Update the totals display (~line 704):
```tsx
// Current: {totalEntities} details
// New: show breakdown totals
const totalNames = sentences.reduce((s, sent) => s + (sent.entityBreakdown?.names.length ?? 0), 0);
const totalStats = sentences.reduce((s, sent) => s + (sent.entityBreakdown?.stats.length ?? 0), 0);
// etc.
```

Only if entityBreakdown exists on the first sentence (new report format).

---

## Phase 5: Frontend — Summary Card + Optimization Prompt

### 5A — Page Summary Component

New file: `client/src/components/content-insights-summary.tsx`

Self-contained component. Props:

```ts
interface ContentInsightsSummaryProps {
  pageSummary: PageSummary | null;
  pageType: string;
}
```

If `pageSummary` is null → return null (don't render for old reports).

Layout:
```
┌─────────────────────────────────────────────────────────────┐
│ 📊 Content Analysis                                         │
│                                                             │
│ Your article has a solid base — 33% of sentences are...     │
│ [verdict text, 2-4 sentences]                               │
│                                                             │
│ ▸ Top Issues (3)                    [collapsible]           │
│   🔴 14 sentences: No specific entities — add names...      │
│   🟡 8 sentences: Use hedging language like "might"...      │
│   🟡 5 sentences: Heavy filler — "in order to"...          │
│                                                             │
│ ▸ Quick Wins                        [collapsible]           │
│   1. Remove filler words from 8 sentences...                │
│   2. Add numbers or stats to 14 sentences...                │
│   3. Split 5 long sentences...                              │
│                                                             │
│ ℹ Articles are heavily cited for definitions...             │
│   [pageTypeNote]                                            │
└─────────────────────────────────────────────────────────────┘
```

Styling: match existing report cards. Use existing Card/CardContent components. Impact colors: high=red-500, medium=amber-500, low=slate-400.

### 5B — Optimization Prompt Component

New file: `client/src/components/deterministic-optimization-prompt.tsx`

Self-contained. Props:

```ts
interface DeterministicOptimizationPromptProps {
  readabilityMarkdown: string | null;
  sentences: SentenceDensityItem[] | null;
  pageType: string;
  highPct: number;
  mediumPct: number;
  lowPct: number;
  issues: IssueSummary[];
  userPlan: string | null;
  isAdmin?: boolean;
}
```

**The prompt is built client-side** using a utility function. No API call.

New utility file: `client/src/lib/optimization-prompt-builder.ts`

This contains the `buildOptimizationPrompt()` function that templates the prompt from data. Same logic as described in Phase 3A's template, but running in the browser.

**Plan gating:**
- Free users: show locked teaser card with "Upgrade to copy your optimization prompt" CTA
- Paid users + admins: show the button

Layout:
```
┌─────────────────────────────────────────────────────────────┐
│ 📋 Optimization Prompt                                      │
│                                                             │
│ Copy this prompt into ChatGPT, Claude, or Gemini to        │
│ rewrite your content for better AI citability.              │
│                                                             │
│ [ Generate & Copy to Clipboard ]                            │
│                                                             │
│ Prompt generated by GenReady                                │
└─────────────────────────────────────────────────────────────┘
```

On click:
1. Build the prompt from data (instant, no API)
2. Copy to clipboard
3. Show "Copied!" success state for 2 seconds
4. Optionally show an expandable textarea preview of the prompt

### 5C — Mount in report.tsx

Inside the "How AI sees your site" card, after the AI Summary block, before ContentViewTabs:

```tsx
const contentInsights = (report.deterministicData as any)?.content_insights;
const sentenceDensity = (report.deterministicData as any)?.density_signals?.sentenceDensity;
const pageType = (report.deterministicData as any)?.enhanced_schema_analysis?.likelyPageType ?? 'Unknown';

<ContentInsightsSummary
  pageSummary={contentInsights?.pageSummary ?? null}
  pageType={pageType}
/>
<DeterministicOptimizationPrompt
  readabilityMarkdown={report.readabilityMarkdown}
  sentences={sentenceDensity?.sentences ?? null}
  pageType={pageType}
  highPct={sentenceDensity?.highPct ?? 0}
  mediumPct={sentenceDensity?.mediumPct ?? 0}
  lowPct={sentenceDensity?.lowPct ?? 0}
  issues={contentInsights?.pageSummary?.topIssues ?? []}
  userPlan={(user as any)?.plan ?? null}
  isAdmin={isAdmin}
/>
```

Both components return null gracefully when data is missing (old reports).

---

## Key Codebase References

- **densityService.ts**: `server/services/densityService.ts` — all entity detection, sentence analysis, suggestion generation
- **content-view-tabs.tsx**: `client/src/components/content-view-tabs.tsx` — sentence heatmap display, entity highlighting
- **analysisWorker.ts**: `server/workers/analysisWorker.ts` — orchestrates the analysis, stores deterministicData
- **report.tsx**: `client/src/pages/report.tsx` — report page, mounts components
- **Page type**: `report.deterministicData.enhanced_schema_analysis.likelyPageType`
- **Sentence data**: `report.deterministicData.density_signals.sentenceDensity.sentences`
- **Claim density**: `report.deterministicData.density_signals.claimDensity`
- **Content**: `report.readabilityMarkdown` (cleaned markdown)

## Testing

After implementing, test by running a scan on a page and checking:
1. Entity counts make sense (no generic words counted)
2. Suggestions are specific and reference actual content
3. Page summary renders with correct stats
4. Optimization prompt generates instantly on button click
5. Old reports still render correctly (graceful fallback)
