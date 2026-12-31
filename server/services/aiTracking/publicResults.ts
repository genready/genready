/** The tracking results for API v1 and the MCP tool. Pure: the callers read the views. */
import { AI_ENGINES, type AiEngine } from '../../../shared/aiTracking';
import type {
  AiVisibilityOverview,
  ProfileView,
  PromptRow,
  VisibilityPrompt,
  VisibilityResults,
} from '../../../shared/aiVisibilityTypes';

/** The order of statusLine in client/src/lib/ai-visibility.ts. */
function waitingForOf(
  { state, startLimit, capacity }: AiVisibilityOverview,
  verified: boolean,
): VisibilityResults['waitingFor'] {
  if (state === 'not_set_up') return null;
  if (!verified) return 'verification';
  if (state === 'draft') return startLimit ? 'start_limit' : 'start';
  return capacity === 'delayed' ? 'delayed' : null;
}

function toPrompt({ text, group, branded, latest }: PromptRow): VisibilityPrompt {
  const resultOn = (engine: AiEngine) => {
    const run = latest[engine];
    if (!run || run.result === 'pending') return null;
    return { date: run.runDate, result: run.result };
  };
  return {
    text,
    group,
    branded,
    latest: Object.fromEntries(
      AI_ENGINES.map((engine) => [engine, resultOn(engine)]),
    ) as VisibilityPrompt['latest'],
  };
}

/** Each field by name: a new field of the dashboard does not reach the public API by itself. */
export function toVisibilityResults(
  overview: AiVisibilityOverview,
  profile: ProfileView,
  verified: boolean,
): VisibilityResults {
  return {
    state: overview.state,
    nextCheck: overview.nextCheck,
    waitingFor: waitingForOf(overview, verified),
    latestWeek: overview.latestWeek,
    series: overview.series,
    topSources: overview.topSources,
    fixes: overview.markers.map(({ date, fixes }) => ({
      date,
      ruleIds: [...new Set(fixes.map((fix) => fix.ruleId))],
    })),
    promptChanges: overview.promptChanges,
    // The prompts of a draft that nobody reviewed are suggestions.
    prompts: overview.state === 'not_set_up' ? [] : profile.prompts.map(toPrompt),
  };
}
