import { AgentsSection, AgentStrip } from '@/components/home/agents';
import { FiveQuestions } from '@/components/home/five-questions';
import { FromTheBlog } from '@/components/home/from-the-blog';
import { HOME_QUESTIONS } from '@/components/home/questions';
import { AudienceSections, ReportSection } from '@/components/home/report-and-audiences';
import { QuestionList } from '@/components/public/questions';
import { PublicSection } from '@/components/public/section';

/**
 * Everything on the homepage between the hero and the bottom call to action.
 * It takes no props and reads no changing state, so home.tsx can hydrate it
 * after the hero (see lib/defer-hydration.tsx).
 */
export function HomeBelowFold() {
  return (
    <>
      <AgentStrip />
      <FiveQuestions />
      <AgentsSection />
      <ReportSection />
      <AudienceSections />
      <PublicSection id="faq" title="Questions people ask">
        <div className="mt-8">
          <QuestionList items={HOME_QUESTIONS} />
        </div>
      </PublicSection>
      <FromTheBlog />
    </>
  );
}
