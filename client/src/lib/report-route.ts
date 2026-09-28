import { splitRoute } from './split-route';

/**
 * The report page as one split route, shared by App.tsx (/report/:jobId) and
 * the dashboard layout (/dashboard/report/:jobId). Importing the page
 * statically in either place would fold it into a shared chunk that the
 * server's preload hints cannot name (server/ssr/assetManifest.ts), and would
 * put the whole report page in the dashboard shell's download.
 */
export const ReportRoute = splitRoute(() => import('@/pages/report'));
