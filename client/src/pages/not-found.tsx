import { Card, CardContent } from '@/components/ui/card';
import { AlertCircle } from 'lucide-react';
import { cloudPage } from '@shared/selfHostPages';

// Plain anchors, not wouter Links: this page also renders inside the
// /dashboard nested router, where "/" would resolve to "/dashboard".
export default function NotFound() {
  return (
    <main className="min-h-screen w-full flex items-center justify-center bg-gray-50">
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6">
          <div className="flex mb-4 gap-2 items-center">
            <AlertCircle className="h-8 w-8 text-red-500" aria-hidden />
            <h1 className="text-2xl font-bold text-gray-900">Page not found</h1>
          </div>

          <p className="mt-2 text-sm text-gray-600">
            The link may be broken, or the page has moved.
          </p>
          <div className="mt-5 flex gap-4 text-sm">
            <a href="/" className="font-medium text-blue-700 hover:underline">
              Go to the homepage
            </a>
            <a href={cloudPage('/help')} className="font-medium text-blue-700 hover:underline">
              Help center
            </a>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
