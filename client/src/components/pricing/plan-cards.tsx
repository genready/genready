import { Check, Sparkles } from 'lucide-react';
import { Link } from 'wouter';
import { PLANS, planDisplayName, type SoldPaidPlan } from '@shared/plans';
import { Button } from '@/components/ui/button';
import { formatMoney, type DisplayCurrency } from '@/lib/currency';
import { cn } from '@/lib/utils';
import {
  FREE_BULLETS,
  PLAIN_TERMS,
  TRIAL_BUTTON,
  TRIAL_TERMS,
  bulletsFor,
  monthlyEquivalent,
  siteWord,
  sizesOf,
  type PaidFamily,
} from './pricing-content';

/** Where a paid subscriber changes plan. The pricing page never starts a second checkout for them. */
export const BILLING_PATH = '/profile/billing';

/* ─── A small pill switch: one choice of a few, with aria-pressed ─── */

export interface Choice<T extends string> {
  value: T;
  label: string;
}

export function ChoiceSwitch<T extends string>({
  label,
  choices,
  value,
  onChange,
  size = 'md',
  className,
}: {
  label: string;
  choices: readonly Choice<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('inline-flex items-center gap-1 rounded-full bg-slate-100 p-1', className)}
    >
      {choices.map((choice) => (
        <button
          key={choice.value}
          type="button"
          aria-pressed={value === choice.value}
          onClick={() => onChange(choice.value)}
          className={cn(
            'rounded-full font-medium transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1',
            size === 'sm' ? 'flex-1 px-2.5 py-1.5 text-xs' : 'px-4 py-2 text-sm',
            value === choice.value
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900',
          )}
        >
          {choice.label}
        </button>
      ))}
    </div>
  );
}

/* ─── Card shell ─── */

function CardShell({
  family,
  popular,
  popularLabel,
  children,
}: {
  family: string;
  popular?: boolean;
  popularLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      data-testid={`plan-card-${family}`}
      className={cn(
        'relative flex flex-col rounded-2xl bg-white transition-shadow duration-200',
        popular
          ? 'z-10 border-2 border-blue-600 shadow-lg shadow-blue-100/50 md:scale-[1.02]'
          : 'border border-slate-200 shadow-sm hover:shadow-md',
      )}
    >
      {popular && (
        <div className="absolute -top-3.5 left-1/2 z-30 -translate-x-1/2">
          <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-3 py-1 text-xs font-semibold text-white shadow-md">
            <Sparkles className="h-3 w-3" />
            {popularLabel}
          </span>
        </div>
      )}
      {children}
    </div>
  );
}

function CardHeader({
  popular,
  name,
  description,
  children,
}: {
  popular?: boolean;
  name: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'rounded-t-2xl px-6 pb-4 pt-6',
        popular
          ? 'bg-gradient-to-b from-blue-50/80 to-white'
          : 'bg-gradient-to-b from-slate-50/80 to-white',
      )}
    >
      <h3
        className={cn('mb-1 text-lg font-semibold', popular ? 'text-blue-900' : 'text-slate-900')}
      >
        {name}
      </h3>
      <p className="mb-3 text-xs leading-relaxed text-slate-500">{description}</p>
      {children}
    </div>
  );
}

function BulletList({ bullets }: { bullets: string[] }) {
  return (
    <ul className="mb-6 flex-1 space-y-3 text-sm text-slate-600">
      {bullets.map((bullet) => (
        <li key={bullet} className="flex items-start gap-2.5">
          <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-500" />
          <span>{bullet}</span>
        </li>
      ))}
    </ul>
  );
}

/* ─── Free card ─── */

export function FreeCard({ signedIn }: { signedIn: boolean }) {
  const href = signedIn ? '/' : `/auth/register?returnTo=${encodeURIComponent('/')}`;
  return (
    <CardShell family="free">
      <CardHeader name={PLANS.free.label} description={PLANS.free.description}>
        <div className="mb-1">
          <span className="text-4xl font-bold tracking-tight text-slate-900">Free</span>
        </div>
        <p className="text-xs text-slate-400">No credit card required</p>
      </CardHeader>
      <div className="mx-6 border-t border-slate-100" />
      <div className="flex flex-1 flex-col px-6 pb-6 pt-4">
        <BulletList bullets={FREE_BULLETS} />
        <Button
          className="h-11 w-full text-sm font-medium hover:bg-slate-50"
          variant="outline"
          asChild
        >
          <Link href={href}>Start scanning free</Link>
        </Button>
      </div>
    </CardShell>
  );
}

/* ─── Paid card (Pro or Agency) ─── */

export interface PaidCardProps {
  family: PaidFamily;
  selected: SoldPaidPlan;
  onSelect: (plan: SoldPaidPlan) => void;
  annual: boolean;
  currency: DisplayCurrency;
  /** The plan key of a signed-in paid subscriber, or null. Only known on the client. */
  subscriberPlan: string | null;
  /** true when the signed-in account used its one trial. Only known on the client. */
  trialUsed?: boolean;
  /** The plan key whose checkout is opening, if any. */
  loadingPlan: string | null;
  onStart: (plan: SoldPaidPlan) => void;
}

export function PaidCard({
  family,
  selected,
  onSelect,
  annual,
  currency,
  subscriberPlan,
  trialUsed = false,
  loadingPlan,
  onStart,
}: PaidCardProps) {
  const plan = PLANS[selected];
  const popular = family === 'agency';
  const price = annual ? plan.annualPrice : plan.monthlyPrice;
  const own = subscriberPlan && PLANS[subscriberPlan as keyof typeof PLANS]?.family === family;

  return (
    <CardShell
      family={family}
      popular={popular}
      popularLabel={popular ? 'For agencies' : undefined}
    >
      <CardHeader popular={popular} name={plan.label} description={plan.description}>
        <ChoiceSwitch
          label={`Number of sites, ${plan.label}`}
          size="sm"
          className="mb-4 flex w-full"
          value={selected}
          onChange={onSelect}
          choices={sizesOf(family).map((key) => ({
            value: key,
            label: siteWord(PLANS[key].monitoredDomains),
          }))}
        />
        <div className="mb-1">
          <span
            className={cn(
              'text-4xl font-bold tracking-tight',
              popular ? 'text-blue-900' : 'text-slate-900',
            )}
          >
            {formatMoney(price ?? 0, currency)}
          </span>
          <span className="ml-1 text-sm text-slate-400">{annual ? 'per year' : 'per month'}</span>
        </div>
        <p className="text-xs text-slate-400">
          {annual && plan.annualPrice
            ? `${formatMoney(monthlyEquivalent(plan.annualPrice), currency)} a month, billed once a year. 2 months free.`
            : 'Billed monthly'}
        </p>
      </CardHeader>
      <div className="mx-6 border-t border-slate-100" />
      <div className="flex flex-1 flex-col px-6 pb-6 pt-4">
        <BulletList bullets={bulletsFor(selected)} />
        {subscriberPlan ? (
          <div className="space-y-2">
            {own && (
              <p className="text-center text-xs text-slate-500">
                Your plan: {planDisplayName(subscriberPlan)}
              </p>
            )}
            <Button
              className={cn(
                'h-11 w-full text-sm font-medium',
                popular ? 'bg-blue-600 text-white hover:bg-blue-700' : 'hover:bg-slate-50',
              )}
              variant={popular ? 'default' : 'outline'}
              asChild
            >
              <Link href={BILLING_PATH}>Change plan</Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            <Button
              className={cn(
                'h-11 w-full text-sm font-medium transition-all',
                popular
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-200/50 hover:bg-blue-700 hover:shadow-lg hover:shadow-blue-200/50'
                  : 'hover:bg-slate-50',
              )}
              variant={popular ? 'default' : 'outline'}
              disabled={loadingPlan !== null}
              onClick={() => onStart(selected)}
            >
              {loadingPlan === selected
                ? 'Loading…'
                : trialUsed
                  ? `Start ${planDisplayName(selected)}`
                  : TRIAL_BUTTON}
            </Button>
            <p className="text-center text-xs leading-relaxed text-slate-500">
              {trialUsed ? PLAIN_TERMS : TRIAL_TERMS}
            </p>
          </div>
        )}
      </div>
    </CardShell>
  );
}
