// Augment Zod types with .openapi() method added by extendZodWithOpenApi
import 'zod';

declare module 'zod' {
  interface ZodType {
    openapi(metadata: string | Record<string, any>): this;
  }
}
