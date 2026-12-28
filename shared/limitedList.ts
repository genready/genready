import { z } from 'zod';

/**
 * A list with a limit, for a request body: `limitedList(z.array(item), 20)`.
 *
 * `z.array(item).max(20)` checks every item before it looks at the length, and
 * gives an error for each wrong one. This looks at the length first.
 */
export function limitedList<T extends z.ZodArray<z.ZodTypeAny, z.ArrayCardinality>>(
  list: T,
  max: number,
  message?: string,
) {
  return z
    .unknown()
    .superRefine((value, ctx) => {
      if (Array.isArray(value) && value.length > max)
        ctx.addIssue({
          code: z.ZodIssueCode.too_big,
          type: 'array',
          maximum: max,
          inclusive: true,
          exact: false,
          message,
        });
    })
    .pipe(list);
}
