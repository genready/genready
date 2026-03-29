/**
 * Client-side optimization prompt builder.
 * Generates a complete prompt from analysis data - NO API call.
 */

interface SentenceData {
  text: string;
  class: 'high' | 'medium' | 'low';
  suggestion?: string;
}

interface IssueSummary {
  type: string;
  count: number;
  description: string;
  impact: 'high' | 'medium' | 'low';
}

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
  'Unknown': 'page',
};

const PAGE_TYPE_RULES: Record<string, string> = {
  'HomePage': `PAGE-TYPE RULES (Homepage):
- Ensure the first 2-3 sentences clearly state what the company/product does.
- Convert promotional superlatives to verifiable claims.
- Include at least one concrete proof point (customer count, years in operation, key metric).`,

  'Article': `PAGE-TYPE RULES (Article):
- Open every section with the key takeaway, then support it.
- Each paragraph should work as a standalone citation.
- Convert hedged findings to direct statements with proper qualification.`,

  'BlogPosting': `PAGE-TYPE RULES (Blog Post):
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

function annotateContent(content: string, sentences: SentenceData[]): string {
  let annotated = content;
  for (const sent of sentences) {
    if (!sent.text || sent.text.length < 10) continue;
    // Escape special regex characters in sentence text
    const escaped = sent.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      if (sent.class === 'high') {
        annotated = annotated.replace(sent.text, `${sent.text} [OK]`);
      } else if (sent.class === 'medium') {
        const annotation = sent.suggestion || 'Add more specifics';
        annotated = annotated.replace(sent.text, `${sent.text} [IMPROVE: ${annotation}]`);
      } else {
        const annotation = sent.suggestion || 'Needs specific facts';
        annotated = annotated.replace(sent.text, `${sent.text} [WEAK: ${annotation}]`);
      }
    } catch {
      // If replacement fails, skip this sentence
    }
  }
  return annotated;
}

export function buildOptimizationPrompt(
  content: string,
  sentences: SentenceData[],
  pageType: string,
  stats: { highPct: number; mediumPct: number; lowPct: number },
  issues: IssueSummary[]
): string {
  const pageTypeLabel = PAGE_TYPE_LABELS[pageType] || 'page';
  const pageTypeRules = PAGE_TYPE_RULES[pageType] || 'Focus on specificity, factual density, and clear structure.';
  const annotatedContent = annotateContent(content, sentences);

  const issueLines = issues.length > 0
    ? issues.map(i => `- ${i.count} sentences: ${i.description}`).join('\n')
    : '- No major structural issues detected';

  return `CONTEXT:
You are rewriting a ${pageTypeLabel} to improve its visibility in AI-generated
search answers (ChatGPT, Perplexity, Gemini, Google AI Overviews). The goal is
to make each sentence specific and structured enough to be cited as a source.

Currently ${stats.highPct}% of sentences are well-structured for citation, ${stats.mediumPct}%
are close but need improvement, and ${stats.lowPct}% will likely be ignored.

KEY ISSUES FOUND:
${issueLines}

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

${pageTypeRules}

OUTPUT FORMAT:
Return the full rewritten text. Where you made significant changes, add a brief
inline comment explaining the change: <!-- CHANGED: reason -->

ANNOTATED PAGE CONTENT:
Below is the page content with annotations on sentences that need improvement.
Focus your rewrite on annotated sentences. Sentences marked [OK] can be kept
as-is or lightly polished.

${annotatedContent}`;
}
