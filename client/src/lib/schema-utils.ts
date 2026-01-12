import { 
  ShoppingCart, 
  Newspaper, 
  Building2, 
  UtensilsCrossed, 
  Briefcase, 
  Calendar, 
  HelpCircle, 
  Video, 
  BookOpen, 
  Users,
  FileQuestion,
  Star,
  MapPin,
  type LucideIcon
} from "lucide-react";

export interface DetectedSchema {
  type?: string;
  format?: 'json-ld' | 'microdata' | 'rdfa';
  isValidSyntax?: boolean;
  matchesPageType?: boolean;
  isMismatchedType?: boolean;
  properties?: string[];
  missingRequired?: string[];
  missingRecommended?: string[];
  hasEntityLinking?: boolean;
  entityLinkingDetails?: {
    hasId?: boolean;
    hasSameAs?: boolean;
    hasNestedEntities?: boolean;
  };
  schemaScore?: number;
  errors?: string[];
  warnings?: string[];
  consolidatedNested?: {
    ratings?: number;
    offers?: number;
    reviews?: number;
  };
}

const JUNK_SCHEMAS = [
  'WebPage',
  'WebSite',
  'ImageObject',
  'WPHeader',
  'WPFooter',
  'SiteNavigationElement',
  'BreadcrumbList',
  'SearchAction',
  'ReadAction',
  'EntryPoint',
  'ListItem'
];

const NESTED_SCHEMAS = ['Rating', 'AggregateRating', 'Offer', 'Review', 'MonetaryAmount', 'QuantitativeValue'];

const PAGE_TYPE_TO_SCHEMA: Record<string, string[]> = {
  'Product': ['Product'],
  'Article': ['Article', 'NewsArticle', 'BlogPosting'],
  'BlogPosting': ['BlogPosting', 'Article'],
  'NewsArticle': ['NewsArticle', 'Article'],
  'Recipe': ['Recipe'],
  'JobPosting': ['JobPosting'],
  'Event': ['Event'],
  'FAQPage': ['FAQPage'],
  'HowTo': ['HowTo'],
  'Video': ['VideoObject'],
  'Course': ['Course'],
  'LocalBusiness': ['LocalBusiness', 'Restaurant', 'Store'],
  'Organization': ['Organization', 'Corporation', 'LocalBusiness'],
  'HomePage': ['Organization', 'WebSite'],
  'CategoryPage': ['CollectionPage', 'ItemList'],
  'ProfilePage': ['Person', 'ProfilePage'],
  'ContactPage': ['ContactPage'],
  'AboutPage': ['AboutPage', 'Organization'],
  'Unknown': []
};

const SCHEMA_TO_ICON: Record<string, LucideIcon> = {
  'Product': ShoppingCart,
  'Article': Newspaper,
  'BlogPosting': Newspaper,
  'NewsArticle': Newspaper,
  'Recipe': UtensilsCrossed,
  'JobPosting': Briefcase,
  'Event': Calendar,
  'FAQPage': HelpCircle,
  'HowTo': BookOpen,
  'VideoObject': Video,
  'Course': BookOpen,
  'LocalBusiness': MapPin,
  'Restaurant': UtensilsCrossed,
  'Store': ShoppingCart,
  'Organization': Building2,
  'Corporation': Building2,
  'Person': Users,
  'Review': Star,
  'CollectionPage': FileQuestion,
  'ItemList': FileQuestion
};

const SCHEMA_DISPLAY_NAMES: Record<string, string> = {
  'Product': 'Product',
  'Article': 'Article',
  'BlogPosting': 'Blog Post',
  'NewsArticle': 'News Article',
  'Recipe': 'Recipe',
  'JobPosting': 'Job Posting',
  'Event': 'Event',
  'FAQPage': 'FAQ Page',
  'HowTo': 'How-To Guide',
  'VideoObject': 'Video',
  'Course': 'Course',
  'LocalBusiness': 'Local Business',
  'Restaurant': 'Restaurant',
  'Store': 'Store',
  'Organization': 'Organization',
  'Corporation': 'Corporation',
  'Person': 'Person',
  'Review': 'Review',
  'CollectionPage': 'Collection',
  'ItemList': 'Item List'
};

export type HealthStatus = 'critical' | 'needs-work' | 'healthy';

export interface HealthCheck {
  status: HealthStatus;
  isValid: boolean;
  isReadable: boolean;
  statusText: string;
  emoji: string;
  color: string;
  bgColor: string;
  borderColor: string;
}

export interface HeroEntity {
  type: string;
  displayName: string;
  icon: LucideIcon;
  statusText: string;
  found: boolean;
  schema?: DetectedSchema;
}

export interface GapCheck {
  matches: boolean;
  message: string;
  icon: string;
}

export interface SecondarySchema {
  type: string;
  displayName: string;
}

export interface NestedCounts {
  ratings: number;
  offers: number;
  reviews: number;
}

export interface KeyProperties {
  properties: string[];
  isValid: boolean | undefined;
  hasWarnings: boolean;
  hasErrors: boolean;
  errorCount: number;
  warningCount: number;
}

export interface SimplifiedAnalysis {
  healthCheck: HealthCheck;
  heroEntity: HeroEntity | null;
  gapCheck: GapCheck;
  filteredSchemas: DetectedSchema[];
  secondarySchemas: SecondarySchema[];
  nestedCounts: NestedCounts;
  keyProperties: KeyProperties | null;
}

export function isJunkSchema(schemaType: string, pageType: string): boolean {
  if (schemaType === 'WebSite' && pageType === 'HomePage') {
    return false;
  }
  if (schemaType === 'Person' && pageType === 'ProfilePage') {
    return false;
  }
  return JUNK_SCHEMAS.includes(schemaType);
}

export function isNestedSchema(schemaType: string): boolean {
  return NESTED_SCHEMAS.includes(schemaType);
}

export function consolidateAndFilterSchemas(schemas: DetectedSchema[], pageType: string): DetectedSchema[] {
  const nestedCounts = {
    ratings: 0,
    offers: 0,
    reviews: 0
  };
  
  schemas.forEach(schema => {
    const type = schema.type || '';
    if (type === 'Rating' || type === 'AggregateRating') {
      nestedCounts.ratings++;
    } else if (type === 'Offer' || type === 'MonetaryAmount') {
      nestedCounts.offers++;
    } else if (type === 'Review') {
      nestedCounts.reviews++;
    }
  });
  
  const primarySchemas = schemas.filter(schema => {
    const type = schema.type || '';
    return !isJunkSchema(type, pageType) && !isNestedSchema(type);
  });
  
  if (primarySchemas.length > 0 && (nestedCounts.ratings > 0 || nestedCounts.offers > 0 || nestedCounts.reviews > 0)) {
    primarySchemas[0] = {
      ...primarySchemas[0],
      consolidatedNested: nestedCounts
    };
  }
  
  return primarySchemas;
}

export function filterJunkSchemas(schemas: DetectedSchema[], pageType: string): DetectedSchema[] {
  return consolidateAndFilterSchemas(schemas, pageType);
}

export function getExpectedSchemaForPageType(pageType: string): string[] {
  return PAGE_TYPE_TO_SCHEMA[pageType] || [];
}

export function selectHeroEntity(
  schemas: DetectedSchema[], 
  pageType: string
): HeroEntity | null {
  const expectedSchemas = getExpectedSchemaForPageType(pageType);
  const filteredSchemas = filterJunkSchemas(schemas, pageType);
  
  let heroSchema: DetectedSchema | undefined;
  let heroType: string = '';
  
  for (const expected of expectedSchemas) {
    heroSchema = filteredSchemas.find(s => s.type === expected);
    if (heroSchema) {
      heroType = expected;
      break;
    }
  }
  
  if (!heroSchema && filteredSchemas.length > 0) {
    heroSchema = filteredSchemas[0];
    heroType = heroSchema.type || 'Unknown';
  }
  
  if (!heroSchema) {
    if (expectedSchemas.length > 0) {
      const expectedType = expectedSchemas[0];
      return {
        type: expectedType,
        displayName: SCHEMA_DISPLAY_NAMES[expectedType] || expectedType,
        icon: SCHEMA_TO_ICON[expectedType] || FileQuestion,
        statusText: `Missing ${SCHEMA_DISPLAY_NAMES[expectedType] || expectedType} schema`,
        found: false
      };
    }
    return null;
  }
  
  return {
    type: heroType,
    displayName: SCHEMA_DISPLAY_NAMES[heroType] || heroType,
    icon: SCHEMA_TO_ICON[heroType] || FileQuestion,
    statusText: `Google sees this page as a ${SCHEMA_DISPLAY_NAMES[heroType] || heroType}`,
    found: true,
    schema: heroSchema
  };
}

export function calculateHealthCheck(
  filteredSchemas: DetectedSchema[],
  heroEntity: HeroEntity | null,
  pageType: string
): HealthCheck {
  const hasSchemas = filteredSchemas.length > 0;
  const hasAnyInvalid = filteredSchemas.some(s => s.isValidSyntax === false);
  const heroFound = heroEntity?.found ?? false;
  const hasCriticalMissing = filteredSchemas.some(s => (s.missingRequired?.length || 0) > 0);
  const expectedSchemas = getExpectedSchemaForPageType(pageType);
  const hasExpectedSchema = expectedSchemas.length > 0;
  
  if (hasAnyInvalid) {
    return {
      status: 'critical',
      isValid: false,
      isReadable: false,
      statusText: 'Schema is Invalid and Unreadable by Google.',
      emoji: '🔴',
      color: 'text-red-600',
      bgColor: 'bg-red-50',
      borderColor: 'border-red-200'
    };
  }
  
  if (!hasSchemas && hasExpectedSchema) {
    return {
      status: 'needs-work',
      isValid: true,
      isReadable: false,
      statusText: 'Schema is Valid but Missing Main Entity.',
      emoji: '🟡',
      color: 'text-amber-600',
      bgColor: 'bg-amber-50',
      borderColor: 'border-amber-200'
    };
  }
  
  if (!heroFound || hasCriticalMissing) {
    return {
      status: 'needs-work',
      isValid: true,
      isReadable: true,
      statusText: 'Schema is Valid but Needs Work.',
      emoji: '🟡',
      color: 'text-amber-600',
      bgColor: 'bg-amber-50',
      borderColor: 'border-amber-200'
    };
  }
  
  return {
    status: 'healthy',
    isValid: true,
    isReadable: true,
    statusText: 'Schema is Valid and Readable by Google.',
    emoji: '🟢',
    color: 'text-emerald-600',
    bgColor: 'bg-emerald-50',
    borderColor: 'border-emerald-200'
  };
}

export function calculateGapCheck(
  pageType: string,
  heroEntity: HeroEntity | null
): GapCheck {
  if (!heroEntity) {
    return {
      matches: false,
      message: 'Unable to determine page type for schema matching.',
      icon: '❓'
    };
  }
  
  const expectedSchemas = getExpectedSchemaForPageType(pageType);
  
  const pageTypeName = pageType !== 'Unknown' ? pageType : 'this';
  
  if (heroEntity.found && expectedSchemas.includes(heroEntity.type)) {
    return {
      matches: true,
      message: `Schema matches ${pageTypeName} page content.`,
      icon: '✅'
    };
  }
  
  if (!heroEntity.found && expectedSchemas.length > 0) {
    const expectedName = SCHEMA_DISPLAY_NAMES[expectedSchemas[0]] || expectedSchemas[0];
    return {
      matches: false,
      message: `Mismatch: This looks like a ${expectedName} page, but ${expectedName} schema is missing.`,
      icon: '❌'
    };
  }
  
  if (heroEntity.found && !expectedSchemas.includes(heroEntity.type)) {
    return {
      matches: false,
      message: `Mismatch: Page detected as ${pageType}, but schema is for ${heroEntity.displayName}.`,
      icon: '⚠️'
    };
  }
  
  return {
    matches: true,
    message: heroEntity.found ? `Schema matches ${pageTypeName} page content.` : 'No schema issues detected.',
    icon: '✅'
  };
}

export function getSimplifiedAnalysis(
  schemas: DetectedSchema[],
  pageType: string
): SimplifiedAnalysis {
  const filteredSchemas = filterJunkSchemas(schemas, pageType);
  const heroEntity = selectHeroEntity(schemas, pageType);
  const healthCheck = calculateHealthCheck(filteredSchemas, heroEntity, pageType);
  const gapCheck = calculateGapCheck(pageType, heroEntity);
  
  // Calculate nested counts from consolidated data or raw schemas
  const consolidated = heroEntity?.schema?.consolidatedNested;
  const nestedCounts: NestedCounts = {
    ratings: consolidated?.ratings ?? 0,
    offers: consolidated?.offers ?? 0,
    reviews: consolidated?.reviews ?? 0
  };
  
  // Get secondary schemas (filtered, excluding hero)
  const secondarySchemas: SecondarySchema[] = filteredSchemas
    .filter(s => s.type !== heroEntity?.type)
    .slice(0, 3) // Limit to 3
    .map(s => ({
      type: s.type || 'Unknown',
      displayName: SCHEMA_DISPLAY_NAMES[s.type || ''] || s.type || 'Unknown'
    }));
  
  // Extract key properties from hero entity
  let keyProperties: KeyProperties | null = null;
  if (heroEntity?.schema) {
    const schema = heroEntity.schema;
    keyProperties = {
      properties: schema.properties?.slice(0, 5) || [],
      isValid: schema.isValidSyntax,
      hasWarnings: (schema.warnings?.length || 0) > 0,
      hasErrors: (schema.errors?.length || 0) > 0,
      errorCount: schema.errors?.length || 0,
      warningCount: schema.warnings?.length || 0
    };
  }
  
  return {
    healthCheck,
    heroEntity,
    gapCheck,
    filteredSchemas,
    secondarySchemas,
    nestedCounts,
    keyProperties
  };
}

export function getSchemaIcon(schemaType: string): LucideIcon {
  return SCHEMA_TO_ICON[schemaType] || FileQuestion;
}

export function getSchemaDisplayName(schemaType: string): string {
  return SCHEMA_DISPLAY_NAMES[schemaType] || schemaType;
}
