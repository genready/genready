import type { ReactNode } from 'react';
import { SOURCES } from '@shared/content/sources';

/** A link in a sentence to the public page that the sentence is about. */
export function SourceLink({
  source,
  children,
}: {
  source: keyof typeof SOURCES;
  children: ReactNode;
}) {
  return (
    <a
      href={SOURCES[source]}
      target="_blank"
      rel="noopener noreferrer"
      className="text-blue-700 underline underline-offset-2 hover:text-blue-800"
    >
      {children}
    </a>
  );
}
