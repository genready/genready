/**
 * Layout and code primitives for the MCP docs page (client/src/pages/mcp-docs.tsx).
 * Server-rendered: nothing here may touch window or document during render.
 */
import { useState } from 'react';
import { Copy, Check } from 'lucide-react';

export function CodeBlock({ code, language = '' }: { code: string; language?: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="relative group">
      <pre
        className={`bg-slate-900 text-slate-100 rounded-lg p-4 overflow-x-auto text-sm leading-relaxed font-mono ${language ? 'pt-8' : ''}`}
        tabIndex={0}
        aria-label={language ? `${language} example` : 'Code example'}
      >
        {language && (
          <span className="text-slate-400 text-xs absolute top-2 left-4" aria-hidden="true">
            {language}
          </span>
        )}
        <code>{code}</code>
      </pre>
      <button
        onClick={handleCopy}
        className="absolute top-2 right-2 p-1.5 max-md:before:absolute max-md:before:-inset-[9px] max-md:before:content-[''] rounded-md bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity"
        title="Copy to clipboard"
        aria-label={copied ? 'Copied' : 'Copy code'}
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}

export function InlineCode({ children }: { children: React.ReactNode }) {
  return (
    <code className="bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded text-sm font-mono [overflow-wrap:anywhere]">
      {children}
    </code>
  );
}

export function Section({
  id,
  title,
  icon: Icon,
  children,
}: {
  id: string;
  title: string;
  icon?: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24">
      <div className="flex items-center gap-2 mb-4">
        {Icon && <Icon className="w-5 h-5 text-blue-600" />}
        <h2 className="text-2xl font-bold text-slate-900">{title}</h2>
      </div>
      {children}
    </section>
  );
}

export function Step({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-4">
      <div className="shrink-0">
        <span className="w-7 h-7 rounded-full bg-blue-100 text-blue-700 text-sm font-bold flex items-center justify-center">
          {number}
        </span>
      </div>
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-slate-900 mb-2">{title}</p>
        {children}
      </div>
    </div>
  );
}
