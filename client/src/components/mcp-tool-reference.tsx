/**
 * The "Available Tools" reference on /docs/mcp. Mirrors the tool registry in
 * server/mcp/tools.ts; keep names and parameters in step with it.
 */
import { InlineCode } from '@/components/mcp-docs-blocks';
import { PLANS } from '@shared/plans';
import { ownText, withoutPlanSentences } from '@shared/planSentences';

interface ToolParam {
  name: string;
  type: string;
  required: boolean;
  description: string;
  /** In a self-hosted copy. */
  copyDescription?: string;
}

interface ToolDoc {
  name: string;
  description: string;
  params: ToolParam[];
  example: string;
  /** The texts of a self-hosted copy, when the ones above are about the limits of the cloud. */
  copy?: { description: string; example?: string };
}

const REPORT_ID_EXAMPLE = 'acae9782-f6aa-46d0-ae79-8aca8eb5a3bf';

export const MCP_TOOL_DOCS: ToolDoc[] = [
  {
    name: 'analyze_website',
    description:
      'Scan a page for readiness to be cited by AI search engines and used by AI agents. Returns scores and the fix checklist: prioritized problems, each with a concrete fix. Uses one API credit.',
    params: [
      {
        name: 'url',
        type: 'string',
        required: true,
        description: 'The full URL to analyze (e.g., https://example.com/page)',
      },
      {
        name: 'scope',
        type: 'string',
        required: false,
        description:
          '"full" (default), "content" (quality only), or "crawlability" (technical only)',
      },
      {
        name: 'wait',
        type: 'boolean',
        required: false,
        description:
          'Wait about 25 seconds for the result (default: true). Slower scans return a report ID to poll with check_status.',
      },
    ],
    example: 'Analyze https://example.com for AI readiness',
  },
  {
    name: 'get_report',
    description: 'Read a previously generated report by its ID, including its fix checklist. Free.',
    params: [
      {
        name: 'report_id',
        type: 'string',
        required: true,
        description: 'The report ID returned from analyze_website',
      },
    ],
    example: `Get the report for ID ${REPORT_ID_EXAMPLE}`,
  },
  {
    name: 'get_findings',
    description:
      "The fix list keyed by rule. Each finding has a stable id that survives re-scans, a policy saying whether an agent may apply the fix unattended ('apply') or only propose it, and whether one cheap fetch can confirm it. Free.",
    params: [
      {
        name: 'report_id',
        type: 'string',
        required: false,
        description: 'Report ID, for one page. Pass this or domain_id, not both.',
      },
      {
        name: 'domain_id',
        type: 'string',
        required: false,
        description: "Domain ID, for the latest site analysis' findings.",
      },
    ],
    example: 'List the findings for that report and fix the ones marked apply',
  },
  {
    name: 'verify_findings',
    description:
      'Re-check findings after deploying a fix. One fetch per check, no analysis and no credit, answering verified, still_failing or unverifiable. Included with paid plans.',
    params: [
      {
        name: 'report_id',
        type: 'string',
        required: false,
        description: 'Report whose findings to re-check',
      },
      {
        name: 'domain_id',
        type: 'string',
        required: false,
        description: 'Domain, for its latest site analysis',
      },
      {
        name: 'site_analysis_id',
        type: 'string',
        required: false,
        description: 'A specific site analysis run',
      },
      {
        name: 'finding_ids',
        type: 'string[]',
        required: false,
        description: 'Finding ids to check. Omit to check them all.',
      },
    ],
    example: 'I deployed the robots.txt change, check whether it worked',
  },
  {
    name: 'get_artifact',
    description:
      'Generate a file to commit: robots.txt (lets the AI search bots in and leaves your other rules alone), llms.txt (lists your real pages) or a JSON-LD block for one page. Anything we did not measure comes back as TODO rather than a guess. Uses no credit. Included with paid plans.',
    params: [
      {
        name: 'kind',
        type: 'string',
        required: true,
        description: 'robots_txt, llms_txt or jsonld',
      },
      {
        name: 'report_id',
        type: 'string',
        required: false,
        description: 'Report ID, for a page-scoped artifact',
      },
      {
        name: 'domain_id',
        type: 'string',
        required: false,
        description: 'Domain ID, for a site-scoped artifact',
      },
    ],
    example: 'Generate an llms.txt for example.com and open a PR with it',
  },
  {
    name: 'update_finding',
    description:
      "Record what you did about a finding, so a later session does not redo it. 'fixed_pending' means changed but not yet confirmed; 'ignored' silences it and needs a reason; 'open' undoes either. 'verified' cannot be set by hand: it is earned by verify_findings. Free.",
    params: [
      {
        name: 'finding_id',
        type: 'string',
        required: true,
        description: 'Finding id from get_findings',
      },
      {
        name: 'status',
        type: 'string',
        required: true,
        description: 'open, fixed_pending or ignored',
      },
      {
        name: 'reason',
        type: 'string',
        required: false,
        description: 'Why. Required when ignoring.',
      },
      {
        name: 'ignored_until',
        type: 'string',
        required: false,
        description: 'ISO timestamp when an ignore should lapse',
      },
    ],
    example: 'That one is staging only, ignore it and say why',
  },
  {
    name: 'start_site_analysis',
    description:
      'Scan a whole site and let it choose its own pages: the homepage first, then the sections covering the most pages. Uses no credits: each site gets one analysis a week, from the dashboard or from an agent. Over an API key it requires the Start site scans (site:analyze) scope.',
    copy: {
      description: `Scan a whole site and let it choose its own pages: the homepage first, then the sections covering the most pages. There is no limit on the number of analyses. One analysis scans up to ${PLANS.selfhost.siteAnalysisPageCap.toLocaleString('en-US')} pages. Over an API key it requires the Start site scans (site:analyze) scope.`,
    },
    params: [
      {
        name: 'domain_id',
        type: 'string',
        required: true,
        description: 'Domain ID from list_domains',
      },
      {
        name: 'max_pages',
        type: 'number',
        required: false,
        description: 'Your own ceiling on pages, below the plan cap',
        copyDescription: 'The most pages to scan',
      },
      {
        name: 'include',
        type: 'string[]',
        required: false,
        description: 'Only scan URLs matching these patterns. * is the wildcard.',
      },
      {
        name: 'exclude',
        type: 'string[]',
        required: false,
        description: 'Never scan URLs matching these. Applied after include.',
      },
    ],
    example: 'Scan example.com, skip anything under /staging, and stop at 50 pages',
  },
  {
    name: 'check_status',
    description:
      'Check the progress of a running analysis. Returns completion percentage and status.',
    params: [
      { name: 'report_id', type: 'string', required: true, description: 'The report ID to check' },
    ],
    example: `Check the status of analysis ${REPORT_ID_EXAMPLE}`,
  },
  {
    name: 'list_domains',
    description:
      'List your monitored domains and their IDs. Requires an API key with Read site data (domain:read) enabled.',
    params: [],
    example: 'Which of my domains does GenReady monitor?',
  },
  {
    name: 'get_fix_plan',
    description:
      "Read the ranked, site-wide fix plan from a domain's latest site analysis. Each action says how many pages it affects, how to fix it, and which URLs to verify on. Free. Requires domain:read.",
    params: [
      {
        name: 'domain_id',
        type: 'string',
        required: false,
        description: 'Domain ID from list_domains. Reads the latest completed run.',
      },
      {
        name: 'site_analysis_id',
        type: 'string',
        required: false,
        description: 'A specific site analysis run. Pass this or domain_id, not both.',
      },
    ],
    example: 'Get the fix plan for example.com and start on the high-impact items',
  },
  {
    name: 'get_ai_visibility',
    description:
      'Read how often AI answers name and cite a site: the latest week, the change, each AI engine, and the prompts where the site is missing. Free. Paid plans only. Requires domain:read.',
    params: [
      {
        name: 'domain_id',
        type: 'string',
        required: true,
        description: 'Domain ID from list_domains',
      },
    ],
    example: 'How often do AI answers name example.com, and what changed?',
  },
  {
    name: 'get_content_ideas',
    description:
      'Read the AI visibility list of a site: places where the site is missing from AI answers, with a place_key for each. Free. Paid plans only. Requires domain:read.',
    params: [
      {
        name: 'domain_id',
        type: 'string',
        required: true,
        description: 'Domain ID from list_domains',
      },
    ],
    example: 'Show the AI visibility list for example.com',
  },
  {
    name: 'get_content_plan',
    description:
      'Read one plan of a site by its plan ID. Use it after create_content_plan says the plan is still being written. Free. Paid plans only. Requires domain:read.',
    params: [
      {
        name: 'domain_id',
        type: 'string',
        required: true,
        description: 'Domain ID from list_domains',
      },
      {
        name: 'plan_id',
        type: 'string',
        required: true,
        description: 'The plan ID from get_content_ideas or create_content_plan',
      },
    ],
    example: 'Read the plan I made for example.com',
  },
  {
    name: 'create_content_plan',
    description:
      'Make a plan for one place of the list. Each plan uses 1 of 4 monthly plans for the site. Reply points are ideas: the reply is written by a person or the agent in its own words, never with a link to the site. Requires the Make content plans permission.',
    params: [
      {
        name: 'domain_id',
        type: 'string',
        required: true,
        description: 'Domain ID from list_domains',
      },
      {
        name: 'place_key',
        type: 'string',
        required: true,
        description: 'The place_key of a place from get_content_ideas',
      },
    ],
    example: 'Make a plan for the first thread in the list for example.com',
  },
  {
    name: 'update_content_plan',
    description:
      'Mark a plan done with the link to the work, or dismiss it. A dismissed plan still counts for the month. Requires the Make content plans permission.',
    params: [
      {
        name: 'domain_id',
        type: 'string',
        required: true,
        description: 'Domain ID from list_domains',
      },
      { name: 'plan_id', type: 'string', required: true, description: 'The plan ID' },
      { name: 'action', type: 'string', required: true, description: '"done" or "dismiss"' },
      {
        name: 'result_url',
        type: 'string',
        required: false,
        description: 'For done: the link to the work, or to the reply in the thread',
      },
    ],
    example: 'Mark the plan done. My reply is at the link I give you',
  },
  {
    name: 'get_ai_bot_visits',
    description:
      'Read which AI bots came to a site, which ones it refuses and which pages to fix first. Free. Paid plans only. Requires domain:read.',
    params: [
      {
        name: 'domain_id',
        type: 'string',
        required: true,
        description: 'Domain ID from list_domains',
      },
    ],
    example: 'Which AI bots does example.com refuse?',
  },
  {
    name: 'list_reports',
    description:
      'List reports this account has generated, newest first, with IDs, URLs, scores and status.',
    params: [
      { name: 'page', type: 'number', required: false, description: 'Page number' },
      { name: 'limit', type: 'number', required: false, description: 'Results per page (max 100)' },
      {
        name: 'status',
        type: 'string',
        required: false,
        description: 'complete, processing, queued or failed',
      },
      {
        name: 'url',
        type: 'string',
        required: false,
        description: 'Filter by URL (partial match)',
      },
    ],
    example: 'Show my last five reports',
  },
  {
    name: 'get_usage',
    description: 'Check your plan, API credits used and remaining, and the billing period.',
    params: [],
    example: 'How many API credits do I have left?',
    copy: {
      description: 'Check how many API calls you made this month.',
      example: 'How many API calls did I make this month?',
    },
  },
];

function ToolParams({ params }: { params: ToolParam[] }) {
  if (params.length === 0) {
    return (
      <p className="text-sm text-slate-600">
        <span className="font-medium">Parameters:</span> none
      </p>
    );
  }
  return (
    <div>
      <p className="text-sm text-slate-600 font-medium mb-2">Parameters:</p>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Parameters">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200">
              <th className="text-left py-2 px-3 font-semibold text-slate-700">Name</th>
              <th className="text-left py-2 px-3 font-semibold text-slate-700">Type</th>
              <th className="text-left py-2 px-3 font-semibold text-slate-700">Required</th>
              <th className="text-left py-2 px-3 font-semibold text-slate-700">Description</th>
            </tr>
          </thead>
          <tbody>
            {params.map((p) => (
              <tr key={p.name} className="border-b border-slate-100 last:border-0">
                <td className="py-2 px-3">
                  <InlineCode>{p.name}</InlineCode>
                </td>
                <td className="py-2 px-3 text-slate-500">{p.type}</td>
                <td className="py-2 px-3 text-slate-500">{p.required ? 'Yes' : 'No'}</td>
                <td className="py-2 px-3 text-slate-600">
                  {ownText(p.description, p.copyDescription ?? p.description)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ToolCard({ tool }: { tool: ToolDoc }) {
  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden">
      <div className="bg-slate-50 px-5 py-4 border-b border-slate-200">
        <code className="text-sm font-mono font-bold text-blue-700">{tool.name}</code>
        <p className="text-sm text-slate-600 mt-1">
          {ownText(
            tool.description,
            tool.copy?.description ?? withoutPlanSentences(tool.description),
          )}
        </p>
      </div>
      <div className="p-5 space-y-4">
        <ToolParams params={tool.params} />
        <div>
          <p className="text-sm text-slate-600 font-medium mb-2">Example prompt:</p>
          <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3">
            <p className="text-sm text-blue-800 italic">
              "{ownText(tool.example, tool.copy?.example ?? tool.example)}"
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function McpToolReference() {
  return (
    <div className="space-y-6">
      <div className="bg-slate-50 border border-slate-200 rounded-lg px-5 py-4">
        <p className="text-sm text-slate-700">
          <strong>Tip:</strong> Use the <InlineCode>scope</InlineCode> parameter to run faster,
          cheaper checks. A <strong>crawlability</strong> scan (technical checks only) completes in
          ~10 seconds. A <strong>content</strong> scan analyzes writing quality. A{' '}
          <strong>full</strong>
          {ownText(
            ' scan does both. Each scope counts as one analysis credit.',
            ' scan does both.',
          )}
        </p>
      </div>
      {MCP_TOOL_DOCS.map((tool) => (
        <ToolCard key={tool.name} tool={tool} />
      ))}
    </div>
  );
}
