import { 
  GOOGLE_RICH_RESULT_REQUIREMENTS, 
  getRequirementsForSchemaType, 
  checkSchemaPageTypeMatch,
  RecommendationPriority
} from './googleRichResultRequirements';

export type PageType = 
  | 'Product'
  | 'Article'
  | 'BlogPosting'
  | 'NewsArticle'
  | 'Recipe'
  | 'JobPosting'
  | 'Event'
  | 'Course'
  | 'HowTo'
  | 'FAQPage'
  | 'VideoObject'
  | 'Review'
  | 'LocalBusiness'
  | 'Organization'
  | 'Person'
  | 'SoftwareApplication'
  | 'MobileApplication'
  | 'WebApplication'
  | 'Service'
  | 'RealEstateListing'
  | 'Vehicle'
  | 'Book'
  | 'Movie'
  | 'MusicAlbum'
  | 'Podcast'
  | 'CategoryPage'
  | 'CollectionPage'
  | 'SearchResultsPage'
  | 'ContactPage'
  | 'AboutPage'
  | 'ProfilePage'
  | 'CheckoutPage'
  | 'HomePage'
  | 'LandingPage'
  | 'Unknown';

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
  category: 'missing_required' | 'missing_recommended' | 'rich_result' | 'entity_linking' | 'type_mismatch' | 'syntax_error' | 'high_value';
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

function checkEntityLinking(schemaData: any): {
  hasId: boolean;
  hasSameAs: boolean;
  hasNestedEntities: boolean;
  score: number;
} {
  const hasId = !!schemaData['@id'];
  const hasSameAs = Array.isArray(schemaData.sameAs) || typeof schemaData.sameAs === 'string';
  
  let hasNestedEntities = false;
  for (const key of Object.keys(schemaData)) {
    if (key.startsWith('@')) continue;
    const value = schemaData[key];
    if (typeof value === 'object' && value !== null && value['@type']) {
      hasNestedEntities = true;
      break;
    }
  }
  
  let score = 0;
  if (hasId) score += 5;
  if (hasSameAs) score += 3;
  if (hasNestedEntities) score += 2;
  
  return { hasId, hasSameAs, hasNestedEntities, score };
}

function checkHighValueFeatures(schemaType: string, schemaData: any): { features: string[]; score: number } {
  const requirements = getRequirementsForSchemaType(schemaType);
  if (!requirements) return { features: [], score: 0 };
  
  const presentFeatures: string[] = [];
  
  for (const feature of requirements.highValueFeatures) {
    if (hasProperty(schemaData, feature)) {
      presentFeatures.push(feature);
    }
  }
  
  const maxScore = 20;
  const featureCount = requirements.highValueFeatures.length;
  const score = featureCount > 0 
    ? Math.round((presentFeatures.length / featureCount) * maxScore)
    : 0;
  
  return { features: presentFeatures, score };
}

function checkRichResultEligibility(schemaType: string, schemaData: any): {
  eligible: boolean;
  presentFields: string[];
  missingFields: string[];
  score: number;
} {
  const requirements = getRequirementsForSchemaType(schemaType);
  if (!requirements) return { eligible: false, presentFields: [], missingFields: [], score: 0 };
  
  const presentFields: string[] = [];
  const missingFields: string[] = [];
  
  for (const field of requirements.richResultEligibilityFields) {
    if (hasProperty(schemaData, field.field)) {
      presentFields.push(field.field);
    } else if (field.priority === 'critical') {
      missingFields.push(field.field);
    }
  }
  
  const criticalFields = requirements.richResultEligibilityFields.filter(f => f.priority === 'critical');
  const allCriticalPresent = criticalFields.every(f => hasProperty(schemaData, f.field));
  
  const maxScore = 10;
  const totalFields = requirements.richResultEligibilityFields.length;
  const score = totalFields > 0 
    ? Math.round((presentFields.length / totalFields) * maxScore)
    : 0;
  
  return {
    eligible: allCriticalPresent && criticalFields.length > 0,
    presentFields,
    missingFields,
    score
  };
}

function hasProperty(obj: any, path: string): boolean {
  if (!obj || typeof obj !== 'object') return false;
  
  if (path.includes('[].')) {
    const [arrayProp, ...rest] = path.split('[].');
    const arrayValue = obj[arrayProp];
    if (!Array.isArray(arrayValue) || arrayValue.length === 0) return false;
    return arrayValue.some(item => hasProperty(item, rest.join('[].')));
  }
  
  if (path.includes('.')) {
    const [first, ...rest] = path.split('.');
    return hasProperty(obj[first], rest.join('.'));
  }
  
  return obj[path] !== undefined && obj[path] !== null && obj[path] !== '';
}

function checkCompleteness(schemaType: string, schemaData: any): {
  requiredPresent: string[];
  requiredMissing: string[];
  recommendedPresent: string[];
  recommendedMissing: string[];
  score: number;
} {
  const requirements = getRequirementsForSchemaType(schemaType);
  if (!requirements) {
    return { requiredPresent: [], requiredMissing: [], recommendedPresent: [], recommendedMissing: [], score: 15 };
  }
  
  const requiredPresent: string[] = [];
  const requiredMissing: string[] = [];
  const recommendedPresent: string[] = [];
  const recommendedMissing: string[] = [];
  
  for (const field of requirements.requiredFields) {
    if (hasProperty(schemaData, field.field)) {
      requiredPresent.push(field.field);
    } else {
      requiredMissing.push(field.field);
    }
  }
  
  for (const field of requirements.recommendedFields) {
    if (hasProperty(schemaData, field.field)) {
      recommendedPresent.push(field.field);
    } else {
      recommendedMissing.push(field.field);
    }
  }
  
  const maxScore = 30;
  const requiredWeight = 0.7;
  const recommendedWeight = 0.3;
  
  const requiredScore = requirements.requiredFields.length > 0
    ? (requiredPresent.length / requirements.requiredFields.length) * maxScore * requiredWeight
    : maxScore * requiredWeight;
  
  const recommendedScore = requirements.recommendedFields.length > 0
    ? (recommendedPresent.length / requirements.recommendedFields.length) * maxScore * recommendedWeight
    : maxScore * recommendedWeight;
  
  return {
    requiredPresent,
    requiredMissing,
    recommendedPresent,
    recommendedMissing,
    score: Math.round(requiredScore + recommendedScore)
  };
}

export function calculateSchemaScore(
  schemaType: string,
  schemaData: any,
  pageType: PageType,
  hasValidSyntax: boolean
): { score: SchemaScoreBreakdown; detailedAnalysis: DetectedSchema } {
  
  const syntaxScore = hasValidSyntax ? 10 : 0;
  
  const typeMatch = checkSchemaPageTypeMatch(schemaType, pageType);
  let typeMatchScore = 0;
  let mismatchPenalty = 0;
  
  if (typeMatch.isMatch) {
    typeMatchScore = 20;
  } else if (typeMatch.isMismatch) {
    mismatchPenalty = 20;
  } else {
    typeMatchScore = 5;
  }
  
  const completeness = checkCompleteness(schemaType, schemaData);
  const completenessScore = completeness.score;
  
  const criticalMissingPenalty = Math.min(completeness.requiredMissing.length * 5, 10);
  
  const highValue = checkHighValueFeatures(schemaType, schemaData);
  const highValueFeaturesScore = highValue.score;
  
  const entityLinking = checkEntityLinking(schemaData);
  const entityLinkingScore = entityLinking.score;
  
  const richResult = checkRichResultEligibility(schemaType, schemaData);
  const richResultEligibilityScore = richResult.score;
  
  const rawScore = syntaxScore + typeMatchScore + completenessScore + highValueFeaturesScore + entityLinkingScore + richResultEligibilityScore;
  const totalPenalties = mismatchPenalty + criticalMissingPenalty;
  const totalScore = Math.max(0, Math.min(100, rawScore - totalPenalties));
  
  const scoreBreakdown: SchemaScoreBreakdown = {
    syntaxScore,
    typeMatchScore,
    completenessScore,
    highValueFeaturesScore,
    entityLinkingScore,
    richResultEligibilityScore,
    penalties: {
      mismatchPenalty,
      criticalMissingPenalty
    },
    totalScore
  };
  
  const errors: string[] = [];
  const warnings: string[] = [];
  
  if (!hasValidSyntax) {
    errors.push('Schema has syntax errors');
  }
  
  if (typeMatch.isMismatch) {
    errors.push(`Schema type "${schemaType}" is mismatched for page type "${pageType}". Expected: ${typeMatch.expectedTypes.join(', ')}`);
  }
  
  for (const field of completeness.requiredMissing) {
    errors.push(`Missing required field: ${field}`);
  }
  
  for (const field of completeness.recommendedMissing) {
    warnings.push(`Missing recommended field: ${field}`);
  }
  
  const detailedAnalysis: DetectedSchema = {
    type: schemaType,
    format: 'json-ld',
    isValidSyntax: hasValidSyntax,
    matchesPageType: typeMatch.isMatch,
    isMismatchedType: typeMatch.isMismatch,
    properties: Object.keys(schemaData).filter(k => !k.startsWith('@')),
    missingRequired: completeness.requiredMissing,
    missingRecommended: completeness.recommendedMissing,
    hasEntityLinking: entityLinking.hasId || entityLinking.hasSameAs,
    entityLinkingDetails: {
      hasId: entityLinking.hasId,
      hasSameAs: entityLinking.hasSameAs,
      hasNestedEntities: entityLinking.hasNestedEntities
    },
    schemaScore: totalScore,
    errors,
    warnings
  };
  
  return { score: scoreBreakdown, detailedAnalysis };
}

export function generateRecommendations(
  schemas: DetectedSchema[],
  pageType: PageType
): SchemaRecommendation[] {
  const recommendations: SchemaRecommendation[] = [];
  
  if (schemas.length === 0) {
    const expectedTypes = GOOGLE_RICH_RESULT_REQUIREMENTS;
    const matchingTypes = Object.entries(expectedTypes)
      .filter(([_, req]) => req.matchesPageTypes.includes(pageType))
      .map(([type]) => type);
    
    if (matchingTypes.length > 0) {
      recommendations.push({
        priority: 'critical',
        category: 'missing_required',
        message: `No schema markup found. For a ${pageType} page, consider adding ${matchingTypes[0]} schema.`,
        impact: 'Adding structured data can enable rich results in search and improve visibility.',
        example: `Add a JSON-LD script with @type: "${matchingTypes[0]}"`
      });
    }
    
    return recommendations;
  }
  
  for (const schema of schemas) {
    if (!schema.isValidSyntax) {
      recommendations.push({
        priority: 'critical',
        category: 'syntax_error',
        message: `${schema.type} schema has syntax errors that prevent parsing.`,
        impact: 'Invalid schema syntax means search engines cannot read your structured data.'
      });
    }
    
    if (schema.isMismatchedType) {
      recommendations.push({
        priority: 'critical',
        category: 'type_mismatch',
        message: `${schema.type} schema is not appropriate for a ${pageType} page.`,
        impact: 'Using mismatched schema types can confuse search engines and may result in manual actions.'
      });
    }
    
    const requirements = getRequirementsForSchemaType(schema.type);
    if (requirements) {
      for (const field of schema.missingRequired) {
        const fieldReq = requirements.requiredFields.find(f => f.field === field);
        recommendations.push({
          priority: 'critical',
          category: 'missing_required',
          field,
          message: `Missing required field "${field}" in ${schema.type} schema.`,
          impact: fieldReq?.description || 'Required for basic schema validation.',
          example: fieldReq?.example
        });
      }
      
      for (const field of requirements.richResultEligibilityFields) {
        if (!hasProperty({ [field.field.split('.')[0]]: schema.properties.includes(field.field.split('.')[0]) ? true : undefined }, field.field)) {
          if (field.priority === 'critical' && !schema.missingRequired.includes(field.field)) {
            recommendations.push({
              priority: 'important',
              category: 'rich_result',
              field: field.field,
              message: `Add "${field.field}" to enable rich result eligibility.`,
              impact: field.description,
              example: field.example
            });
          }
        }
      }
      
      for (const field of schema.missingRecommended.slice(0, 3)) {
        const fieldReq = requirements.recommendedFields.find(f => f.field === field);
        recommendations.push({
          priority: fieldReq?.priority || 'nice-to-have',
          category: 'missing_recommended',
          field,
          message: `Consider adding "${field}" to improve ${schema.type} schema completeness.`,
          impact: fieldReq?.description || 'Recommended for better structured data.',
          example: fieldReq?.example
        });
      }
      
      const missingHighValue = requirements.highValueFeatures.filter(
        f => !schema.properties.includes(f) && !schema.missingRequired.includes(f)
      );
      
      for (const feature of missingHighValue.slice(0, 2)) {
        recommendations.push({
          priority: 'important',
          category: 'high_value',
          field: feature,
          message: `Add "${feature}" to significantly enhance your ${schema.type} schema.`,
          impact: 'High-value feature that can improve rich result appearance and click-through rates.'
        });
      }
    }
    
    if (!schema.hasEntityLinking) {
      recommendations.push({
        priority: 'nice-to-have',
        category: 'entity_linking',
        message: `Add @id or sameAs properties to ${schema.type} for better entity connectivity.`,
        impact: 'Entity linking helps search engines understand relationships and can improve E-E-A-T signals.',
        example: '"@id": "https://example.com/entity#identifier"'
      });
    }
  }
  
  recommendations.sort((a, b) => {
    const priorityOrder = { 'critical': 0, 'important': 1, 'nice-to-have': 2 };
    return priorityOrder[a.priority] - priorityOrder[b.priority];
  });
  
  return recommendations;
}

export function generateSummary(
  overallScore: number,
  schemas: DetectedSchema[],
  pageType: PageType,
  recommendations: SchemaRecommendation[]
): string {
  if (schemas.length === 0) {
    return `No schema markup detected on this ${pageType} page. Adding structured data could significantly improve search visibility and enable rich results.`;
  }
  
  const criticalIssues = recommendations.filter(r => r.priority === 'critical').length;
  const schemaTypes = schemas.map(s => s.type).join(', ');
  
  if (overallScore >= 90) {
    return `Excellent schema implementation! Found ${schemas.length} schema(s) (${schemaTypes}) with comprehensive properties and proper entity linking.`;
  } else if (overallScore >= 70) {
    return `Good schema implementation with ${schemas.length} schema(s) (${schemaTypes}). ${criticalIssues > 0 ? `${criticalIssues} critical issue(s) to address.` : 'Minor improvements possible.'}`;
  } else if (overallScore >= 50) {
    return `Schema implementation needs improvement. Found ${schemas.length} schema(s) but ${criticalIssues} critical issue(s) require attention for rich result eligibility.`;
  } else {
    return `Schema implementation has significant issues. ${criticalIssues} critical problems found that may prevent rich results from appearing.`;
  }
}
