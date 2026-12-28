import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { ChevronRight } from 'lucide-react';
import { Link } from 'wouter';

export default function Terms() {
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
            <span className="text-slate-800 font-medium">Terms of Service</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-2">Terms of Service</h1>
          <p className="text-slate-600 text-sm">Last updated: April 1, 2026</p>
        </div>
      </div>

      <main className="max-w-read mx-auto px-4 sm:px-6 lg:px-8 py-10 flex-1 w-full">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 sm:p-10">
          <div className="prose prose-slate max-w-none prose-headings:font-semibold prose-h2:text-xl prose-h2:mt-8 prose-h2:mb-3 prose-h3:text-base prose-h3:mt-6 prose-p:leading-relaxed prose-li:leading-relaxed prose-a:text-blue-700 prose-a:no-underline hover:prose-a:underline">
            <p>
              These Terms of Service ("Terms") govern your use of <strong>GenReady</strong> (
              <a href="https://genready.ai">genready.ai</a>), operated by{' '}
              <strong>Super Easy EOOD</strong>, a company registered in Bulgaria.
            </p>
            <p>
              By accessing or using GenReady, you agree to be bound by these Terms. If you do not
              agree, please do not use the service.
            </p>

            <h2>1. About the service</h2>
            <p>
              GenReady is an AI readiness analysis tool that helps website owners understand how
              well their content is structured for discovery and citation by AI systems, including
              AI search engines, language models, and autonomous agents.
            </p>
            <p>The service includes:</p>
            <ul>
              <li>Website scanning and AI readiness analysis</li>
              <li>Detailed reports with scores, recommendations, and benchmarks</li>
              <li>Scan history and progress tracking</li>
              <li>API and MCP (Model Context Protocol) access</li>
              <li>Blog and help center content</li>
            </ul>

            <h2>2. Eligibility</h2>
            <p>
              You must be at least <strong>16 years old</strong> to use GenReady. By creating an
              account, you represent that you meet this age requirement.
            </p>
            <p>
              If you are using GenReady on behalf of a company or organization, you represent that
              you have the authority to bind that entity to these Terms.
            </p>

            <h2>3. Your account</h2>
            <p>
              To access certain features, you need to create an account. You are responsible for:
            </p>
            <ul>
              <li>Keeping your login credentials secure</li>
              <li>All activity that occurs under your account</li>
              <li>Notifying us promptly if you suspect unauthorized access</li>
            </ul>
            <p>
              You may delete your account at any time. We reserve the right to suspend or terminate
              accounts that violate these Terms.
            </p>

            <h2>4. Acceptable use</h2>
            <p>You agree not to:</p>
            <ul>
              <li>
                <strong>Abuse the service</strong> - submit excessive automated requests, attempt to
                overload our infrastructure, or circumvent rate limits
              </li>
              <li>
                <strong>Scan websites you don't own or have permission to scan</strong> - GenReady
                is designed for website owners to analyze their own sites
              </li>
              <li>
                <strong>Reverse engineer</strong> - attempt to extract source code, algorithms, or
                proprietary methods from the service
              </li>
              <li>
                <strong>Interfere with security</strong> - probe for vulnerabilities, bypass
                authentication, or exploit any bugs
              </li>
              <li>
                <strong>Misrepresent yourself</strong> - create fake accounts, impersonate others,
                or provide false information
              </li>
              <li>
                <strong>Use the service for illegal purposes</strong> - including violating any
                applicable local, national, or international laws
              </li>
            </ul>
            <p>
              We reserve the right to block or restrict access to anyone who violates these rules,
              without prior notice.
            </p>

            <h2>5. Intellectual property</h2>

            <h3>5.1 Our content</h3>
            <p>
              The GenReady website, application, design, logos, text, graphics, and underlying
              technology are owned by Super Easy EOOD and protected by copyright and other
              intellectual property laws. You may not copy, modify, distribute, or create derivative
              works from our content without our written permission.
            </p>

            <h3>5.2 Your content</h3>
            <p>
              You retain ownership of any data you submit to GenReady (URLs, website content). By
              using the service, you grant us a limited license to process this data solely for the
              purpose of providing the analysis service to you.
            </p>

            <h3>5.3 Analysis reports</h3>
            <p>
              The reports, scores, and recommendations generated by GenReady are provided for your
              use. You may share, reference, or publish your own reports. You may not resell or
              redistribute our analysis methodology, scoring system, or proprietary benchmarks as a
              competing service.
            </p>

            <h2>6. Service availability</h2>
            <p>
              We strive to keep GenReady available and reliable, but we do not guarantee
              uninterrupted or error-free operation. The service may be temporarily unavailable due
              to maintenance, updates, or circumstances beyond our control.
            </p>
            <p>
              We reserve the right to modify, suspend, or discontinue any part of the service at any
              time, with reasonable notice when possible.
            </p>

            <h2>7. Pricing and payments</h2>

            <h3>7.1 Plans and pricing</h3>
            <p>
              GenReady offers a free tier and paid subscription plans. Current pricing is published
              on our{' '}
              <Link href="/pricing" className="text-blue-700 hover:underline">
                pricing page
              </Link>
              . We reserve the right to update pricing with at least 30 days' notice to existing
              subscribers.
            </p>

            <h3>7.2 Merchant of record</h3>
            <p>
              All payments are processed by <strong>Polar</strong> (
              <a href="https://polar.sh" target="_blank" rel="noopener noreferrer">
                polar.sh
              </a>
              ), which acts as our <strong>merchant of record</strong>. When you purchase a paid
              plan, your transaction is handled by Polar, and Polar's{' '}
              <a href="https://polar.sh/legal/terms" target="_blank" rel="noopener noreferrer">
                Terms of Service
              </a>{' '}
              and{' '}
              <a href="https://polar.sh/legal/privacy" target="_blank" rel="noopener noreferrer">
                Privacy Policy
              </a>{' '}
              apply to the payment. Polar handles billing, invoicing, VAT/sales tax collection, and
              currency conversion on our behalf.
            </p>

            <h3>7.3 Subscription billing</h3>
            <p>
              Paid subscriptions are billed on a <strong>recurring basis</strong> - either monthly
              or annually, depending on the billing cycle you choose at checkout. Your subscription{' '}
              <strong>automatically renews</strong> at the end of each billing period unless you
              cancel before the renewal date. You will be charged the current rate for your plan at
              each renewal.
            </p>

            <h3>7.4 Overage charges</h3>
            <p>
              Some paid plans allow usage beyond your included monthly limits at published overage
              rates. Overage charges are billed at the end of your billing cycle. Current overage
              rates are listed on the{' '}
              <Link href="/pricing" className="text-blue-700 hover:underline">
                pricing page
              </Link>
              .
            </p>

            <h3>7.5 Refunds and cancellations</h3>
            <p>
              We offer a <strong>14-day money-back guarantee</strong> on your first subscription
              purchase. After the 14-day period, no refunds are available. You can cancel your
              subscription at any time, and you will retain access until the end of the current
              billing period. Full details are in our{' '}
              <Link href="/refund" className="text-blue-700 hover:underline">
                Refund &amp; Cancellation Policy
              </Link>
              .
            </p>

            <h2>8. Disclaimer of warranties</h2>
            <p>
              GenReady is provided <strong>"as is"</strong> and <strong>"as available"</strong>,
              without warranties of any kind, whether express or implied, including but not limited
              to:
            </p>
            <ul>
              <li>Warranties of merchantability or fitness for a particular purpose</li>
              <li>That the service will be uninterrupted, secure, or error-free</li>
              <li>
                That analysis results, scores, or recommendations will be accurate, complete, or
                lead to specific outcomes
              </li>
            </ul>
            <p>
              Our analysis reports are informational tools, not guarantees. Improving your GenReady
              score does not guarantee improved visibility in AI search results, as AI systems are
              controlled by third parties.
            </p>

            <h2>9. Limitation of liability</h2>
            <p>
              To the maximum extent permitted by law, Super Easy EOOD and its owner, employees, and
              affiliates shall not be liable for any indirect, incidental, special, consequential,
              or punitive damages, including but not limited to:
            </p>
            <ul>
              <li>Loss of profits, revenue, or data</li>
              <li>Business interruption</li>
              <li>Costs of substitute services</li>
            </ul>
            <p>
              Our total aggregate liability for any claim arising from or related to the service
              shall not exceed the amount you paid to us in the twelve (12) months preceding the
              claim, or €100, whichever is greater.
            </p>

            <h2>10. Indemnification</h2>
            <p>
              You agree to indemnify and hold harmless Super Easy EOOD from any claims, damages,
              losses, or expenses (including reasonable legal fees) arising from:
            </p>
            <ul>
              <li>Your use of the service</li>
              <li>Your violation of these Terms</li>
              <li>Your violation of any third-party rights</li>
            </ul>

            <h2>11. Third-party services</h2>
            <p>
              GenReady integrates with third-party services (AI providers, hosting, email). We are
              not responsible for the availability, accuracy, or practices of these third parties.
              Your use of third-party services may be subject to their own terms and privacy
              policies.
            </p>

            <h2>12. Privacy</h2>
            <p>
              Your use of GenReady is also governed by our{' '}
              <Link href="/privacy" className="text-blue-700 hover:underline">
                Privacy Policy
              </Link>
              , which explains how we collect, use, and protect your data.
            </p>

            <h2>13. Modifications to these Terms</h2>
            <p>
              We may update these Terms from time to time. If we make material changes, we will
              notify you by posting a notice on the site or by email. Continued use of the service
              after changes take effect constitutes acceptance of the revised Terms.
            </p>

            <h2>14. Termination</h2>
            <p>
              You may stop using GenReady and delete your account at any time. We may terminate or
              suspend your access if you violate these Terms or for any other reason with reasonable
              notice.
            </p>
            <p>
              Upon termination, your right to use the service ceases immediately. Sections of these
              Terms that by their nature should survive termination will survive (including
              intellectual property, disclaimers, limitation of liability, and governing law).
            </p>

            <h2>15. Governing law and disputes</h2>
            <p>
              These Terms are governed by the laws of the <strong>Republic of Bulgaria</strong>. Any
              disputes arising from or relating to these Terms or your use of GenReady shall be
              resolved in the courts of <strong>Sofia, Bulgaria</strong>.
            </p>
            <p>
              If you are an EU consumer, you retain the right to bring proceedings in your country
              of residence and benefit from any mandatory consumer protection provisions of your
              local law.
            </p>
            <p>
              Before filing a formal dispute, we encourage you to contact us at{' '}
              <a href="mailto:kris@genready.ai">kris@genready.ai</a> so we can try to resolve the
              matter informally.
            </p>

            <h2>16. Severability</h2>
            <p>
              If any provision of these Terms is found to be unenforceable or invalid, that
              provision will be limited or eliminated to the minimum extent necessary, and the
              remaining provisions will continue in full force.
            </p>

            <h2>17. Entire agreement</h2>
            <p>
              These Terms, together with our Privacy Policy, constitute the entire agreement between
              you and Super Easy EOOD regarding your use of GenReady, superseding any prior
              agreements.
            </p>

            <h2>18. Contact</h2>
            <p>Questions about these Terms? Reach out:</p>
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
