import { Link } from 'wouter';
import { PLANS, RESCANS_PER_SITE_PER_DAY, TRIAL_DAYS } from '@shared/plans';
import { SiteScoreExample } from '@/components/public/examples/site-score';
import { ProductPage } from '@/components/public/product-page';
import { QuestionList, type Question } from '@/components/public/questions';
import {
  ClosingAction,
  ExampleCard,
  FactList,
  ProductHero,
  PublicSection,
  StepsSection,
} from '@/components/public/section';
import { BODY, TEXT_LINK } from '@/components/public/styles';
import { soldPlanNames } from '@/lib/plan-texts';

const pages = (plan: 'pro1' | 'agency10') =>
  `${PLANS[plan].siteAnalysisPageCap.toLocaleString('en-US')} pages on ${PLANS[plan].label}`;

const STEPS = [
  {
    title: 'Add your site',
    body: 'Enter the address. GenReady finds the pages from your sitemap, your feeds and the links on your site.',
  },
  {
    title: 'Choose the sections',
    body: 'Pick the parts that matter, for example the blog, the docs or the product pages. The scan starts when you say so.',
  },
  {
    title: 'Fix the weakest section first',
    body: 'You get a score for the site and one for each section, with the problems that affect the most pages at the top.',
  },
] as const;

const FACTS = [
  'A strong blog does not hide a weak product area.',
  'Each new scan shows what changed since the last one.',
  'You get ready files for robots.txt, llms.txt and JSON-LD.',
] as const;

const QUESTIONS: readonly Question[] = [
  {
    question: 'Can you analyze my whole site, not just one page?',
    answer:
      'Yes. A site scan finds the pages of a site, sorts them by type, and gives each section a score. It also checks what a single page cannot show: which of 11 AI bots your robots.txt lets in, if llms.txt lists the pages worth quoting, and which page templates have no structured data.',
  },
  {
    question: 'How many pages does a site scan cover?',
    answer: `Up to ${pages('pro1')} and ${pages('agency10')}.`,
  },
  {
    question: 'Can my AI agent start a site scan?',
    answer:
      'Yes, over MCP. The agent uses the same scan of the week as you do, so there is one for each site, no matter who starts it.',
  },
  {
    question: 'Is it part of the Free plan?',
    answer: `No. Free scans single pages with full scores. Site scans are part of the ${soldPlanNames()} plans, from $${PLANS.pro1.monthlyPrice} a month, and of their ${TRIAL_DAYS}-day free trial.`,
  },
];

export default function SiteScans() {
  return (
    <ProductPage path="/site-scans" name="Page and site scans" questions={QUESTIONS}>
      {(scan) => (
        <>
          <ProductHero
            title="Is my whole site ready for AI?"
            lead="One page does not show the state of a site. A site scan checks your pages and gives each section its own score, so you know where to start."
          />
          <StepsSection id="how" title="How a site scan works" steps={STEPS} />
          <PublicSection id="result" title="See which section holds your site back">
            <div className="mt-8 grid items-start gap-10 lg:grid-cols-[2fr_3fr] lg:gap-14">
              <FactList items={FACTS} />
              <div className="min-w-0">
                <ExampleCard>
                  <SiteScoreExample />
                </ExampleCard>
              </div>
            </div>
          </PublicSection>
          <PublicSection id="week" title="Scan once a week, check a fix right away" tone="white">
            <div className={`mt-4 space-y-4 ${BODY}`}>
              <p>
                You can run one site scan per week for each site. No site scan starts by itself: you
                start it, or your AI agent does.
              </p>
              <p>
                {`After a fix, you scan the changed pages again. That does not use the scan of the week, and you can do it up to ${RESCANS_PER_SITE_PER_DAY} times a day for each site.`}
              </p>
              <p>
                Single pages can run on a schedule: daily, weekly or monthly. Use it for the pages
                that matter most.{' '}
                <Link href="/help/scheduled-scans" className={TEXT_LINK}>
                  How scheduled scans work
                </Link>
              </p>
            </div>
          </PublicSection>
          <PublicSection id="faq" title="Questions people ask">
            <div className="mt-8">
              <QuestionList items={QUESTIONS} />
            </div>
          </PublicSection>
          <ClosingAction
            title="Find your weakest section"
            body="Add your site during the trial and start the first site scan."
            scan={scan}
          />
        </>
      )}
    </ProductPage>
  );
}
