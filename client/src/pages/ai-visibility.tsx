import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { BRIEFS_PER_MONTH, GAP_LIST_SIZE, GAP_WINDOW_DAYS, PROVE_WEEKS } from '@shared/aiGaps';
import { AI_ENGINES, MAX_TRACK_PROMPTS, SETUP_PROMPTS, SNAPSHOT_PROMPTS } from '@shared/aiTracking';
import { PLANS, TRIAL_DAYS } from '@shared/plans';
import { PlacesExample } from '@/components/public/examples/places';
import { VisibilityExample } from '@/components/public/examples/visibility';
import { ProductPage } from '@/components/public/product-page';
import { QuestionList, type Question } from '@/components/public/questions';
import {
  ClosingAction,
  ExampleCard,
  FactList,
  ProductHero,
  PublicSection,
} from '@/components/public/section';
import { BODY, TEXT_LINK } from '@/components/public/styles';
import { soldPlanNames } from '@/lib/plan-texts';

const COUNT_FACTS = [
  `You track up to ${MAX_TRACK_PROMPTS} questions for each site. We suggest ${SETUP_PROMPTS} from the text of your pages, and you change the ones that do not fit.`,
  'We ask them on three days a week in ChatGPT, Gemini, Google AI Mode and Google AI Overview.',
  '"Named" means that the answer contains your brand. "Cited" means that it links to your site.',
  'The numbers come from real answers. We do not estimate them.',
] as const;

const PLACE_KINDS = [
  {
    title: 'Post here',
    body: 'A platform that AI answers cite, such as Reddit or YouTube. The plan has three post ideas.',
  },
  {
    title: 'Ask to be listed',
    body: 'A list or a review that leaves you out. The plan has a pitch email to its author.',
  },
  {
    title: 'Write your own page',
    body: 'A page of another brand that AI answers cite. The plan has a page outline for your site.',
  },
] as const;

const LIMITS = [
  'We cannot promise that an AI engine cites you. The list shows where your chance is, and you do the work there.',
  `You can get ${BRIEFS_PER_MONTH} plans for each site in a month.`,
  'AI answers change from day to day, so a few points up or down can be chance. Look at several weeks.',
  'We post nothing and send nothing for you.',
] as const;

const QUESTIONS: readonly Question[] = [
  {
    question: 'How do you track AI answers?',
    answer:
      'We ask your questions in each AI engine, read the answer and its sources, and count two things: does it name your brand, and does it link to your site.',
  },
  {
    question: 'Where do the ideas for adding my site come from?',
    answer: `From the sources of your own answers in the last ${GAP_WINDOW_DAYS / 7} weeks, and from new posts on Reddit about your topics. We keep the places where your brand is missing.`,
  },
  {
    question: 'Do I need Google Search Console?',
    answer:
      'No. If you connect it, you can let us use your top searches to suggest better questions. It is off until you turn it on.',
  },
  {
    question: 'Can my AI agent use it?',
    answer: `Yes, over MCP. Your agent can read the list of places and make a plan. It uses the same ${BRIEFS_PER_MONTH} plans a month as you do.`,
  },
  {
    question: 'Can I try it for free?',
    answer: `Yes. A free account gets one AI snapshot: we ask ${SNAPSHOT_PROMPTS} questions in ${AI_ENGINES.length} AI engines and count the answers that name you. Scan a page of your site and start it on the report. Tracking is part of the ${soldPlanNames()} plans, from $${PLANS.pro1.monthlyPrice} a month, and of their ${TRIAL_DAYS}-day free trial.`,
  },
];

function TextAndExample({ text, example }: { text: ReactNode; example: ReactNode }) {
  return (
    <div className="mt-8 grid items-start gap-10 lg:grid-cols-[2fr_3fr] lg:gap-14">
      <div>{text}</div>
      <div className="min-w-0">
        <ExampleCard>{example}</ExampleCard>
      </div>
    </div>
  );
}

function Places() {
  return (
    <PublicSection id="places" title="Where to add your site to get cited" tone="white">
      <p className={`mt-3 ${BODY}`}>
        AI answers cite other sites when people ask about your topic. We find the places where you
        are missing, so you can add your site there and raise your chance to be cited.
      </p>
      <TextAndExample
        text={
          <>
            <dl className="space-y-5">
              {PLACE_KINDS.map(({ title, body }) => (
                <div key={title}>
                  <dt className="font-bold text-slate-900">{title}</dt>
                  <dd className="mt-1 leading-relaxed text-slate-600">{body}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-6 leading-relaxed text-slate-600">
              {`The list is new each week and has up to ${GAP_LIST_SIZE} places.`}
            </p>
          </>
        }
        example={<PlacesExample />}
      />
    </PublicSection>
  );
}

export default function AiVisibility() {
  return (
    <ProductPage path="/ai-visibility" name="AI visibility" questions={QUESTIONS}>
      {(scan) => (
        <>
          <ProductHero
            title="See if AI answers name you, and where to add your site"
            lead="We ask the questions of your customers in four AI engines. You see how often the answers name you, and which sites they cite instead."
          />
          <PublicSection id="how" title="Real answers, counted for you">
            <TextAndExample
              text={<FactList items={COUNT_FACTS} />}
              example={<VisibilityExample />}
            />
          </PublicSection>
          <Places />
          <PublicSection id="after" title="Then see if the work paid off">
            <p className={`mt-3 ${BODY}`}>
              {`Mark a plan as done, and we watch the result for ${PROVE_WEEKS} weeks. You see if the place names you now, and if more AI answers name you than before.`}
            </p>
          </PublicSection>
          <PublicSection id="limits" title="What to know before you start" tone="white">
            <ul className={`mt-6 list-disc space-y-3 pl-5 marker:text-slate-400 ${BODY}`}>
              {LIMITS.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
            <p className={`mt-6 ${BODY}`}>
              Your site must be verified and scanned once.{' '}
              <Link href="/help/track-ai-visibility" className={TEXT_LINK}>
                How to set up the tracking
              </Link>
            </p>
          </PublicSection>
          <PublicSection id="faq" title="Questions people ask">
            <div className="mt-8">
              <QuestionList items={QUESTIONS} />
            </div>
          </PublicSection>
          <ClosingAction
            title="See which sites AI cites instead of you"
            body="Set up the tracking during the trial. The first check runs on the day the tracking starts."
            scan={scan}
          />
        </>
      )}
    </ProductPage>
  );
}
