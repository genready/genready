// Type declarations for packages used at runtime but not installed as dependencies
// (they may be optional/lazy-loaded or installed separately in production)

declare module '@asteasolutions/zod-to-openapi' {
  import { ZodTypeAny } from 'zod';
  
  export class OpenAPIRegistry {
    register(name: string, schema: ZodTypeAny): void;
    registerComponent(type: string, name: string, schema: any): any;
    registerPath(path: any): void;
    registerParameter(name: string, schema: any): any;
    readonly definitions: any[];
  }
  
  export class OpenApiGeneratorV31 {
    constructor(definitions: any[] | OpenAPIRegistry);
    generateDocument(config: any): any;
  }
  
  export function extendZodWithOpenApi(zod: any): void;
}

declare module '@modelcontextprotocol/sdk/server/mcp.js' {
  export class McpServer {
    constructor(config: any);
    tool(name: string, description: string, schema: any, handler: any): void;
    connect(transport: any): Promise<void>;
  }
}

declare module '@modelcontextprotocol/sdk/server/sse.js' {
  import { Response } from 'express';
  
  export class SSEServerTransport {
    sessionId: string;
    onclose?: () => void;
    constructor(messagesPath: string, res: Response);
    handlePostMessage(req: any, res: any): Promise<void>;
  }
}

declare module 'swagger-ui-express' {
  import { RequestHandler } from 'express';
  
  const serve: RequestHandler[];
  function setup(spec: any, opts?: any): RequestHandler;
  
  export { serve, setup };
  export default { serve, setup };
}
