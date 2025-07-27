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
  const $ = cheerio.load(html);
  const schemas: SchemaMarkup[] = [];
  const allErrors: string[] = [];
  const allTypes: string[] = [];

  // Analyze JSON-LD schemas
  const jsonLdSchemas = await analyzeJsonLdSchemas($);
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

  // Validate with Google's structured data testing if possible
  const validationResults = await validateWithGoogleTool(url);
  if (validationResults) {
    // Merge validation results
    validationResults.errors.forEach(error => {
      if (!allErrors.includes(error)) {
        allErrors.push(error);
      }
    });
    
    validationResults.schemas.forEach(validatedSchema => {
      if (!allTypes.includes(validatedSchema)) {
        allTypes.push(validatedSchema);
      }
    });
  }

  return {
    schema_types_found: Array.from(new Set(allTypes)),
    structured_data_present: schemas.length > 0 || allTypes.length > 0,
    schema_errors: allErrors,
    detailed_schemas: schemas,
    total_schemas_count: schemas.length,
  };
}

async function analyzeJsonLdSchemas($: cheerio.CheerioAPI): Promise<SchemaMarkup[]> {
  const schemas: SchemaMarkup[] = [];
  const jsonLdScripts = $('script[type="application/ld+json"]');

  jsonLdScripts.each((_, script) => {
    try {
      const scriptContent = $(script).html() || '{}';
      const schemaData = JSON.parse(scriptContent);
      
      // Handle both single schemas and arrays
      const schemasArray = Array.isArray(schemaData) ? schemaData : [schemaData];
      
      schemasArray.forEach(schema => {
        if (schema && typeof schema === 'object') {
          const schemaMarkup = analyzeJsonLdSchema(schema);
          if (schemaMarkup) {
            schemas.push(schemaMarkup);
          }
        }
      });
    } catch (error) {
      schemas.push({
        type: 'Unknown',
        format: 'json-ld',
        valid: false,
        properties: [],
        errors: [`Invalid JSON-LD syntax: ${error instanceof Error ? error.message : 'Parse error'}`],
      });
    }
  });

  return schemas;
}

function analyzeJsonLdSchema(schema: any): SchemaMarkup | null {
  if (!schema['@type'] && !schema.type) {
    return null;
  }

  const type = schema['@type'] || schema.type;
  const typeString = Array.isArray(type) ? type.join(', ') : String(type);
  
  // Extract properties
  const properties = Object.keys(schema).filter(key => 
    !key.startsWith('@') && key !== 'type'
  );

  // Basic validation
  const errors: string[] = [];
  if (!schema['@context'] && !schema.context) {
    errors.push('Missing @context property');
  }
  
  // Check for required properties based on schema type
  const requiredProps = getRequiredPropertiesForType(typeString);
  requiredProps.forEach(prop => {
    if (!schema[prop]) {
      errors.push(`Missing required property: ${prop}`);
    }
  });

  return {
    type: typeString.replace('https://schema.org/', '').replace('http://schema.org/', ''),
    format: 'json-ld',
    valid: errors.length === 0,
    properties,
    errors,
  };
}

function analyzeMicrodataSchemas($: cheerio.CheerioAPI): SchemaMarkup[] {
  const schemas: SchemaMarkup[] = [];
  const microdataItems = $('[itemscope][itemtype]');

  microdataItems.each((_, item) => {
    const itemtype = $(item).attr('itemtype');
    if (itemtype) {
      const properties: string[] = [];
      const errors: string[] = [];

      // Find all itemprops within this itemscope
      $(item).find('[itemprop]').each((_, prop) => {
        const propName = $(prop).attr('itemprop');
        if (propName && !properties.includes(propName)) {
          properties.push(propName);
        }
      });

      const schemaType = itemtype.replace('https://schema.org/', '').replace('http://schema.org/', '');
      
      // Basic validation
      if (properties.length === 0) {
        errors.push('No itemprops found within itemscope');
      }

      schemas.push({
        type: schemaType,
        format: 'microdata',
        valid: errors.length === 0,
        properties,
        errors,
      });
    }
  });

  return schemas;
}

function analyzeRdfaSchemas($: cheerio.CheerioAPI): SchemaMarkup[] {
  const schemas: SchemaMarkup[] = [];
  const rdfaItems = $('[typeof]');

  rdfaItems.each((_, item) => {
    const typeofValue = $(item).attr('typeof');
    if (typeofValue && typeofValue.includes('schema.org')) {
      const properties: string[] = [];
      const errors: string[] = [];

      // Find all properties within this RDFa item
      $(item).find('[property]').each((_, prop) => {
        const propName = $(prop).attr('property');
        if (propName && !properties.includes(propName)) {
          properties.push(propName);
        }
      });

      const schemaType = typeofValue.replace('https://schema.org/', '').replace('http://schema.org/', '');

      schemas.push({
        type: schemaType,
        format: 'rdfa',
        valid: errors.length === 0,
        properties,
        errors,
      });
    }
  });

  return schemas;
}

async function validateWithGoogleTool(url: string): Promise<{schemas: string[], errors: string[]} | null> {
  try {
    // Note: Google's Rich Results Test API is not publicly available
    // This would require using the Google Search Console API or similar
    // For now, we'll implement a basic validation approach
    
    // In a real implementation, you would:
    // 1. Use Google's Structured Data Testing Tool API (if available)
    // 2. Or use schema.org validation libraries
    // 3. Or implement more comprehensive validation rules
    
    return null;
  } catch (error) {
    console.error('Error validating with Google tool:', error);
    return null;
  }
}

function getRequiredPropertiesForType(schemaType: string): string[] {
  const type = schemaType.toLowerCase();
  
  // Common required properties for different schema types
  const requiredProps: { [key: string]: string[] } = {
    'article': ['headline', 'author'],
    'blogposting': ['headline', 'author'],
    'newsarticle': ['headline', 'author', 'datePublished'],
    'product': ['name'],
    'recipe': ['name', 'recipeIngredient', 'recipeInstructions'],
    'event': ['name', 'startDate'],
    'organization': ['name'],
    'person': ['name'],
    'localbusiness': ['name', 'address'],
    'breadcrumblist': ['itemListElement'],
    'faqpage': ['mainEntity'],
    'jobposting': ['title', 'description', 'hiringOrganization'],
  };

  return requiredProps[type] || [];
}

// Enhanced schema validation with common patterns
export function validateSchemaStructure(schema: any, schemaType: string): string[] {
  const errors: string[] = [];
  const type = schemaType.toLowerCase();

  // Common validation rules
  if (type === 'article' || type === 'blogposting' || type === 'newsarticle') {
    if (!schema.headline || typeof schema.headline !== 'string') {
      errors.push('Article must have a valid headline');
    }
    if (!schema.author) {
      errors.push('Article must have an author');
    }
    if (schema.datePublished && !isValidDate(schema.datePublished)) {
      errors.push('Invalid datePublished format');
    }
  }

  if (type === 'product') {
    if (!schema.name) {
      errors.push('Product must have a name');
    }
    if (schema.offers && !schema.offers.price && !schema.offers.priceRange) {
      errors.push('Product offers should include price information');
    }
  }

  if (type === 'organization' || type === 'localbusiness') {
    if (!schema.name) {
      errors.push('Organization must have a name');
    }
    if (type === 'localbusiness' && !schema.address) {
      errors.push('Local business must have an address');
    }
  }

  return errors;
}

function isValidDate(dateString: string): boolean {
  const date = new Date(dateString);
  return !isNaN(date.getTime());
}