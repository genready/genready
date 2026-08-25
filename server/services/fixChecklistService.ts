/**
 * Server-side fix checklist generation.
 *
 * Thin re-export of the consolidated shared implementation. Kept as its own
 * module (rather than having callers import @shared/fixChecklist directly)
 * so domainIssuesAggregator.ts and apiResponseTransformer.ts don't need to
 * change their import paths.
 */
export {
  generateFixChecklist,
  type ChecklistItem,
  type FixChecklistScope,
} from '@shared/fixChecklist';
