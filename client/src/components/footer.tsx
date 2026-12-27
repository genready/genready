import { Link } from 'wouter';
import logoImage from '@assets/genready-ai-logo-150px_1764620632963.png';
import { SelfHostFooter } from '@/components/self-host-footer';
import { selfHost } from '@/lib/self-host';

export function Footer() {
  return selfHost() ? <SelfHostFooter /> : <CloudFooter />;
}

function CloudFooter() {
  return (
    <footer className="bg-white border-t border-slate-200 mt-auto">
      <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-8 mb-8">
          {/* Brand */}
          <div className="col-span-2 md:col-span-1">
            <Link href="/" className="flex items-center space-x-2 mb-3">
              <img src={logoImage} alt="GenReady" className="w-6 h-6" />
              <span className="font-bold text-slate-900">GenReady</span>
            </Link>
            <p className="text-sm text-slate-500 leading-relaxed">
              Check your website's AI readiness and get cited by AI search engines.
            </p>
          </div>

          {/* Product */}
          <div>
            <p className="text-sm font-semibold text-slate-900 mb-3">Product</p>
            <ul className="space-y-2 text-sm">
              <li>
                <Link href="/" className="text-slate-600 hover:text-slate-900 transition-colors">
                  Analyze Your Site
                </Link>
              </li>
              <li>
                <Link
                  href="/pricing"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Pricing
                </Link>
              </li>
              <li>
                <Link
                  href="/js-rendering"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  JavaScript Rendering Check
                </Link>
              </li>
              <li>
                <Link
                  href="/ai-bot-visits"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  AI Bot Visits
                </Link>
              </li>
              <li>
                <Link
                  href="/for-agencies"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  For Agencies
                </Link>
              </li>
              <li>
                <Link
                  href="/wordpress"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  WordPress Plugin
                </Link>
              </li>
              <li>
                <Link
                  href="/how-the-score-works"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  How the Score Works
                </Link>
              </li>
              <li>
                <Link
                  href="/blog"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Blog
                </Link>
              </li>
              <li>
                <Link
                  href="/help"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Help Center
                </Link>
              </li>
            </ul>
          </div>

          {/* Developers */}
          <div>
            <p className="text-sm font-semibold text-slate-900 mb-3">Developers</p>
            <ul className="space-y-2 text-sm">
              <li>
                <Link
                  href="/docs/api"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  API Documentation
                </Link>
              </li>
              <li>
                <Link
                  href="/docs/mcp"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  MCP Guide
                </Link>
              </li>
              <li>
                <Link
                  href="/api-keys"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  API Keys
                </Link>
              </li>
              <li>
                <Link
                  href="/scheduled-scans"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Scheduled Scans
                </Link>
              </li>
            </ul>
          </div>

          {/* Company */}
          <div>
            <p className="text-sm font-semibold text-slate-900 mb-3">Company</p>
            <ul className="space-y-2 text-sm">
              <li>
                <Link
                  href="/support"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Support
                </Link>
              </li>
              <li>
                <Link
                  href="/privacy"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link
                  href="/terms"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link
                  href="/refund"
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Refund Policy
                </Link>
              </li>
              <li>
                <Link href="/bot" className="text-slate-600 hover:text-slate-900 transition-colors">
                  GenReadyBot
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-6 flex items-center justify-between">
          <span className="text-slate-500 text-sm">
            © {new Date().getFullYear()} GenReady. All rights reserved.
          </span>
        </div>
      </div>
    </footer>
  );
}
