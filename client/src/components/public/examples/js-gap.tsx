const BOT_WORDS = 41;
const PERSON_WORDS = 1284;
const MISSING = Math.round(100 - (BOT_WORDS / PERSON_WORDS) * 100);

function PageView({
  title,
  words,
  lines,
  tone,
}: {
  title: string;
  words: number;
  lines: readonly number[];
  tone: string;
}) {
  return (
    <div>
      <p className="text-sm font-medium text-slate-600">{title}</p>
      <div
        aria-hidden
        className="mt-2 h-36 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
      >
        {lines.map((width, i) => (
          <span
            key={i}
            className={`block h-2 rounded-full ${tone}`}
            style={{ width: `${width}%` }}
          />
        ))}
      </div>
      <p className="mt-3 whitespace-nowrap text-xl font-bold tabular-nums tracking-tight text-slate-900 sm:text-2xl">
        {`${words.toLocaleString('en-US')} words`}
      </p>
    </div>
  );
}

/** The same page twice: the raw HTML that a bot gets, and the page in a browser. */
export function JsGapExample() {
  return (
    <div className="px-5 py-5 sm:px-6">
      <div className="grid grid-cols-2 gap-4 sm:gap-6">
        <PageView title="What a bot gets" words={BOT_WORDS} lines={[62, 30]} tone="bg-slate-300" />
        <PageView
          title="What a person sees"
          words={PERSON_WORDS}
          lines={[96, 88, 100, 74, 92, 60]}
          tone="bg-blue-400"
        />
      </div>
      <p className="mt-5 border-t border-slate-200 pt-4 text-slate-700">
        <span className="font-bold text-red-700">{`${MISSING}% of the text`}</span> needs JavaScript
      </p>
    </div>
  );
}
