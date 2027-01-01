// Type declarations for packages used at runtime but not installed as dependencies
// (they may be optional/lazy-loaded or installed separately in production)

declare module '@asteasolutions/zod-to-openapi' {
  import { ZodTypeAny } from 'zod';

  export class OpenAPIRegistry {
    register(name: string, schema: ZodTypeAny): void;
    registerComponent(type: string, name: string, schema: any): any;
    registerPath(path: any): void;
    registerWebhook(webhook: any): void;
    registerParameter(name: string, schema: any): any;
    readonly definitions: any[];
  }

  export class OpenApiGeneratorV31 {
    constructor(definitions: any[] | OpenAPIRegistry);
    generateDocument(config: any): any;
  }

  export function extendZodWithOpenApi(zod: any): void;
}

// The MCP SDK ships real types, but checking this repo's zod 3.24 schemas
// against the zod types bundled inside the SDK exhausts tsc's heap. These
// narrow declarations cover what server/mcp uses; server/tests/mcp*.test.ts
// exercise the real SDK at runtime.
declare module '@modelcontextprotocol/sdk/server/mcp.js' {
  export interface ToolAnnotations {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  }

  export interface ToolConfig {
    title?: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
    outputSchema?: Record<string, unknown>;
    annotations?: ToolAnnotations;
  }

  export interface ToolResult {
    content: Array<{ type: 'text'; text: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  }

  export interface PromptConfig {
    title?: string;
    description?: string;
    argsSchema?: Record<string, unknown>;
  }

  export interface PromptResult {
    messages: Array<{
      role: 'user' | 'assistant';
      content: { type: 'text'; text: string };
    }>;
  }

  export class McpServer {
    constructor(info: { name: string; version: string }, options?: { instructions?: string });
    registerTool(
      name: string,
      config: ToolConfig,
      cb: (args: any, extra: any) => ToolResult | Promise<ToolResult>,
    ): unknown;
    registerPrompt(
      name: string,
      config: PromptConfig,
      cb: (args: any, extra: any) => PromptResult | Promise<PromptResult>,
    ): unknown;
    connect(transport: unknown): Promise<void>;
    close(): Promise<void>;
  }
}

declare module '@modelcontextprotocol/sdk/server/sse.js' {
  import { Response } from 'express';

  export class SSEServerTransport {
    sessionId: string;
    onclose?: () => void;
    constructor(messagesPath: string, res: Response);
    handlePostMessage(req: any, res: any, parsedBody?: unknown): Promise<void>;
    close(): Promise<void>;
  }
}

declare module 'swagger-ui-express' {
  import { RequestHandler } from 'express';

  const serve: RequestHandler[];
  function setup(spec: any, opts?: any): RequestHandler;

  export { serve, setup };
  export default { serve, setup };
}
