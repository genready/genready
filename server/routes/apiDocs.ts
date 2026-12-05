import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { generateOpenAPIDocument } from '../openapi/generator';

const router = Router();

// Generate the spec from Zod schemas at startup (cached)
let cachedSpec: ReturnType<typeof generateOpenAPIDocument> | null = null;

function getSpec() {
  if (!cachedSpec) {
    cachedSpec = generateOpenAPIDocument();
  }
  return cachedSpec;
}

// Serve Swagger UI with the auto-generated spec
router.use(
  '/',
  swaggerUi.serve,
  swaggerUi.setup(null, {
    customSiteTitle: 'GenReady API Documentation',
    customCss: '.swagger-ui .topbar { display: none }',
    swaggerOptions: {
      // false: a key typed here stayed in localStorage after logout (audit run-3).
      persistAuthorization: false,
      spec: getSpec(),
    },
  }),
);

export default router;
