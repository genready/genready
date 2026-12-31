import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { trackEvent } from '@/lib/analytics';
import { downloadFixFile, type FixFilesViewer } from '@/lib/api-fix-files';
import type { FixFileRow } from '@shared/fixFiles';

/** Static stand-in for a locked file. Never the real text. */
function BlurredFile({ kind }: { kind: string }) {
  return (
    <div
      aria-hidden
      data-testid={`fix-file-blur-${kind}`}
      className="mt-3 select-none space-y-2 rounded-lg bg-slate-900/90 p-4 opacity-60 blur-[3px]"
    >
      <div className="h-3 w-2/5 rounded bg-slate-500" />
      <div className="h-3 w-1/4 rounded bg-slate-600" />
      <div className="h-3 w-3/5 rounded bg-slate-500" />
      <div className="h-3 w-1/3 rounded bg-slate-600" />
    </div>
  );
}

export function FixFileRowView({ row, viewer }: { row: FixFileRow; viewer: FixFilesViewer }) {
  const { toast } = useToast();
  const content = row.content;
  const showFile = viewer === 'pro' && row.changed && content !== null;

  const copy = async () => {
    if (content === null) return;
    try {
      await navigator.clipboard.writeText(content);
      trackEvent('fix_taken', { kind: 'file_copied' });
      toast({ title: `Copied ${row.filename}` });
    } catch {
      toast({
        title: "Couldn't copy. Select the text and copy it instead.",
        variant: 'destructive',
      });
    }
  };

  return (
    <div
      data-testid={`fix-file-${row.kind}`}
      className="border-t border-slate-100 py-5 first:border-t-0 first:pt-0"
    >
      <div className="flex flex-wrap items-center gap-2">
        <code className="font-mono text-sm font-semibold text-slate-900">{row.filename}</code>
        {!row.changed && !row.unreadable && !row.needsHumanInput && (
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
            Nothing to change
          </span>
        )}
        {!row.changed && !row.unreadable && row.needsHumanInput && (
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
            Review needed
          </span>
        )}
        {showFile && row.needsHumanInput && (
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
            Needs your input
          </span>
        )}
      </div>

      <ul className="mt-2 space-y-1 text-sm text-slate-600">
        {row.summary.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>

      {row.changed && viewer !== 'pro' && <BlurredFile kind={row.kind} />}

      {showFile && content !== null && (
        <>
          <pre
            data-testid={`fix-file-content-${row.kind}`}
            tabIndex={0}
            aria-label={`${row.filename} contents`}
            className="mt-3 max-h-80 overflow-auto rounded-lg bg-slate-950 p-4 text-xs leading-relaxed text-slate-100"
          >
            <code>{content}</code>
          </pre>
          {row.notes && row.notes.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-500">
              {row.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="outline" onClick={copy} aria-label={`Copy ${row.filename}`}>
              Copy
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label={`Download ${row.filename}`}
              onClick={() => {
                downloadFixFile({ filename: row.filename, contentType: row.contentType, content });
                trackEvent('fix_taken', { kind: 'file_downloaded' });
              }}
            >
              Download
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
