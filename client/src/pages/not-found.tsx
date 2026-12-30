import { Card, CardContent } from '@/components/ui/card';
import { AlertCircle } from 'lucide-react';
import { Link } from 'wouter';
import { cloudPage } from '@shared/selfHostPages';
import { useDashboardContext } from '@/contexts/dashboard-context';
import { docsLink } from '@/lib/public-nav';
import { SITES_PATH } from '@/lib/app-paths';
import { cn } from '@/lib/utils';

const LINK = 'inline-flex min-h-11 items-center font-medium text-blue-700 hover:underline';

export default function NotFound() {
  // The app layout has the <main> of the page already.
  const { insideDashboard } = useDashboardContext();
  const Page = insideDashboard ? 'div' : 'main';
  return (
    <Page
      className={cn(
        'flex w-full items-center justify-center bg-gray-50',
        insideDashboard ? 'py-24' : 'min-h-screen',
      )}
    >
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6">
          <div className="flex mb-4 gap-2 items-center">
            <AlertCircle className="h-8 w-8 text-red-500" aria-hidden />
            <h1 className="text-2xl font-bold text-gray-900">Page not found</h1>
          </div>

          <p className="mt-2 text-sm text-gray-600">
            The link may be broken, or the page has moved.
          </p>
          <div className="mt-3 flex flex-wrap gap-x-5 text-sm">
            {insideDashboard ? (
              <Link href={SITES_PATH} className={LINK}>
                Go to your sites
              </Link>
            ) : (
              <a href="/" className={LINK}>
                Go to the homepage
              </a>
            )}
            <a href={cloudPage('/help')} className={LINK}>
              {docsLink().label}
            </a>
          </div>
        </CardContent>
      </Card>
    </Page>
  );
}
