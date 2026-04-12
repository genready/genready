interface Props {
  overall?: number;
  content?: number;
  crawlability?: number;
}

export function DomainScoreCard({ overall, content, crawlability }: Props) {
  if (overall == null) {
    return (
      <div className="border border-dashed border-gray-300 rounded-xl p-6 text-gray-500 text-center">
        No site analysis yet. Run one to see your domain score.
      </div>
    );
  }
  return (
    <div className="border border-gray-200 rounded-xl p-6">
      <div className="text-sm uppercase tracking-wider text-gray-500">Domain AI Readiness</div>
      <div className="text-5xl font-bold mt-2">{Math.round(overall)}</div>
      <div className="mt-4 grid grid-cols-2 gap-4">
        <div>
          <div className="text-xs uppercase tracking-wider text-gray-500">Content</div>
          <div className="text-2xl font-semibold">{Math.round(content ?? 0)}</div>
        </div>
        <div>
          <div className="text-xs uppercase tracking-wider text-gray-500">Crawlability</div>
          <div className="text-2xl font-semibold">{Math.round(crawlability ?? 0)}</div>
        </div>
      </div>
    </div>
  );
}
