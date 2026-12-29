import { VisitPath } from '@/components/ai-bot-visits/visit-path';

/** A bot that robots.txt lets in and the firewall refuses. */
export function RefusedBotExample() {
  return (
    <div className="px-5 py-5 sm:px-6">
      <VisitPath stacked />
    </div>
  );
}
