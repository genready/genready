import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { ChevronRight } from 'lucide-react';
import { Link } from 'wouter';

export default function Refund() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />

      <div className="bg-white border-b border-slate-200">
        <div className="max-w-read mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="flex items-center gap-2 text-sm text-slate-500 mb-4">
            <Link href="/" className="hover:text-slate-700 transition-colors">
              Home
            </Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <span className="text-slate-800 font-medium">Refund & Cancellation Policy</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-2">
            Refund & Cancellation Policy
          </h1>
          <p className="text-slate-600 text-sm">Last updated: April 1, 2026</p>
        </div>
      </div>

      <main className="max-w-read mx-auto px-4 sm:px-6 lg:px-8 py-10 flex-1 w-full">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 sm:p-10">
          <div className="prose prose-slate max-w-none prose-headings:font-semibold prose-h2:text-xl prose-h2:mt-8 prose-h2:mb-3 prose-h3:text-base prose-h3:mt-6 prose-p:leading-relaxed prose-li:leading-relaxed prose-a:text-blue-700 prose-a:no-underline hover:prose-a:underline">
            <p>
              This policy explains how refunds and cancellations work for <strong>GenReady</strong>{' '}
              (<a href="https://genready.ai">genready.ai</a>), operated by{' '}
              <strong>Super Easy EOOD</strong>, a company registered in Bulgaria.
            </p>
            <p>
              We want you to be happy with GenReady. If it's not the right fit, here's what you need
              to know.
            </p>

            <h2>1. 14-day money-back guarantee</h2>
            <p>
              If you subscribe to a paid plan and it's not what you expected, you can request a{' '}
              <strong>full refund within 14 days</strong> of your initial subscription purchase - no
              questions asked.
            </p>
            <p>
              This guarantee applies to your first subscription purchase only. It does not apply to
              renewals, plan upgrades, or overage charges.
            </p>

            <h2>2. How to request a refund</h2>
            <p>To request a refund within the 14-day window, you can either:</p>
            <ul>
              <li>
                <strong>Email us</strong> at <a href="mailto:kris@genready.ai">kris@genready.ai</a>{' '}
                with the subject line "Refund request" and the email address associated with your
                account
              </li>
              <li>
                <strong>Contact Polar</strong> directly through the receipt or invoice email you
                received when you subscribed
              </li>
            </ul>
            <p>
              Refunds are typically processed within <strong>5–10 business days</strong>, depending
              on your payment method and bank.
            </p>

            <h2>3. After 14 days</h2>
            <p>
              After the 14-day guarantee period, <strong>no refunds are available</strong>. This
              includes partial refunds, prorated refunds for unused time, or refunds for plan
              downgrades. You can still cancel your subscription at any time (see below).
            </p>

            <h2>4. Cancelling your subscription</h2>
            <p>
              You can cancel your subscription at any time from your{' '}
              <Link href="/settings" className="text-blue-700 hover:underline">
                account settings
              </Link>
              . Here's what happens when you cancel:
            </p>
            <ul>
              <li>
                Your subscription stays active until the{' '}
                <strong>end of the current billing period</strong> (you've already paid for it, so
                you keep access)
              </li>
              <li>You won't be charged again after cancellation</li>
              <li>
                At the end of the period, your account reverts to the <strong>Free tier</strong> (5
                reports/month, limited features)
              </li>
              <li>
                Your account and data are <strong>not deleted</strong> - you can continue using the
                Free tier or re-subscribe anytime
              </li>
            </ul>
            <p>
              No prorated refunds are given for unused time remaining in the current billing cycle.
            </p>

            <h2>5. Auto-renewal</h2>
            <p>
              All paid subscriptions <strong>automatically renew</strong> at the end of each billing
              cycle (monthly or annually) unless you cancel before the renewal date. You'll be
              charged the current rate for your plan at each renewal. If you don't want to be
              charged again, make sure to cancel before your next billing date.
            </p>

            <h2>6. What happens to your data</h2>
            <p>
              When you cancel a paid subscription, your account is <strong>not deleted</strong>.
              Your scan history, reports, and account settings remain intact. You simply lose access
              to paid features and your usage limits revert to the Free tier.
            </p>
            <p>
              If you want to delete your account and all associated data entirely, you can do so
              from your account settings at any time.
            </p>

            <h2>7. Polar processes all refunds</h2>
            <p>
              All payments for GenReady are processed by <strong>Polar</strong> (
              <a href="https://polar.sh" target="_blank" rel="noopener noreferrer">
                polar.sh
              </a>
              ), our merchant of record. Polar handles all refund processing, and refunds will be
              returned to the original payment method used during purchase.
            </p>
            <p>
              Polar's{' '}
              <a href="https://polar.sh/legal/terms" target="_blank" rel="noopener noreferrer">
                Terms of Use
              </a>{' '}
              apply to all payment transactions.
            </p>

            <h2>8. Contact</h2>
            <p>Questions about refunds or cancellations? We're here to help:</p>
            <ul>
              <li>
                <strong>Email:</strong> <a href="mailto:kris@genready.ai">kris@genready.ai</a>
              </li>
              <li>
                <strong>Support page:</strong> <a href="/support">genready.ai/support</a>
              </li>
              <li>
                <strong>Company:</strong> Super Easy EOOD (Супер изи ЕООД), EIK 207122172, str.
                Iskurska 14, s. Negovan, Sofia, Bulgaria
              </li>
            </ul>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
