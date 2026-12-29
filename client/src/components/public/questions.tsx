import type { ReactNode } from 'react';
import type { SOURCES } from '@shared/content/sources';
import { SourceLink } from '@/components/source-link';

/** One question of a public page. The page and its structured data read the same list. */
export interface Question {
  question: string;
  answer: string;
  /** The words of the answer that link to the page they are about. */
  source?: { key: keyof typeof SOURCES; text: string };
}

function answerWithLink({ answer, source }: Question): ReactNode {
  if (!source) return answer;
  const start = answer.indexOf(source.text);
  if (start < 0) throw new Error(`The answer does not have the words "${source.text}"`);
  return (
    <>
      {answer.slice(0, start)}
      <SourceLink source={source.key}>{source.text}</SourceLink>
      {answer.slice(start + source.text.length)}
    </>
  );
}

/** Each answer is visible, so nobody has to click to read it. */
export function QuestionList({ items }: { items: readonly Question[] }) {
  return (
    <div className="max-w-read divide-y divide-slate-200">
      {items.map((item) => (
        <div key={item.question} className="py-6 first:pt-0 last:pb-0">
          <h3 className="text-lg font-bold text-slate-900">{item.question}</h3>
          <p className="mt-2 leading-relaxed text-slate-600">{answerWithLink(item)}</p>
        </div>
      ))}
    </div>
  );
}

export function faqPage(items: readonly Question[]) {
  return {
    '@type': 'FAQPage',
    mainEntity: items.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  };
}
