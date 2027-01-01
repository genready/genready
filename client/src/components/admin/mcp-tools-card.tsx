import { withPeriod, type Period } from '@/lib/analytics-period';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { BarList } from './bar-list';
import { NUMBER_CELL } from './count-cell';
import { useNumbers } from './use-numbers';

/** The answer of GET /api/admin/analytics/mcp-tools. */
export interface McpTools {
  tools: { tool: string; calls: number; errors: number; accounts: number; medianMs: number }[];
}

const duration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

function ToolTable({ tools }: { tools: McpTools['tools'] }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-slate-600">All numbers</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full">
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
    </details>
  );
}

const callsText = (calls: number, errors: number) =>
  errors === 0 ? String(calls) : `${calls}, ${errors} with an error`;

/** What agents do with GenReady. */
export function McpToolsCard({ period }: { period: Period }) {
  const { data, isLoading, isError } = useNumbers<McpTools>(
    withPeriod('/api/admin/analytics/mcp-tools', period),
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>MCP tools</CardTitle>
        <CardDescription>
          How many times AI agents called each tool in this period, without our own accounts. An
          error can be a refusal, such as a wrong ID or a missing scope.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load the MCP tools.</p>}
        {data?.tools.length === 0 && (
          <p className="text-sm text-slate-500">No agent called a tool in this period.</p>
        )}
        {data && data.tools.length > 0 && (
          <>
            <BarList
              label="Calls of each tool"
              rows={data.tools.map(({ tool, calls, errors }) => ({
                id: tool,
                label: tool,
                value: calls,
                text: callsText(calls, errors),
              }))}
            />
            <ToolTable tools={data.tools} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
