/**
 * The text of a brief, by kind. Every string comes from the AI model or from a
 * cited page, so it is always a React text node: no HTML, no links made from text.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, Mail } from 'lucide-react';
import type { BriefContent, BriefView } from '@shared/aiGapTypes';
import { pitchMailto } from '@shared/planText';
import { COPY } from '@/lib/ai-visibility';
import { shortUrl } from '@/lib/gap-places';
import { bodyText, errorText, quietText, SafeLink, secondaryButton, strongText } from './ui';

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className={`mb-1.5 text-sm font-semibold ${strongText}`}>{title}</h3>
      {children}
    </section>
  );
}

function Items({ items }: { items: string[] }) {
  return (
    <ul className={`list-disc space-y-1 pl-5 text-sm leading-relaxed ${bodyText}`}>
      {items.map((item, i) => (
        <li key={`${i}-${item}`} className="break-words">
          {item}
        </li>
      ))}
    </ul>
  );
}

const Paragraph = ({ children }: { children: string }) => (
  <p className={`break-words text-sm leading-relaxed ${bodyText}`}>{children}</p>
);

type Copy = 'idle' | 'copied' | 'failed';
const COPIED_MS = 2000;

/** The pitch in a read-only block. A failed copy keeps the text selectable. */
interface PitchProps {
  subject: string;
  body: string;
  /** Set when the plan can go to the mail program. It counts the click. */
  onEmail?: () => void;
}

function Pitch({ subject, body, onEmail }: PitchProps) {
  const [state, setState] = useState<Copy>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  // The clipboard call stays in the click handler: a browser allows it only there.
  const copy = async () => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(`${COPY.pitchSubject}: ${subject}\n\n${body}`);
      setState('copied');
      timer.current = setTimeout(() => setState('idle'), COPIED_MS);
    } catch {
      setState('failed');
    }
  };

  return (
    <Block title={COPY.pitchHeading}>
      <div
        className={`select-text rounded-lg border bg-slate-50 p-4 text-sm dark:bg-slate-900/40 border-slate-200 dark:border-slate-700 ${bodyText}`}
      >
        <p className={`break-words font-medium ${strongText}`}>
          {COPY.pitchSubject}: {subject}
        </p>
        <p className="mt-3 whitespace-pre-wrap break-words leading-relaxed">{body}</p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {/* A link, not a request: the mail program of the person opens with the pitch. */}
        {onEmail && (
          <a href={pitchMailto({ subject, body })} onClick={onEmail} className={secondaryButton}>
            <Mail className="h-4 w-4" aria-hidden />
            {COPY.sendEmail}
          </a>
        )}
        <button type="button" onClick={() => void copy()} className={secondaryButton}>
          {state === 'copied' ? (
            <Check className="h-4 w-4" aria-hidden />
          ) : (
            <Copy className="h-4 w-4" aria-hidden />
          )}
          {COPY.copyPitch}
        </button>
        <span role="status" className={`text-sm font-medium ${strongText}`}>
          {state === 'copied' ? COPY.copied : ''}
        </span>
      </div>
      {state === 'failed' && (
        <p role="alert" className={`mt-2 ${errorText}`}>
          {COPY.copyFailed}
        </p>
      )}
    </Block>
  );
}

/** "r/saas" of https://www.reddit.com/r/saas/about/rules, else null. */
function communityOf(rulesUrl: string): string | null {
  return /\/r\/([^/?#]+)/i.exec(rulesUrl)?.[1] ?? null;
}

function ByKind({ content, onEmail }: { content: BriefContent; onEmail?: () => void }) {
  switch (content.kind) {
    case 'article':
      return (
        <>
          <Block title={COPY.whyItMatters}>
            <Paragraph>{content.whyItMatters}</Paragraph>
          </Block>
          <Block title={COPY.listsNow}>
            <Items items={content.listsNow} />
          </Block>
          <Block title={COPY.offer}>
            <Items items={content.offer} />
          </Block>
          <Pitch subject={content.pitch.subject} body={content.pitch.body} onEmail={onEmail} />
        </>
      );
    case 'platform':
      return (
        <>
          <Block title={COPY.whyItMatters}>
            <Paragraph>{content.whyItMatters}</Paragraph>
          </Block>
          <Block title={COPY.ideasHeading}>
            <ol className="space-y-4">
              {content.ideas.map((idea, i) => (
                <li key={`${i}-${idea.title}`}>
                  <p className={`break-words text-sm font-medium ${strongText}`}>{idea.title}</p>
                  <div className="mt-1">
                    <Items items={idea.points} />
                  </div>
                </li>
              ))}
            </ol>
          </Block>
        </>
      );
    case 'listen_thread':
      return (
        <>
          <Block title={COPY.threadAsks}>
            <Paragraph>{content.summary}</Paragraph>
          </Block>
          {content.missing.length > 0 && (
            <Block title={COPY.repliesMiss}>
              <Items items={content.missing} />
            </Block>
          )}
          <Block title={COPY.replyPoints}>
            <Items items={content.points} />
          </Block>
          <Block title={COPY.beforeYouPost}>
            <Items items={content.norms} />
            {content.rulesUrl && (
              <p className="mt-2 text-sm">
                <SafeLink url={content.rulesUrl}>
                  {COPY.rulesOf(communityOf(content.rulesUrl))}
                </SafeLink>
              </p>
            )}
          </Block>
        </>
      );
    case 'listen_topic':
      return (
        <>
          <Block title={COPY.whyItMatters}>
            <Paragraph>{content.whyItMatters}</Paragraph>
          </Block>
          <Block title={COPY.questionsHeading}>
            <Items items={content.questions} />
          </Block>
          <Block title={COPY.outlineHeading}>
            <Items items={content.outline} />
          </Block>
        </>
      );
    case 'own_site':
      return (
        <>
          <Block title={COPY.whyItMatters}>
            <Paragraph>{content.whyItMatters}</Paragraph>
          </Block>
          <Block title={COPY.questionsHeading}>
            <Items items={content.questions} />
          </Block>
          <Block title={COPY.coveredByOthers}>
            <Items items={content.coveredByOthers} />
          </Block>
          <Block title={COPY.outlineHeading}>
            <Items items={content.outline} />
          </Block>
        </>
      );
  }
}

export interface BriefContentViewProps {
  view: BriefView;
  /** Set by a caller that knows the customer's site: the pitch then has "Send email". */
  onEmail?: () => void;
}

export function BriefContentView({ view, onEmail }: BriefContentViewProps) {
  const reply = view.content.kind === 'listen_thread';
  const listen = reply || view.content.kind === 'listen_topic';
  return (
    <div className="space-y-5">
      {/* A reply plan shows its summary under its own heading. */}
      {!reply && <Paragraph>{view.content.summary}</Paragraph>}
      <ByKind content={view.content} onEmail={onEmail} />
      {/* The thread of a reply is the link in the header of the dialog. */}
      {!reply && view.exampleUrls.length > 0 && (
        <Block title={listen ? COPY.topicPostsHeading : COPY.examplesHeading}>
          <ul className="space-y-1 pl-5 text-sm">
            {view.exampleUrls.map((url) => (
              <li key={url} className="list-disc">
                <SafeLink url={url} label={shortUrl(url)} />
              </li>
            ))}
          </ul>
        </Block>
      )}
      {view.prompts.length > 0 && (
        <Block title={listen ? COPY.promptsHeadingListen : COPY.promptsHeading}>
          <ul className={`space-y-1 text-sm ${bodyText}`}>
            {view.prompts.map((prompt) => (
              <li key={prompt.text} className="break-words">
                {prompt.text}
                {!prompt.tracked && <span className={`ml-2 ${quietText}`}>{COPY.notTracked}</span>}
              </li>
            ))}
          </ul>
        </Block>
      )}
    </div>
  );
}
