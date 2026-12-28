import { z } from 'zod';

/** The body of POST /api/v1/analyze. */
export const analyzeBodySchema = z
  .object({
    url: z.string().min(1, 'URL is required'),
    scope: z.enum(['full', 'content', 'crawlability']).default('full'),
    options: z.object({ waitForCompletion: z.boolean().optional() }).default({}),
    // Not documented: version 1 of the GitHub Action sends it here, and it must
    // work without an update. A wrong type counts as absent.
    waitForCompletion: z.boolean().optional().catch(undefined),
  })
  .transform(({ options, waitForCompletion, ...body }) => ({
    ...body,
    waitForCompletion: options.waitForCompletion ?? waitForCompletion ?? false,
  }));
