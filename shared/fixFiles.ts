/**
 * The web report's fix files: what the server sends and the client renders.
 * `content` and `notes` are null unless the viewer's plan includes
 * `report.fixArtifacts` (Pro and up) and the file actually changes.
 */
export type FixFileKind = 'robots_txt' | 'llms_txt' | 'jsonld';

export interface FixFileRow {
  kind: FixFileKind;
  filename: string;
  contentType: string;
  changed: boolean;
  /** True when we could not read the site's file, so there is nothing to show. */
  unreadable: boolean;
  needsHumanInput: boolean;
  /** Safe to show anyone: never contains text read from the site. */
  summary: string[];
  notes: string[] | null;
  content: string | null;
}

export interface FixFilesLlms {
  available: boolean;
  /** Why llms.txt is not in `files`: page reports need a site analysis, or the site has no run yet. */
  reason: 'site_analysis' | 'no_run' | null;
  /** The viewer's domain for this site, when they have one. */
  domainId: string | null;
}

export interface FixFilesResponse {
  locked: boolean;
  files: FixFileRow[];
  llms: FixFilesLlms;
}
