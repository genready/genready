/**
 * Renders the help drawer's three canonical subsections.
 *
 * Used by both the CMS branch and the local-fallback branch of HelpPanel so the
 * two cannot drift into different layouts. A null section is omitted rather than
 * rendered as an empty heading.
 */
import type { HelpSections } from '@/lib/help-sections';

const PROSE_CLASSES = `prose prose-sm prose-slate max-w-none
  prose-headings:text-slate-900 prose-h2:text-base prose-h2:font-semibold prose-h2:mt-6 prose-h2:mb-2
  prose-h3:text-sm prose-h3:font-semibold prose-h3:mt-4 prose-h3:mb-1
  prose-p:text-slate-700 prose-p:leading-relaxed
  prose-table:text-xs prose-th:px-3 prose-th:py-2 prose-td:px-3 prose-td:py-2
  prose-table:border prose-table:border-slate-200 prose-th:bg-slate-50 prose-th:font-semibold prose-th:text-slate-600
  prose-li:text-slate-700
  [&_.tip]:bg-blue-50 [&_.tip]:border [&_.tip]:border-blue-200 [&_.tip]:rounded-lg [&_.tip]:p-4 [&_.tip]:mt-4
  [&_.tip_h3]:text-blue-900 [&_.tip_h3]:mt-0 [&_.tip_p]:text-blue-800`;

function Section({ label, html }: { label: string; html: string | null }) {
  if (!html) return null;
  return (
    <section className="mt-5 first:mt-0">
      <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">{label}</h3>
      <div className={PROSE_CLASSES} dangerouslySetInnerHTML={{ __html: html }} />
    </section>
  );
}

export function HelpSectionsView({ sections }: { sections: HelpSections }) {
  return (
    <div>
      {sections.lead && (
        <div className={PROSE_CLASSES} dangerouslySetInnerHTML={{ __html: sections.lead }} />
      )}
      <Section label="What it measures" html={sections.whatItMeasures} />
      <Section label="Why it matters for AI" html={sections.whyItMattersForAI} />
      <Section label="How to improve" html={sections.howToImprove} />
      {sections.extra && (
        <div
          className={`${PROSE_CLASSES} mt-5`}
          dangerouslySetInnerHTML={{ __html: sections.extra }}
        />
      )}
    </div>
  );
}
