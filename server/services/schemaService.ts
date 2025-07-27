import * as cheerio from 'cheerio';

export interface SchemaAnalysisResult {
  schema_types_found: string[];
  structured_data_present: boolean;
  schema_errors: string[];
  detailed_schemas: SchemaMarkup[];
  total_schemas_count: number;
}

export interface SchemaMarkup {
  type: string;
  format: 'json-ld' | 'microdata' | 'rdfa';
  valid: boolean;
  properties: string[];
  errors: string[];
}

export async function analyzeSchemaMarkup(url: string, html: string): Promise<SchemaAnalysisResult> {
  try {
    const $ = cheerio.load(html);
    const schemas: SchemaMarkup[] = [];
    const allErrors: string[] = [];
    const allTypes: string[] = [];

    // Analyze JSON-LD schemas
    const jsonLdSchemas = analyzeJsonLdSchemas($);
    schemas.push(...jsonLdSchemas);

    // Analyze Microdata schemas
    const microdataSchemas = analyzeMicrodataSchemas($);
    schemas.push(...microdataSchemas);

    // Analyze RDFa schemas
    const rdfaSchemas = analyzeRdfaSchemas($);
    schemas.push(...rdfaSchemas);

    // Collect all types and errors
    schemas.forEach(schema => {
      allTypes.push(schema.type);
      allErrors.push(...schema.errors);
    });

    return {
      schema_types_found: Array.from(new Set(allTypes)),
      structured_data_present: schemas.length > 0,
      schema_errors: allErrors,
      detailed_schemas: schemas,
      total_schemas_count: schemas.length,
    };

  } catch (error) {
    console.error('Error in analyzeSchemaMarkup:', error);
    return {
      schema_types_found: [],
      structured_data_present: false,
      schema_errors: [`Analysis error: ${error instanceof Error ? error.message : 'Unknown error'}`],
      detailed_schemas: [],
      total_schemas_count: 0,
    };
  }
}

function analyzeJsonLdSchemas($: cheerio.CheerioAPI): SchemaMarkup[] {
  const schemas: SchemaMarkup[] = [];
  const jsonLdScripts = $('script[type="application/ld+json"]');

  jsonLdScripts.each((_, script) => {
    try {
      const scriptContent = $(script).html() || '{}';
      const parsedData = JSON.parse(scriptContent);

      // Handle both single objects and arrays
      const dataArray = Array.isArray(parsedData) ? parsedData : [parsedData];
      
      // Handle @graph structures
      dataArray.forEach(data => {
        if (data['@graph']) {
          data['@graph'].forEach((item: any) => processJsonLdItem(item, schemas));
        } else {
          processJsonLdItem(data, schemas);
        }
      });

    } catch (error) {
      schemas.push({
        type: 'Unknown',
        format: 'json-ld',
        valid: false,
        properties: [],
        errors: [`JSON parsing error: ${error instanceof Error ? error.message : 'Unknown error'}`]
      });
    }
  });

  return schemas;
}

function processJsonLdItem(item: any, schemas: SchemaMarkup[]): void {
  if (item['@type']) {
    const type = Array.isArray(item['@type']) ? item['@type'][0] : item['@type'];
    const properties = Object.keys(item).filter(key => !key.startsWith('@'));
    
    schemas.push({
      type: type,
      format: 'json-ld',
      valid: true,
      properties: properties,
      errors: []
    });
  }
}

function analyzeMicrodataSchemas($: cheerio.CheerioAPI): SchemaMarkup[] {
  const schemas: SchemaMarkup[] = [];
  const itemscopeElements = $('[itemscope]');

  itemscopeElements.each((_, element) => {
    const $element = $(element);
    const itemtype = $element.attr('itemtype');
    
    if (itemtype) {
      const type = itemtype.split('/').pop() || itemtype;
      const properties = $element.find('[itemprop]').map((_, prop) => $(prop).attr('itemprop')).get();
      
      schemas.push({
        type: type,
        format: 'microdata',
        valid: true,
        properties: Array.from(new Set(properties)),
        errors: []
      });
    }
  });

  return schemas;
}

function analyzeRdfaSchemas($: cheerio.CheerioAPI): SchemaMarkup[] {
  const schemas: SchemaMarkup[] = [];
  const typeofElements = $('[typeof]');

  typeofElements.each((_, element) => {
    const $element = $(element);
    const typeofAttr = $element.attr('typeof');
    
    if (typeofAttr) {
      const type = typeofAttr.split(':').pop() || typeofAttr;
      const properties = $element.find('[property]').map((_, prop) => $(prop).attr('property')).get();
      
      schemas.push({
        type: type,
        format: 'rdfa',
        valid: true,
        properties: Array.from(new Set(properties)),
        errors: []
      });
    }
  });

  return schemas;
}