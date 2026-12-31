import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

/** The answer of GET /api/admin/analytics/mcp-tools. */
export interface McpTools {
  days: number;
  tools: { tool: string; calls: number; errors: number; accounts: number; medianMs: number }[];
}

const duration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

const NUMBER_CELL = 'pl-4 text-right tabular-nums';

function ToolTable({ tools }: { tools: McpTools['tools'] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="pr-4 text-left">Tool</th>
            <th className="pl-4 text-right">Calls</th>
            <th className="pl-4 text-right">Errors</th>
            <th className="pl-4 text-right">Accounts</th>
            <th className="pl-4 text-right">Median time</th>
          </tr>
        </thead>
        <tbody>
          {tools.map(({ tool, calls, errors, accounts, medianMs }) => (
            <tr key={tool} className="border-t">
              <td className="whitespace-nowrap py-1 pr-4">{tool}</td>
              <td className={NUMBER_CELL}>{calls}</td>
              <td className={NUMBER_CELL}>{errors}</td>
              <td className={NUMBER_CELL}>{accounts}</td>
              <td className={NUMBER_CELL}>{duration(medianMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What agents do with GenReady, over the last 30 days. */
export function McpToolsCard() {
  const { data, isLoading, isError } = useQuery<McpTools>({
    queryKey: ['/api/admin/analytics/mcp-tools'],
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>MCP tools (30 days)</CardTitle>
        <CardDescription>
          The tools that AI agents called, without our own accounts. An error can be a refusal: a
          wrong ID, a missing scope or no credits.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load the MCP tools.</p>}
        {data?.tools.length === 0 && (
          <p className="text-sm text-slate-500">
            No agent has called a tool in the last {data.days} days.
          </p>
        )}
        {data && data.tools.length > 0 && <ToolTable tools={data.tools} />}
      </CardContent>
    </Card>
  );
}
