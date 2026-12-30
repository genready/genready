import { VisibilityHeadline } from '@/components/ai-visibility/visibility-headline';
import { SAMPLE_WEEK } from './sample-visibility';

/** The numbers of the newest week, as the app shows them. */
export function VisibilityExample() {
  return (
    <div className="px-5 py-5 sm:px-6">
      <VisibilityHeadline week={SAMPLE_WEEK} hostname="example.com" />
    </div>
  );
}
