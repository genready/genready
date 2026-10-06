import * as cheerio from 'cheerio';
import {
  getExpectedSchemaTypesForPageType,
  checkSchemaPageTypeMatch,
  RecommendationPriority,
} from './googleRichResultRequirements';
import { PageType, PageTypeDetectionResult } from './pageTypeDetection';

export type { PageType };

export interface SchemaScoreBreakdown {
  syntaxScore: number;
  typeMatchScore: number;
  completenessScore: number;
  highValueFeaturesScore: number;
  entityLinkingScore: number;
  richResultEligibilityScore: number;
  penalties: {
    mismatchPenalty: number;
    criticalMissingPenalty: number;
  };
  totalScore: number;
}

export interface SchemaRecommendation {
  priority: RecommendationPriority;
  category:
    | 'missing_required'
    | 'missing_recommended'
    | 'rich_result'
    | 'entity_linking'
    | 'type_mismatch'
    | 'syntax_error'
    | 'high_value';
  field?: string;
  message: string;
  example?: string;
  impact: string;
}

export interface DetectedSchema {
  type: string;
  format: 'json-ld' | 'microdata' | 'rdfa';
  isValidSyntax: boolean;
  matchesPageType: boolean;
  isMismatchedType: boolean;
  properties: string[];
  missingRequired: string[];
  missingRecommended: string[];
  hasEntityLinking: boolean;
  entityLinkingDetails: {
    hasId: boolean;
    hasSameAs: boolean;
    hasNestedEntities: boolean;
  };
  schemaScore: number;
  errors: string[];
  warnings: string[];
}

export interface EnhancedSchemaAnalysis {
  likelyPageType: PageType;
  pageTypeConfidence: number;
  pageTypeReasoning: string;
  detectedSchemas: DetectedSchema[];
  overallScore: number;
  scoreBreakdown: SchemaScoreBreakdown;
  recommendations: SchemaRecommendation[];
  summary: string;
  richResultEligibility: {
    eligible: boolean;
    eligibleTypes: string[];
    missingForEligibility: string[];
  };
}

export interface SchemaAnalysisResult {
  schema_types_found: string[];
  structured_data_present: boolean;
  schema_errors: string[];
  schema_warnings: string[];
  detailed_schemas: SchemaMarkup[];
  total_schemas_count: number;
  average_validation_score: number;
  validation_summary: string;
}

export interface SchemaMarkup {
  type: string;
  format: 'json-ld' | 'microdata' | 'rdfa';
  valid: boolean;
  properties: string[];
  errors: string[];
  warnings: string[];
  requiredPropertiesMissing: string[];
  validationScore: number; // 0-100 score based on completeness
  formatScore: number; // Bonus points for using JSON-LD
}

export async function analyzeSchemaMarkup(
  url: string,
  html: string,
): Promise<SchemaAnalysisResult> {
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

    // Collect all types, errors, and warnings
    const allWarnings: string[] = [];
    schemas.forEach((schema) => {
      allTypes.push(schema.type);
      allErrors.push(...schema.errors);
      allWarnings.push(...schema.warnings);
    });

    // Calculate average validation score including format bonus
    const averageScore =
      schemas.length > 0
        ? Math.round(
            schemas.reduce((sum, schema) => sum + schema.validationScore + schema.formatScore, 0) /
              schemas.length,
          )
        : 0;

    // Generate validation summary
    const validationSummary = generateValidationSummary(schemas, averageScore);

    return {
      schema_types_found: Array.from(new Set(allTypes)),
      structured_data_present: schemas.length > 0,
      schema_errors: allErrors,
      schema_warnings: allWarnings,
      detailed_schemas: schemas,
      total_schemas_count: schemas.length,
      average_validation_score: averageScore,
      validation_summary: validationSummary,
    };
  } catch (error) {
    console.error('Error in analyzeSchemaMarkup:', error);
    return {
      schema_types_found: [],
      structured_data_present: false,
      schema_errors: ['Schema analysis encountered an error'],
      schema_warnings: [],
      detailed_schemas: [],
      total_schemas_count: 0,
      average_validation_score: 0,
      validation_summary: 'Analysis failed due to an error',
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
      dataArray.forEach((data) => {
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
        errors: ['Invalid JSON-LD structured data'],
        warnings: [],
        requiredPropertiesMissing: [],
        validationScore: 0,
        formatScore: 0,
      });
    }
  });

  return schemas;
}

function processJsonLdItem(item: any, schemas: SchemaMarkup[]): void {
  if (item['@type']) {
    const type = Array.isArray(item['@type']) ? item['@type'][0] : item['@type'];
    const properties = Object.keys(item).filter((key) => !key.startsWith('@'));

    // Validate the schema item
    const validation = validateSchemaItem(type, item, 'json-ld');

    schemas.push({
      type: type,
      format: 'json-ld',
      valid: validation.errors.length === 0,
      properties: properties,
      errors: validation.errors,
      warnings: validation.warnings,
      requiredPropertiesMissing: validation.requiredPropertiesMissing,
      validationScore: validation.score,
      formatScore: validation.formatScore,
    });
  }
}

// Schema validation rules for common schema types
const SCHEMA_VALIDATION_RULES: Record<
  string,
  {
    required: string[];
    recommended: string[];
    propertyTypes: Record<string, string>;
  }
> = {
  // `required` means the markup is wrong without it, and produces an error
  // that marks the schema invalid — which drops the JSON-LD submetric from 10
  // to 4. `recommended` means Google would like to see it, and produces a
  // warning. Google's Article documentation lists author, datePublished and
  // dateModified as *recommended*; validating them as required reported every
  // evergreen guide and every staff-bylined piece as structurally broken.
  Article: {
    required: ['headline'],
    recommended: ['author', 'datePublished', 'dateModified', 'description', 'image', 'publisher'],
    propertyTypes: {
      headline: 'string',
      // An array is the documented shape for a co-authored piece.
      author: 'object|string|array',
      datePublished: 'string',
      dateModified: 'string',
      description: 'string',
      image: 'object|string|array',
      publisher: 'object',
    },
  },
  WebPage: {
    required: ['name'],
    recommended: ['description', 'url', 'breadcrumb'],
    propertyTypes: {
      name: 'string',
      description: 'string',
      url: 'string',
      breadcrumb: 'object|array',
    },
  },
  Organization: {
    required: ['name'],
    recommended: ['url', 'logo', 'contactPoint', 'address'],
    propertyTypes: {
      name: 'string',
      url: 'string',
      logo: 'object|string',
      contactPoint: 'object|array',
      address: 'object|string',
    },
  },
  Person: {
    required: ['name'],
    recommended: ['jobTitle', 'worksFor', 'url'],
    propertyTypes: {
      name: 'string',
      jobTitle: 'string',
      worksFor: 'object|string',
      url: 'string',
    },
  },
  Product: {
    required: ['name'],
    recommended: ['description', 'image', 'brand', 'offers'],
    propertyTypes: {
      name: 'string',
      description: 'string',
      image: 'object|string|array',
      brand: 'object|string',
      offers: 'object|array',
    },
  },
  // Google's review-snippet documentation requires itemReviewed, reviewRating
  // and author. reviewBody is recommended: a star rating with no prose is a
  // complete review, and was being reported as invalid markup.
  Review: {
    required: ['itemReviewed', 'reviewRating', 'author'],
    recommended: ['reviewBody', 'datePublished'],
    propertyTypes: {
      reviewBody: 'string',
      author: 'object|string|array',
      itemReviewed: 'object|string',
      reviewRating: 'object',
      datePublished: 'string',
    },
  },
  FAQPage: {
    required: ['mainEntity'],
    recommended: ['name', 'description'],
    propertyTypes: {
      mainEntity: 'array|object',
      name: 'string',
      description: 'string',
    },
  },
  BreadcrumbList: {
    required: ['itemListElement'],
    recommended: [],
    propertyTypes: {
      itemListElement: 'array',
    },
  },
};

function validateSchemaItem(
  type: string,
  item: any,
  format: 'json-ld' | 'microdata' | 'rdfa' = 'json-ld',
): {
  errors: string[];
  warnings: string[];
  requiredPropertiesMissing: string[];
  score: number;
  formatScore: number;
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  const requiredPropertiesMissing: string[] = [];

  const rules = SCHEMA_VALIDATION_RULES[type];
  if (!rules) {
    warnings.push(`No validation rules available for schema type: ${type}`);
    return {
      errors,
      warnings,
      requiredPropertiesMissing,
      score: 70,
      formatScore: getFormatScore(format),
    };
  }

  // Present, not truthy. `"ratingValue": 0` and `"position": 0` are real
  // values; a truthiness test reported them as absent.
  const isPresent = (prop: string): boolean => {
    const value = item?.[prop];
    if (value === undefined || value === null) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    return true;
  };

  // Check required properties
  for (const requiredProp of rules.required) {
    if (!isPresent(requiredProp)) {
      requiredPropertiesMissing.push(requiredProp);
      errors.push(`Missing required property: ${requiredProp}`);
    }
  }

  // Check recommended properties
  for (const recommendedProp of rules.recommended) {
    if (!isPresent(recommendedProp)) {
      warnings.push(`Missing recommended property: ${recommendedProp}`);
    }
  }

  // Validate property types
  for (const [propName, expectedType] of Object.entries(rules.propertyTypes)) {
    if (isPresent(propName)) {
      const actualType = Array.isArray(item[propName]) ? 'array' : typeof item[propName];
      const allowedTypes = expectedType.split('|');

      if (!allowedTypes.includes(actualType)) {
        errors.push(
          `Property '${propName}' should be of type ${expectedType}, but got ${actualType}`,
        );
      }

      // Additional validation for specific properties
      if (propName.includes('date') || propName.includes('Date')) {
        if (typeof item[propName] === 'string' && !isValidDate(item[propName])) {
          errors.push(`Property '${propName}' contains invalid date format`);
        }
      }

      if (propName === 'url' && typeof item[propName] === 'string') {
        if (!isValidUrl(item[propName])) {
          errors.push(`Property '${propName}' contains invalid URL format`);
        }
      }
    }
  }

  // Calculate validation score
  const totalProperties = rules.required.length + rules.recommended.length;
  const presentRequired = rules.required.filter((prop) => item[prop]).length;
  const presentRecommended = rules.recommended.filter((prop) => item[prop]).length;

  // Score calculation: Required properties are worth 70%, recommended are worth 30%
  const requiredScore = totalProperties > 0 ? (presentRequired / rules.required.length) * 70 : 70;
  const recommendedScore =
    rules.recommended.length > 0 ? (presentRecommended / rules.recommended.length) * 30 : 30;
  const score = Math.round(requiredScore + recommendedScore);

  return {
    errors,
    warnings,
    requiredPropertiesMissing,
    score,
    formatScore: getFormatScore(format),
  };
}

// Calculate format score - JSON-LD gets highest score
function getFormatScore(format: 'json-ld' | 'microdata' | 'rdfa'): number {
  switch (format) {
    case 'json-ld':
      return 10; // Best format, easiest to parse
    case 'microdata':
      return 7; // Good but embedded in HTML
    case 'rdfa':
      return 5; // Less common, harder to parse
    default:
      return 0;
  }
}

function isValidDate(dateString: string): boolean {
  // Check for ISO 8601 format or other common date formats
  const isoRegex = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{3})?Z?)?$/;
  return isoRegex.test(dateString) || !isNaN(Date.parse(dateString));
}

function isValidUrl(urlString: string): boolean {
  try {
    new URL(urlString);
    return true;
  } catch {
    return false;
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
      const properties = $element
        .find('[itemprop]')
        .map((_, prop) => $(prop).attr('itemprop'))
        .get();
      const uniqueProperties = Array.from(new Set(properties));

      // Build a simplified object for validation
      const microdataItem: any = { '@type': type };
      $element.find('[itemprop]').each((_, prop) => {
        const $prop = $(prop);
        const propName = $prop.attr('itemprop');
        if (propName) {
          microdataItem[propName] =
            $prop.text() || $prop.attr('content') || $prop.attr('href') || true;
        }
      });

      const validation = validateSchemaItem(type, microdataItem, 'microdata');

      schemas.push({
        type: type,
        format: 'microdata',
        valid: validation.errors.length === 0,
        properties: uniqueProperties,
        errors: validation.errors,
        warnings: validation.warnings,
        requiredPropertiesMissing: validation.requiredPropertiesMissing,
        validationScore: validation.score,
        formatScore: validation.formatScore,
      });
    }
  });

  return schemas;
}

/**
 * The schema.org type an RDFa `typeof` names, or null when it names another
 * vocabulary. MediaWiki marks up templates as typeof="mw:Transclusion", and
 * those were reported as schema types ("Found: Article, Transclusion, ...").
 * Accepted: schema:Type, a full schema.org URL, or a bare Type under a
 * schema.org `vocab`.
 */
function schemaOrgTypeOf($: cheerio.CheerioAPI, element: any, typeofAttr: string): string | null {
  const underSchemaVocab = /schema\.org/i.test($(element).closest('[vocab]').attr('vocab') ?? '');
  for (const token of typeofAttr.trim().split(/\s+/)) {
    const url = token.match(/^https?:\/\/schema\.org\/([A-Za-z]+)$/);
    if (url) return url[1];
    const prefixed = token.match(/^schema:([A-Za-z]+)$/);
    if (prefixed) return prefixed[1];
    if (!token.includes(':') && /^[A-Z][A-Za-z]+$/.test(token) && underSchemaVocab) return token;
  }
  return null;
}

function analyzeRdfaSchemas($: cheerio.CheerioAPI): SchemaMarkup[] {
  const schemas: SchemaMarkup[] = [];
  const typeofElements = $('[typeof]');

  typeofElements.each((_, element) => {
    const $element = $(element);
    const typeofAttr = $element.attr('typeof');

    const type = typeofAttr ? schemaOrgTypeOf($, element, typeofAttr) : null;
    if (type) {
      const properties = $element
        .find('[property]')
        .map((_, prop) => $(prop).attr('property'))
        .get();
      const uniqueProperties = Array.from(new Set(properties));

      // Build a simplified object for validation
      const rdfaItem: any = { '@type': type };
      $element.find('[property]').each((_, prop) => {
        const $prop = $(prop);
        const propName = $prop.attr('property');
        if (propName) {
          rdfaItem[propName] = $prop.text() || $prop.attr('content') || $prop.attr('href') || true;
        }
      });

      const validation = validateSchemaItem(type, rdfaItem, 'rdfa');

      schemas.push({
        type: type,
        format: 'rdfa',
        valid: validation.errors.length === 0,
        properties: uniqueProperties,
        errors: validation.errors,
        warnings: validation.warnings,
        requiredPropertiesMissing: validation.requiredPropertiesMissing,
        validationScore: validation.score,
        formatScore: validation.formatScore,
      });
    }
  });

  return schemas;
}

function generateValidationSummary(schemas: SchemaMarkup[], averageScore: number): string {
  if (schemas.length === 0) {
    return 'No schema markup found';
  }

  const validSchemas = schemas.filter((s) => s.valid).length;
  const invalidSchemas = schemas.length - validSchemas;

  if (averageScore >= 90) {
    return `Excellent schema implementation with ${validSchemas} valid schema(s)`;
  } else if (averageScore >= 70) {
    return `Good schema implementation with room for improvement. ${validSchemas} valid, ${invalidSchemas} with issues`;
  } else if (averageScore >= 50) {
    return `Schema markup present but needs improvement. ${invalidSchemas} schema(s) have validation issues`;
  } else {
    return `Schema markup needs significant improvement. Multiple validation errors found`;
  }
}

export interface EnhancedSchemaAnalysisResult extends EnhancedSchemaAnalysis {}

export async function performEnhancedSchemaAnalysis(
  url: string,
  html: string,
  textContent?: string,
  useAI: boolean = true,
): Promise<EnhancedSchemaAnalysisResult> {
  const { detectPageType, detectPageTypeHeuristic, preferDeclaredMainType } =
    await import('./pageTypeDetection');
  const { calculateSchemaScore, generateRecommendations, generateSummary } =
    await import('./schemaScoring');

  const $ = cheerio.load(html);

  let pageTypeResult: PageTypeDetectionResult;

  if (useAI) {
    try {
      const aiResult = await detectPageType(html, url, textContent);
      pageTypeResult = {
        likelyPageType: aiResult.likelyPageType as PageType,
        confidence: aiResult.confidence,
        reasoning: aiResult.reasoning,
        alternativeTypes: aiResult.alternativeTypes?.map((alt: any) => ({
          type: alt.type as PageType,
          confidence: alt.confidence,
        })),
        signals: aiResult.signals,
      };
    } catch (error) {
      console.warn('AI page type detection failed, falling back to heuristics:', error);
      const heuristicResult = detectPageTypeHeuristic(html, url);
      pageTypeResult = {
        likelyPageType: heuristicResult.likelyPageType as PageType,
        confidence: heuristicResult.confidence,
        reasoning: heuristicResult.reasoning,
        alternativeTypes: heuristicResult.alternativeTypes?.map((alt: any) => ({
          type: alt.type as PageType,
          confidence: alt.confidence,
        })),
        signals: heuristicResult.signals,
      };
    }
  } else {
    const heuristicResult = detectPageTypeHeuristic(html, url);
    pageTypeResult = {
      likelyPageType: heuristicResult.likelyPageType as PageType,
      confidence: heuristicResult.confidence,
      reasoning: heuristicResult.reasoning,
      alternativeTypes: heuristicResult.alternativeTypes?.map((alt: any) => ({
        type: alt.type as PageType,
        confidence: alt.confidence,
      })),
      signals: heuristicResult.signals,
    };
  }

  const jsonLdData = extractJsonLdData($);
  const microdataData = extractMicrodataData($);
  const rdfaData = extractRdfaData($);

  const allSchemaData = [...jsonLdData, ...microdataData, ...rdfaData];
  pageTypeResult = preferDeclaredMainType(
    pageTypeResult,
    allSchemaData.map((d) => d.type),
  );

  const detectedSchemas: DetectedSchema[] = [];
  let totalScore = 0;
  const aggregatedBreakdown: SchemaScoreBreakdown = {
    syntaxScore: 0,
    typeMatchScore: 0,
    completenessScore: 0,
    highValueFeaturesScore: 0,
    entityLinkingScore: 0,
    richResultEligibilityScore: 0,
    penalties: { mismatchPenalty: 0, criticalMissingPenalty: 0 },
    totalScore: 0,
  };

  for (const schemaItem of allSchemaData) {
    const { score, detailedAnalysis } = calculateSchemaScore(
      schemaItem.type,
      schemaItem.data,
      pageTypeResult.likelyPageType,
      schemaItem.isValidSyntax,
    );

    detailedAnalysis.format = schemaItem.format;
    detectedSchemas.push(detailedAnalysis);

    aggregatedBreakdown.syntaxScore += score.syntaxScore;
    aggregatedBreakdown.typeMatchScore += score.typeMatchScore;
    aggregatedBreakdown.completenessScore += score.completenessScore;
    aggregatedBreakdown.highValueFeaturesScore += score.highValueFeaturesScore;
    aggregatedBreakdown.entityLinkingScore += score.entityLinkingScore;
    aggregatedBreakdown.richResultEligibilityScore += score.richResultEligibilityScore;
    aggregatedBreakdown.penalties.mismatchPenalty += score.penalties.mismatchPenalty;
    aggregatedBreakdown.penalties.criticalMissingPenalty += score.penalties.criticalMissingPenalty;
    totalScore += score.totalScore;
  }

  if (detectedSchemas.length > 0) {
    const count = detectedSchemas.length;
    aggregatedBreakdown.syntaxScore = Math.round(aggregatedBreakdown.syntaxScore / count);
    aggregatedBreakdown.typeMatchScore = Math.round(aggregatedBreakdown.typeMatchScore / count);
    aggregatedBreakdown.completenessScore = Math.round(
      aggregatedBreakdown.completenessScore / count,
    );
    aggregatedBreakdown.highValueFeaturesScore = Math.round(
      aggregatedBreakdown.highValueFeaturesScore / count,
    );
    aggregatedBreakdown.entityLinkingScore = Math.round(
      aggregatedBreakdown.entityLinkingScore / count,
    );
    aggregatedBreakdown.richResultEligibilityScore = Math.round(
      aggregatedBreakdown.richResultEligibilityScore / count,
    );
    aggregatedBreakdown.penalties.mismatchPenalty = Math.round(
      aggregatedBreakdown.penalties.mismatchPenalty / count,
    );
    aggregatedBreakdown.penalties.criticalMissingPenalty = Math.round(
      aggregatedBreakdown.penalties.criticalMissingPenalty / count,
    );
    aggregatedBreakdown.totalScore = Math.round(totalScore / count);
  }

  const recommendations = generateRecommendations(detectedSchemas, pageTypeResult.likelyPageType);

  const eligibleTypes = detectedSchemas
    .filter((s) => s.isValidSyntax && !s.isMismatchedType && s.missingRequired.length === 0)
    .map((s) => s.type);

  const allMissingForEligibility: string[] = [];
  for (const schema of detectedSchemas) {
    if (schema.missingRequired.length > 0) {
      allMissingForEligibility.push(...schema.missingRequired.map((f) => `${schema.type}.${f}`));
    }
  }

  const summary = generateSummary(
    aggregatedBreakdown.totalScore,
    detectedSchemas,
    pageTypeResult.likelyPageType,
    recommendations,
  );

  return {
    likelyPageType: pageTypeResult.likelyPageType,
    pageTypeConfidence: pageTypeResult.confidence,
    pageTypeReasoning: pageTypeResult.reasoning,
    detectedSchemas,
    overallScore: aggregatedBreakdown.totalScore,
    scoreBreakdown: aggregatedBreakdown,
    recommendations,
    summary,
    richResultEligibility: {
      eligible: eligibleTypes.length > 0,
      eligibleTypes,
      missingForEligibility: allMissingForEligibility,
    },
  };
}

interface ExtractedSchemaData {
  type: string;
  format: 'json-ld' | 'microdata' | 'rdfa';
  data: any;
  isValidSyntax: boolean;
}

function extractJsonLdData($: cheerio.CheerioAPI): ExtractedSchemaData[] {
  const results: ExtractedSchemaData[] = [];
  const jsonLdScripts = $('script[type="application/ld+json"]');

  jsonLdScripts.each((_, script) => {
    try {
      const scriptContent = $(script).html() || '{}';
      const parsedData = JSON.parse(scriptContent);

      const dataArray = Array.isArray(parsedData) ? parsedData : [parsedData];

      for (const data of dataArray) {
        if (data['@graph']) {
          for (const item of data['@graph']) {
            if (item['@type']) {
              const type = Array.isArray(item['@type']) ? item['@type'][0] : item['@type'];
              results.push({
                type: type.replace('https://schema.org/', '').replace('http://schema.org/', ''),
                format: 'json-ld',
                data: item,
                isValidSyntax: true,
              });
            }
          }
        } else if (data['@type']) {
          const type = Array.isArray(data['@type']) ? data['@type'][0] : data['@type'];
          results.push({
            type: type.replace('https://schema.org/', '').replace('http://schema.org/', ''),
            format: 'json-ld',
            data: data,
            isValidSyntax: true,
          });
        }
      }
    } catch (error) {
      results.push({
        type: 'Unknown',
        format: 'json-ld',
        data: {},
        isValidSyntax: false,
      });
    }
  });

  return results;
}

function extractMicrodataData($: cheerio.CheerioAPI): ExtractedSchemaData[] {
  const results: ExtractedSchemaData[] = [];
  const itemscopeElements = $('[itemscope]');

  itemscopeElements.each((_, element) => {
    const $element = $(element);
    const itemtype = $element.attr('itemtype');

    if (itemtype) {
      const type = itemtype.split('/').pop() || itemtype;
      const data: any = { '@type': type };

      $element.find('[itemprop]').each((_, prop) => {
        const $prop = $(prop);
        const propName = $prop.attr('itemprop');
        if (propName) {
          data[propName] =
            $prop.text().trim() || $prop.attr('content') || $prop.attr('href') || true;
        }
      });

      results.push({
        type: type.replace('https://schema.org/', '').replace('http://schema.org/', ''),
        format: 'microdata',
        data,
        isValidSyntax: true,
      });
    }
  });

  return results;
}

function extractRdfaData($: cheerio.CheerioAPI): ExtractedSchemaData[] {
  const results: ExtractedSchemaData[] = [];
  const typeofElements = $('[typeof]');

  typeofElements.each((_, element) => {
    const $element = $(element);
    const typeofAttr = $element.attr('typeof');

    const type = typeofAttr ? schemaOrgTypeOf($, element, typeofAttr) : null;
    if (type) {
      const data: any = { '@type': type };

      $element.find('[property]').each((_, prop) => {
        const $prop = $(prop);
        const propName = $prop.attr('property');
        if (propName) {
          data[propName] =
            $prop.text().trim() || $prop.attr('content') || $prop.attr('href') || true;
        }
      });

      results.push({
        type: type.replace('https://schema.org/', '').replace('http://schema.org/', ''),
        format: 'rdfa',
        data,
        isValidSyntax: true,
      });
    }
  });

  return results;
}
