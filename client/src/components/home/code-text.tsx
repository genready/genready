/** A command or an address. Long lines wrap, so a phone does not scroll sideways. */
export function CodeText({ children }: { children: string }) {
  return (
    <pre className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-900 px-4 py-3 font-mono text-[13px] leading-relaxed text-slate-100 [overflow-wrap:anywhere]">
      <code>{children}</code>
    </pre>
  );
}
