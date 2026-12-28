import { MD_ACCEPT_HEADER, type MarkdownForAgentsDetails } from '@shared/agentReadiness';
import { MD_REASON_SHORT } from '@shared/content/markdownForAgents';

function kb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** POSIX single-quote escaping: the URL comes from a scanned site, so it must not reach a shell as code. */
function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function HeaderLine({
  name,
  value,
  problem,
}: {
  name: string;
  value: string | null;
  problem?: string;
}) {
  return (
    <div className="flex flex-wrap gap-x-2">
      <span className="font-mono text-slate-500">{name}:</span>
      <span className="font-mono text-slate-800 break-all">{value ?? '(none)'}</span>
      {problem && <span className="text-amber-700">- {problem}</span>}
    </div>
  );
}

/**
 * What the Markdown for agents check sent and got back, so the result is not
 * a black box. The preview is plain text in a <pre>; it is never rendered.
 */
export function MarkdownEvidence({
  url,
  details: d,
}: {
  url: string;
  details: MarkdownForAgentsDetails;
}) {
  const checkedUrl = d.alternateUrl && d.source !== 'negotiation' ? d.alternateUrl : url;
  const typeProblem =
    d.reason === 'wrong_content_type' || d.reason === 'html_returned'
      ? MD_REASON_SHORT[d.reason]
      : undefined;
  const varyProblem = d.warnings.includes('vary_missing') ? 'Accept is missing' : undefined;
  const curl = `curl -sS -D - -H "Accept: ${MD_ACCEPT_HEADER}" ${shellQuote(checkedUrl)} | head -n 30`;

  return (
    <details
      className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
      data-testid="markdown-evidence"
    >
      <summary className="cursor-pointer max-md:py-3.5 font-medium text-slate-700">
        Show what we checked
      </summary>
      <div className="mt-3 space-y-3">
        {d.alternateUrl && (
          <p className="text-slate-600">
            .md link: <span className="font-mono break-all">{d.alternateUrl}</span>
          </p>
        )}
        <div>
          <p className="font-semibold text-slate-500 mb-1">Request</p>
          <p className="font-mono break-all text-slate-800">GET {checkedUrl}</p>
          <HeaderLine name="Accept" value={d.requestAccept} />
        </div>
        <div>
          <p className="font-semibold text-slate-500 mb-1">Response</p>
          <HeaderLine name="Status" value={d.status != null ? String(d.status) : null} />
          <HeaderLine name="Content-Type" value={d.contentType} problem={typeProblem} />
          <HeaderLine name="Vary" value={d.vary} problem={varyProblem} />
        </div>
        {d.markdownBytes != null && d.htmlBytes != null && d.savingsPct != null && (
          <p className="text-slate-700">
            {d.savingsPct > 0
              ? `HTML ${kb(d.htmlBytes)} → Markdown ${kb(d.markdownBytes)}${d.markdownBytesCapped ? '+' : ''} (${d.savingsPct}% smaller)`
              : 'The markdown version is not smaller than the HTML.'}
            {d.originalTokens != null && d.markdownTokens != null && (
              <>
                {' '}
                About {d.originalTokens} tokens → {d.markdownTokens} tokens.
              </>
            )}
          </p>
        )}
        {d.preview && (
          <div>
            <p className="font-semibold text-slate-500 mb-1">First lines we got</p>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-white p-2 font-mono text-slate-800">
              {d.preview}
            </pre>
          </div>
        )}
        <div>
          <p className="font-semibold text-slate-500 mb-1">Test it yourself</p>
          <pre className="overflow-auto whitespace-pre-wrap rounded bg-white p-2 font-mono text-slate-800">
            {curl}
          </pre>
        </div>
      </div>
    </details>
  );
}
