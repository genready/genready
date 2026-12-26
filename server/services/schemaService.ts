import * as cheerio from 'cheerio';
import { isTag, type AnyNode, type Element } from 'domhandler';
import { loadHtml } from '../utils/htmlDepth';
import { giveTurn } from '../utils/eventLoopTurns';
import {
  getExpectedSchemaTypesForPageType,
  checkSchemaPageTypeMatch,
  LOCAL_BUSINESS_SUBTYPES,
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
    const $ = loadHtml(html);
    const schemas: SchemaMarkup[] = [];
    const allErrors: string[] = [];
    const allTypes: string[] = [];

    schemas.push(
      ...readJsonLd($).map((item) => (item ? validateItem(item, 'json-ld') : INVALID_JSON_LD)),
      ...readItems($, 'microdata').map((item) => validateItem(item, 'microdata')),
      ...readItems($, 'rdfa').map((item) => validateItem(item, 'rdfa')),
    );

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

const INVALID_JSON_LD: SchemaMarkup = {
  type: 'Unknown',
  format: 'json-ld',
  valid: false,
  properties: [],
  errors: ['Invalid JSON-LD structured data'],
  warnings: [],
  requiredPropertiesMissing: [],
  validationScore: 0,
  formatScore: 0,
};

/** Most JSON-LD items that are validated on one page. Each one gives a full entry in the report. */
const MAX_JSON_LD_ITEMS = 2_000;

/**
 * Typed JSON-LD nodes from every script block, null for a block that is not
 * JSON. A @graph may hold one object instead of an array, and a type may be a
 * full schema.org URL: both are valid JSON-LD.
 */
function readJsonLd($: cheerio.CheerioAPI): Array<{ type: string; data: any } | null> {
  const out: Array<{ type: string; data: any } | null> = [];
  $('script[type="application/ld+json"]').each((_, script) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse($(script).html() || '{}');
    } catch {
      out.push(null);
      return;
    }
    for (const node of [parsed].flat() as any[]) {
      for (const item of node?.['@graph'] ? [node['@graph']].flat() : [node]) {
        const types = [item?.['@type']]
          .flat()
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.replace(/^https?:\/\/schema\.org\//, ''));
        // ["Organization", "LocalBusiness" or a subtype] is the more specific LocalBusiness.
        const local = types.find((t) => t === 'LocalBusiness' || LOCAL_BUSINESS_SUBTYPES.has(t));
        const type = types[0] === 'Organization' && local ? local : types[0];
        if (type) out.push({ type, data: item });
        if (out.length >= MAX_JSON_LD_ITEMS) return false;
      }
    }
  });
  return out;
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

/** A relative URL is valid JSON-LD: it resolves against the page. */
function isValidUrl(urlString: string): boolean {
  return URL.canParse(urlString, 'https://page.invalid/');
}

type ItemFormat = 'microdata' | 'rdfa';

const ITEM_ATTRS = {
  microdata: { scope: '[itemscope]', prop: 'itemprop' },
  rdfa: { scope: '[typeof]', prop: 'property' },
} as const;

function itemType($: cheerio.CheerioAPI, element: any, format: ItemFormat): string | null {
  if (format === 'rdfa') {
    const typeofAttr = $(element).attr('typeof');
    return typeofAttr ? schemaOrgTypeOf(element, typeofAttr) : null;
  }
  const itemtype = $(element).attr('itemtype');
  return itemtype ? itemtype.split('/').pop() || itemtype : null;
}

// Bounds on one page (audit run-3): items read, how deep nested items go,
// properties read, and how much text one property value reads.
const MAX_ITEMS = 200;
const MAX_ITEM_DEPTH = 32;
const MAX_PROPS_READ = 5_000;
const MAX_VALUE_CHARS = 2_000;
const MAX_VALUE_NODES = 2_000;

interface ItemOwners {
  /** The properties of each item, in document order. */
  props: Map<any, any[]>;
  /** Every item, in document order, with the item around it (or null). */
  ownerOfItem: Map<any, any>;
  budget: { props: number };
}

/**
 * One top-down walk gives the owner of every property and item: the nearest
 * item around it, the way both specs read it. A lookup per property (find the
 * subtree, then closest() up) cost depth x properties on a hostile page.
 */
function itemOwners($: cheerio.CheerioAPI, format: ItemFormat): ItemOwners {
  const { scope, prop } = ITEM_ATTRS[format];
  const props = new Map<any, any[]>();
  const ownerOfItem = new Map<any, any>();
  if ($(scope).length === 0) return { props, ownerOfItem, budget: { props: 0 } };
  const stack: Array<[any, any]> = $.root()
    .children()
    .toArray()
    .reverse()
    .map((node) => [node, null]);
  while (stack.length > 0) {
    const [node, owner] = stack.pop()!;
    const $node = $(node);
    const isItem = $node.is(scope);
    if (isItem) ownerOfItem.set(node, owner);
    if (owner && $node.attr(prop) !== undefined) {
      const list = props.get(owner);
      if (list) list.push(node);
      else props.set(owner, [node]);
    }
    const next = isItem ? node : owner;
    const kids = $node.children().toArray();
    for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], next]);
  }
  return { props, ownerOfItem, budget: { props: MAX_PROPS_READ } };
}

/** An element's trimmed text, read with a bounded walk: nested properties cannot make it quadratic. */
function boundedText(element: any): string {
  let text = '';
  let nodes = 0;
  const stack = [element];
  while (stack.length > 0 && text.length < MAX_VALUE_CHARS && nodes++ < MAX_VALUE_NODES) {
    const node = stack.pop();
    if (node.type === 'text') text += node.data;
    else if (node.children)
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
  }
  return text.slice(0, MAX_VALUE_CHARS).trim();
}

/**
 * One microdata or RDFa item as an object, the way both specs read it: a
 * property belongs to the nearest item only, a nested item is an object, and
 * a meta, link, image or time gives its attribute rather than its text.
 */
function readItem(
  $: cheerio.CheerioAPI,
  element: any,
  format: ItemFormat,
  owners: ItemOwners,
  depth = 0,
): Record<string, unknown> {
  const { scope, prop } = ITEM_ATTRS[format];
  const type = itemType($, element, format);
  const item: Record<string, unknown> = type ? { '@type': type } : {};
  if (depth >= MAX_ITEM_DEPTH) return item;
  for (const p of owners.props.get(element) ?? []) {
    if (owners.budget.props-- <= 0) break;
    const $p = $(p);
    const name = $p.attr(prop);
    if (!name) continue;
    item[name] = $p.is(scope)
      ? readItem($, p, format, owners, depth + 1)
      : ($p.attr('content') ??
        $p.attr('href') ??
        $p.attr('src') ??
        $p.attr('datetime') ??
        (boundedText(p) || true));
  }
  return item;
}

/** Top-level schema.org items. An item that is a property of another item is part of it. */
function readItems(
  $: cheerio.CheerioAPI,
  format: ItemFormat,
): Array<{ type: string; data: Record<string, unknown> }> {
  const owners = itemOwners($, format);
  const items: Array<{ type: string; data: Record<string, unknown> }> = [];
  for (const [element, owner] of owners.ownerOfItem) {
    if (items.length >= MAX_ITEMS) break;
    const type = itemType($, element, format);
    if (!type) continue;
    const isProperty = $(element).attr(ITEM_ATTRS[format].prop) !== undefined;
    if (isProperty && owner && itemType($, owner, format)) continue;
    items.push({ type, data: readItem($, element, format, owners) });
  }
  return items;
}

function validateItem(
  { type, data }: { type: string; data: any },
  format: SchemaMarkup['format'],
): SchemaMarkup {
  const validation = validateSchemaItem(type, data, format);
  return {
    type,
    format,
    valid: validation.errors.length === 0,
    properties: Object.keys(data).filter((k) => !k.startsWith('@')),
    errors: validation.errors,
    warnings: validation.warnings,
    requiredPropertiesMissing: validation.requiredPropertiesMissing,
    validationScore: validation.score,
    formatScore: validation.formatScore,
  };
}

/** For each element looked up so far: does the nearest `vocab` above it name schema.org? */
const underSchemaVocab = new WeakMap<AnyNode, boolean>();

function isUnderSchemaVocab(element: Element): boolean {
  const path: AnyNode[] = [];
  let result = false;
  for (let node: AnyNode | null = element; node; node = node.parent) {
    const vocab = isTag(node) ? node.attribs.vocab : undefined;
    const known = vocab === undefined ? underSchemaVocab.get(node) : /schema\.org/i.test(vocab);
    path.push(node);
    if (known !== undefined) {
      result = known;
      break;
    }
  }
  for (const node of path) underSchemaVocab.set(node, result);
  return result;
}

/**
 * The schema.org type an RDFa `typeof` names, or null when it names another
 * vocabulary. MediaWiki marks up templates as typeof="mw:Transclusion", and
 * those were reported as schema types ("Found: Article, Transclusion, ...").
 * Accepted: schema:Type, a full schema.org URL, or a bare Type under a
 * schema.org `vocab`.
 */
function schemaOrgTypeOf(element: Element, typeofAttr: string): string | null {
  for (const token of typeofAttr.trim().split(/\s+/)) {
    const url = token.match(/^https?:\/\/schema\.org\/([A-Za-z]+)$/);
    if (url) return url[1];
    const prefixed = token.match(/^schema:([A-Za-z]+)$/);
    if (prefixed) return prefixed[1];
    if (!token.includes(':') && /^[A-Z][A-Za-z]+$/.test(token) && isUnderSchemaVocab(element))
      return token;
  }
  return null;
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

  const $ = loadHtml(html);

  let pageTypeResult: PageTypeDetectionResult;

  await giveTurn();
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

  await giveTurn();
  const jsonLdData = readJsonLd($).map((item) =>
    item
      ? { ...item, format: 'json-ld' as const, isValidSyntax: true }
      : { type: 'Unknown', format: 'json-ld' as const, data: {}, isValidSyntax: false },
  );
  const itemData = (['microdata', 'rdfa'] as const).flatMap((format) =>
    readItems($, format).map(({ type, data }) => ({ type, format, data, isValidSyntax: true })),
  );
  const allSchemaData: ExtractedSchemaData[] = [...jsonLdData, ...itemData];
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
    await giveTurn();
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
