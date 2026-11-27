export type RecommendationPriority = 'critical' | 'important' | 'nice-to-have';

export interface FieldRequirement {
  field: string;
  description: string;
  priority: RecommendationPriority;
  example?: string;
  richResultEligibility?: boolean;
}

export interface SchemaTypeRequirements {
  schemaType: string;
  matchesPageTypes: string[];
  googleDocsUrl: string;
  requiredFields: FieldRequirement[];
  recommendedFields: FieldRequirement[];
  richResultEligibilityFields: FieldRequirement[];
  highValueFeatures: string[];
}

export const GOOGLE_RICH_RESULT_REQUIREMENTS: Record<string, SchemaTypeRequirements> = {
  Product: {
    schemaType: 'Product',
    matchesPageTypes: ['Product'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/product',
    requiredFields: [
      {
        field: 'name',
        description: 'Product name',
        priority: 'critical',
        example: '"name": "Executive Anvil"',
      },
      {
        field: 'image',
        description: 'Product image URL',
        priority: 'critical',
        example: '"image": "https://example.com/photos/anvil.jpg"',
        richResultEligibility: true,
      },
    ],
    recommendedFields: [
      {
        field: 'description',
        description: 'Product description',
        priority: 'important',
        example: '"description": "Sleeker than ever..."',
      },
      { field: 'sku', description: 'Stock Keeping Unit', priority: 'nice-to-have' },
      { field: 'mpn', description: 'Manufacturer Part Number', priority: 'nice-to-have' },
      { field: 'gtin', description: 'Global Trade Item Number', priority: 'nice-to-have' },
      { field: 'gtin8', description: 'GTIN-8', priority: 'nice-to-have' },
      { field: 'gtin13', description: 'GTIN-13 (EAN)', priority: 'nice-to-have' },
      { field: 'gtin14', description: 'GTIN-14', priority: 'nice-to-have' },
      {
        field: 'brand',
        description: 'Brand name',
        priority: 'important',
        example: '"brand": { "@type": "Brand", "name": "ACME" }',
      },
    ],
    richResultEligibilityFields: [
      {
        field: 'offers',
        description: 'Product offer with price',
        priority: 'critical',
        richResultEligibility: true,
        example: '"offers": { "@type": "Offer", "price": 119.99, "priceCurrency": "USD" }',
      },
      {
        field: 'offers.price',
        description: 'Product price',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'offers.priceCurrency',
        description: 'Currency code (ISO 4217)',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'offers.availability',
        description: 'Stock availability',
        priority: 'important',
        richResultEligibility: true,
        example: '"availability": "https://schema.org/InStock"',
      },
      {
        field: 'offers.priceValidUntil',
        description: 'Price expiration date',
        priority: 'nice-to-have',
        richResultEligibility: true,
      },
      {
        field: 'aggregateRating',
        description: 'Product rating',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'review',
        description: 'Product reviews',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'shippingDetails',
        description: 'Shipping information (for Merchant Center)',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'hasMerchantReturnPolicy',
        description: 'Return policy (for Merchant Center)',
        priority: 'important',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['aggregateRating', 'review', 'offers', 'brand', 'shippingDetails'],
  },

  Article: {
    schemaType: 'Article',
    matchesPageTypes: ['Article', 'BlogPosting', 'NewsArticle'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/article',
    requiredFields: [
      {
        field: 'headline',
        description: 'Article headline',
        priority: 'critical',
        example: '"headline": "Article Title"',
      },
      {
        field: 'image',
        description: 'Article image',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'datePublished',
        description: 'Publication date',
        priority: 'critical',
        example: '"datePublished": "2024-01-15T08:00:00+08:00"',
      },
    ],
    recommendedFields: [
      {
        field: 'author',
        description: 'Article author',
        priority: 'important',
        example:
          '"author": { "@type": "Person", "name": "John Doe", "url": "https://example.com/author" }',
      },
      { field: 'dateModified', description: 'Last modified date', priority: 'important' },
      {
        field: 'publisher',
        description: 'Publishing organization',
        priority: 'important',
        example: '"publisher": { "@type": "Organization", "name": "Publisher", "logo": {...} }',
      },
      { field: 'description', description: 'Article description', priority: 'important' },
    ],
    richResultEligibilityFields: [
      {
        field: 'author.name',
        description: 'Author name',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'author.url',
        description: 'Author profile URL',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'publisher.logo',
        description: 'Publisher logo',
        priority: 'important',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['author', 'publisher', 'datePublished', 'dateModified'],
  },

  BlogPosting: {
    schemaType: 'BlogPosting',
    matchesPageTypes: ['BlogPosting', 'Article'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/article',
    requiredFields: [
      { field: 'headline', description: 'Blog post headline', priority: 'critical' },
      {
        field: 'image',
        description: 'Featured image',
        priority: 'critical',
        richResultEligibility: true,
      },
      { field: 'datePublished', description: 'Publication date', priority: 'critical' },
    ],
    recommendedFields: [
      { field: 'author', description: 'Post author', priority: 'important' },
      { field: 'dateModified', description: 'Last modified date', priority: 'important' },
      { field: 'publisher', description: 'Publishing organization', priority: 'important' },
      { field: 'description', description: 'Post description/excerpt', priority: 'important' },
      { field: 'articleBody', description: 'Full article content', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'author.name',
        description: 'Author name',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'author.url',
        description: 'Author profile URL',
        priority: 'important',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['author', 'publisher', 'datePublished'],
  },

  NewsArticle: {
    schemaType: 'NewsArticle',
    matchesPageTypes: ['NewsArticle', 'Article'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/article',
    requiredFields: [
      { field: 'headline', description: 'News headline', priority: 'critical' },
      {
        field: 'image',
        description: 'News image',
        priority: 'critical',
        richResultEligibility: true,
      },
      { field: 'datePublished', description: 'Publication date', priority: 'critical' },
    ],
    recommendedFields: [
      { field: 'author', description: 'News author/journalist', priority: 'important' },
      { field: 'dateModified', description: 'Last modified date', priority: 'important' },
      { field: 'publisher', description: 'News organization', priority: 'critical' },
      { field: 'description', description: 'Article summary', priority: 'important' },
    ],
    richResultEligibilityFields: [
      {
        field: 'author.name',
        description: 'Journalist name',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'publisher.name',
        description: 'News outlet name',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'publisher.logo',
        description: 'News outlet logo',
        priority: 'important',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['author', 'publisher', 'datePublished', 'dateModified'],
  },

  Recipe: {
    schemaType: 'Recipe',
    matchesPageTypes: ['Recipe'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/recipe',
    requiredFields: [
      { field: 'name', description: 'Recipe name', priority: 'critical' },
      {
        field: 'image',
        description: 'Recipe image',
        priority: 'critical',
        richResultEligibility: true,
      },
    ],
    recommendedFields: [
      { field: 'author', description: 'Recipe author', priority: 'important' },
      { field: 'datePublished', description: 'Publication date', priority: 'nice-to-have' },
      { field: 'description', description: 'Recipe description', priority: 'important' },
      { field: 'recipeYield', description: 'Number of servings', priority: 'important' },
      { field: 'nutrition', description: 'Nutritional information', priority: 'nice-to-have' },
      {
        field: 'recipeCategory',
        description: 'Recipe category (e.g., Dessert)',
        priority: 'nice-to-have',
      },
      { field: 'recipeCuisine', description: 'Cuisine type', priority: 'nice-to-have' },
      { field: 'keywords', description: 'Recipe keywords', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'recipeIngredient',
        description: 'List of ingredients',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'recipeInstructions',
        description: 'Cooking instructions',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'prepTime',
        description: 'Preparation time (ISO 8601)',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'cookTime',
        description: 'Cooking time (ISO 8601)',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'totalTime',
        description: 'Total time (ISO 8601)',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'aggregateRating',
        description: 'Recipe rating',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'video',
        description: 'Recipe video',
        priority: 'nice-to-have',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['aggregateRating', 'video', 'nutrition', 'recipeInstructions'],
  },

  JobPosting: {
    schemaType: 'JobPosting',
    matchesPageTypes: ['JobPosting'],
    googleDocsUrl:
      'https://developers.google.com/search/docs/appearance/structured-data/job-posting',
    requiredFields: [
      { field: 'title', description: 'Job title', priority: 'critical' },
      { field: 'description', description: 'Job description', priority: 'critical' },
      { field: 'datePosted', description: 'Posting date', priority: 'critical' },
      { field: 'hiringOrganization', description: 'Hiring company', priority: 'critical' },
      { field: 'jobLocation', description: 'Job location', priority: 'critical' },
    ],
    recommendedFields: [
      { field: 'validThrough', description: 'Application deadline', priority: 'important' },
      {
        field: 'employmentType',
        description: 'Employment type (FULL_TIME, PART_TIME, etc.)',
        priority: 'important',
      },
      { field: 'hiringOrganization.logo', description: 'Company logo', priority: 'nice-to-have' },
      { field: 'identifier', description: 'Job ID', priority: 'nice-to-have' },
      { field: 'qualifications', description: 'Required qualifications', priority: 'nice-to-have' },
      { field: 'responsibilities', description: 'Job responsibilities', priority: 'nice-to-have' },
      { field: 'skills', description: 'Required skills', priority: 'nice-to-have' },
      { field: 'workHours', description: 'Work schedule', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'baseSalary',
        description: 'Salary information',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'jobLocationType',
        description: 'Remote/On-site',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'applicantLocationRequirements',
        description: 'Location requirements for remote jobs',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'directApply',
        description: 'Direct apply option',
        priority: 'nice-to-have',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['baseSalary', 'employmentType', 'jobLocationType', 'directApply'],
  },

  Event: {
    schemaType: 'Event',
    matchesPageTypes: ['Event'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/event',
    requiredFields: [
      { field: 'name', description: 'Event name', priority: 'critical' },
      { field: 'startDate', description: 'Event start date', priority: 'critical' },
      { field: 'location', description: 'Event location', priority: 'critical' },
    ],
    recommendedFields: [
      { field: 'endDate', description: 'Event end date', priority: 'important' },
      { field: 'description', description: 'Event description', priority: 'important' },
      { field: 'image', description: 'Event image', priority: 'important' },
      { field: 'performer', description: 'Event performers', priority: 'nice-to-have' },
      { field: 'organizer', description: 'Event organizer', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'offers',
        description: 'Ticket offers',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'eventStatus',
        description: 'Event status (scheduled, cancelled, postponed)',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'eventAttendanceMode',
        description: 'Online/Offline/Mixed',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'previousStartDate',
        description: 'Original date if rescheduled',
        priority: 'nice-to-have',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['offers', 'eventStatus', 'performer', 'organizer'],
  },

  FAQPage: {
    schemaType: 'FAQPage',
    matchesPageTypes: ['FAQPage'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/faqpage',
    requiredFields: [
      { field: 'mainEntity', description: 'Array of Question items', priority: 'critical' },
    ],
    recommendedFields: [
      { field: 'name', description: 'FAQ page title', priority: 'nice-to-have' },
      { field: 'description', description: 'FAQ page description', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'mainEntity[].@type',
        description: 'Must be "Question"',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'mainEntity[].name',
        description: 'The question text',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'mainEntity[].acceptedAnswer',
        description: 'The answer object',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'mainEntity[].acceptedAnswer.text',
        description: 'The answer text',
        priority: 'critical',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['mainEntity'],
  },

  HowTo: {
    schemaType: 'HowTo',
    matchesPageTypes: ['HowTo'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/how-to',
    requiredFields: [
      { field: 'name', description: 'How-to title', priority: 'critical' },
      { field: 'step', description: 'Array of HowToStep items', priority: 'critical' },
    ],
    recommendedFields: [
      { field: 'description', description: 'How-to description', priority: 'important' },
      { field: 'image', description: 'How-to image', priority: 'important' },
      { field: 'estimatedCost', description: 'Estimated cost', priority: 'nice-to-have' },
      { field: 'supply', description: 'Required supplies', priority: 'nice-to-have' },
      { field: 'tool', description: 'Required tools', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'step[].@type',
        description: 'Must be "HowToStep"',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'step[].text',
        description: 'Step instruction text',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'step[].image',
        description: 'Step image',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'totalTime',
        description: 'Total time (ISO 8601)',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'video',
        description: 'How-to video',
        priority: 'nice-to-have',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['video', 'step', 'totalTime', 'image'],
  },

  LocalBusiness: {
    schemaType: 'LocalBusiness',
    matchesPageTypes: ['LocalBusiness'],
    googleDocsUrl:
      'https://developers.google.com/search/docs/appearance/structured-data/local-business',
    requiredFields: [
      { field: 'name', description: 'Business name', priority: 'critical' },
      { field: 'address', description: 'Business address', priority: 'critical' },
    ],
    recommendedFields: [
      { field: '@id', description: 'Unique identifier URI', priority: 'important' },
      { field: 'url', description: 'Business website URL', priority: 'important' },
      { field: 'telephone', description: 'Phone number', priority: 'important' },
      { field: 'image', description: 'Business image', priority: 'important' },
      { field: 'description', description: 'Business description', priority: 'important' },
      { field: 'priceRange', description: 'Price range ($, $$, $$$)', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'geo',
        description: 'Geographic coordinates',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'openingHoursSpecification',
        description: 'Business hours',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'aggregateRating',
        description: 'Business rating',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'review',
        description: 'Customer reviews',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'hasMap',
        description: 'Map URL',
        priority: 'nice-to-have',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['aggregateRating', 'review', 'openingHoursSpecification', 'geo'],
  },

  Organization: {
    schemaType: 'Organization',
    // A LocalBusiness is a kind of Organization, and many declare both.
    matchesPageTypes: ['Organization', 'AboutPage', 'HomePage', 'LocalBusiness'],
    googleDocsUrl:
      'https://developers.google.com/search/docs/appearance/structured-data/organization',
    requiredFields: [
      { field: 'name', description: 'Organization name', priority: 'critical' },
      { field: 'url', description: 'Organization website', priority: 'critical' },
    ],
    recommendedFields: [
      { field: 'logo', description: 'Organization logo', priority: 'important' },
      { field: 'description', description: 'Organization description', priority: 'important' },
      { field: 'address', description: 'Organization address', priority: 'nice-to-have' },
      { field: 'email', description: 'Contact email', priority: 'nice-to-have' },
      { field: 'telephone', description: 'Contact phone', priority: 'nice-to-have' },
      { field: 'foundingDate', description: 'Founding date', priority: 'nice-to-have' },
      { field: 'founder', description: 'Founder information', priority: 'nice-to-have' },
      { field: 'numberOfEmployees', description: 'Employee count', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'sameAs',
        description: 'Social media profile URLs',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'contactPoint',
        description: 'Contact information',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'logo',
        description: 'Logo for knowledge panel',
        priority: 'important',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['logo', 'sameAs', 'contactPoint'],
  },

  VideoObject: {
    schemaType: 'VideoObject',
    matchesPageTypes: ['VideoObject'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/video',
    requiredFields: [
      { field: 'name', description: 'Video title', priority: 'critical' },
      { field: 'description', description: 'Video description', priority: 'critical' },
      { field: 'thumbnailUrl', description: 'Video thumbnail', priority: 'critical' },
      { field: 'uploadDate', description: 'Upload date', priority: 'critical' },
    ],
    recommendedFields: [
      { field: 'duration', description: 'Video duration (ISO 8601)', priority: 'important' },
      { field: 'contentUrl', description: 'Direct video URL', priority: 'important' },
      { field: 'embedUrl', description: 'Video embed URL', priority: 'important' },
      { field: 'interactionStatistic', description: 'View count', priority: 'nice-to-have' },
      { field: 'expires', description: 'Expiration date', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'contentUrl',
        description: 'Direct video file URL',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'embedUrl',
        description: 'Embeddable player URL',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'hasPart',
        description: 'Key moments/clips',
        priority: 'nice-to-have',
        richResultEligibility: true,
      },
      {
        field: 'publication',
        description: 'Live broadcast details',
        priority: 'nice-to-have',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['duration', 'hasPart', 'interactionStatistic'],
  },

  Course: {
    schemaType: 'Course',
    matchesPageTypes: ['Course'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/course',
    requiredFields: [
      { field: 'name', description: 'Course name', priority: 'critical' },
      { field: 'description', description: 'Course description', priority: 'critical' },
      { field: 'provider', description: 'Course provider', priority: 'critical' },
    ],
    recommendedFields: [
      { field: 'image', description: 'Course image', priority: 'important' },
      { field: 'offers', description: 'Course pricing', priority: 'important' },
      { field: 'hasCourseInstance', description: 'Course instance details', priority: 'important' },
      { field: 'coursePrerequisites', description: 'Prerequisites', priority: 'nice-to-have' },
      { field: 'educationalLevel', description: 'Difficulty level', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'provider.name',
        description: 'Provider name',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'aggregateRating',
        description: 'Course rating',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'totalHistoricalEnrollment',
        description: 'Total enrollments',
        priority: 'nice-to-have',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['aggregateRating', 'offers', 'provider'],
  },

  Review: {
    schemaType: 'Review',
    matchesPageTypes: ['Review'],
    googleDocsUrl:
      'https://developers.google.com/search/docs/appearance/structured-data/review-snippet',
    requiredFields: [
      { field: 'itemReviewed', description: 'Item being reviewed', priority: 'critical' },
      { field: 'author', description: 'Review author', priority: 'critical' },
    ],
    recommendedFields: [
      { field: 'reviewBody', description: 'Review text', priority: 'important' },
      { field: 'datePublished', description: 'Review date', priority: 'important' },
      { field: 'name', description: 'Review title', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'reviewRating',
        description: 'Review rating',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'reviewRating.ratingValue',
        description: 'Rating value',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'reviewRating.bestRating',
        description: 'Maximum rating',
        priority: 'important',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['reviewRating', 'author', 'reviewBody'],
  },

  SoftwareApplication: {
    schemaType: 'SoftwareApplication',
    matchesPageTypes: ['SoftwareApplication', 'MobileApplication', 'WebApplication'],
    googleDocsUrl:
      'https://developers.google.com/search/docs/appearance/structured-data/software-app',
    requiredFields: [{ field: 'name', description: 'Application name', priority: 'critical' }],
    recommendedFields: [
      { field: 'description', description: 'App description', priority: 'important' },
      { field: 'image', description: 'App icon/screenshot', priority: 'important' },
      { field: 'applicationCategory', description: 'App category', priority: 'important' },
      { field: 'operatingSystem', description: 'Supported OS', priority: 'nice-to-have' },
      { field: 'author', description: 'App developer', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'aggregateRating',
        description: 'App rating',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'offers',
        description: 'Pricing information',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'offers.price',
        description: 'App price',
        priority: 'important',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['aggregateRating', 'offers', 'applicationCategory'],
  },

  BreadcrumbList: {
    schemaType: 'BreadcrumbList',
    matchesPageTypes: ['Product', 'Article', 'BlogPosting', 'CategoryPage', 'CollectionPage'],
    googleDocsUrl:
      'https://developers.google.com/search/docs/appearance/structured-data/breadcrumb',
    requiredFields: [
      { field: 'itemListElement', description: 'Array of breadcrumb items', priority: 'critical' },
    ],
    recommendedFields: [],
    richResultEligibilityFields: [
      {
        field: 'itemListElement[].@type',
        description: 'Must be "ListItem"',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'itemListElement[].position',
        description: 'Position in breadcrumb trail',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'itemListElement[].name',
        description: 'Breadcrumb label',
        priority: 'critical',
        richResultEligibility: true,
      },
      {
        field: 'itemListElement[].item',
        description: 'Breadcrumb URL',
        priority: 'important',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['itemListElement'],
  },

  WebPage: {
    schemaType: 'WebPage',
    matchesPageTypes: [
      'HomePage',
      'AboutPage',
      'ContactPage',
      'CategoryPage',
      'CollectionPage',
      'SearchResultsPage',
    ],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/webpage',
    requiredFields: [{ field: 'name', description: 'Page title', priority: 'critical' }],
    recommendedFields: [
      { field: 'description', description: 'Page description', priority: 'important' },
      { field: 'url', description: 'Canonical URL', priority: 'important' },
      { field: 'lastReviewed', description: 'Last review date', priority: 'nice-to-have' },
      {
        field: 'mainContentOfPage',
        description: 'Main content reference',
        priority: 'nice-to-have',
      },
    ],
    richResultEligibilityFields: [
      {
        field: 'breadcrumb',
        description: 'Breadcrumb navigation',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'speakable',
        description: 'Content for voice assistants',
        priority: 'nice-to-have',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['breadcrumb', 'mainEntity'],
  },

  Person: {
    schemaType: 'Person',
    matchesPageTypes: ['Person', 'ProfilePage'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/person',
    requiredFields: [{ field: 'name', description: 'Person name', priority: 'critical' }],
    recommendedFields: [
      { field: 'image', description: 'Person photo', priority: 'important' },
      { field: 'jobTitle', description: 'Job title', priority: 'important' },
      { field: 'worksFor', description: 'Employer organization', priority: 'important' },
      { field: 'description', description: 'Bio/description', priority: 'nice-to-have' },
      { field: 'url', description: 'Profile URL', priority: 'nice-to-have' },
      { field: 'email', description: 'Email address', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'sameAs',
        description: 'Social media profiles',
        priority: 'important',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['sameAs', 'image', 'jobTitle', 'worksFor'],
  },

  Book: {
    schemaType: 'Book',
    matchesPageTypes: ['Book', 'Product'],
    googleDocsUrl: 'https://developers.google.com/search/docs/appearance/structured-data/book',
    requiredFields: [
      { field: 'name', description: 'Book title', priority: 'critical' },
      { field: 'author', description: 'Book author', priority: 'critical' },
    ],
    recommendedFields: [
      { field: 'image', description: 'Book cover', priority: 'important' },
      { field: 'isbn', description: 'ISBN number', priority: 'important' },
      { field: 'datePublished', description: 'Publication date', priority: 'nice-to-have' },
      { field: 'publisher', description: 'Publisher', priority: 'nice-to-have' },
      { field: 'numberOfPages', description: 'Page count', priority: 'nice-to-have' },
    ],
    richResultEligibilityFields: [
      {
        field: 'workExample',
        description: 'Book editions',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'aggregateRating',
        description: 'Book rating',
        priority: 'important',
        richResultEligibility: true,
      },
      {
        field: 'review',
        description: 'Book reviews',
        priority: 'important',
        richResultEligibility: true,
      },
    ],
    highValueFeatures: ['aggregateRating', 'review', 'workExample'],
  },
};

// Every schema.org subtype of LocalBusiness (from the schema.org vocabulary, 2026-11).
// Google reads them as a LocalBusiness, so they get the LocalBusiness rules.
export const LOCAL_BUSINESS_SUBTYPES = new Set(
  `
  AccountingService AdultEntertainment AmusementPark AnimalShelter ArchiveOrganization
  ArtGallery Attorney AutoBodyShop AutoDealer AutoPartsStore AutoRental AutoRepair AutoWash
  AutomatedTeller AutomotiveBusiness Bakery BankOrCreditUnion BarOrPub BeautySalon
  BedAndBreakfast BikeStore BookStore BowlingAlley Brewery CafeOrCoffeeShop Campground Casino
  ChildCare ClothingStore ComedyClub ComputerStore ConvenienceStore CovidTestingFacility DaySpa
  Dentist DepartmentStore Distillery DryCleaningOrLaundry Electrician ElectronicsStore
  EmergencyService EmploymentAgency EntertainmentBusiness ExerciseGym FastFoodRestaurant
  FinancialService FireStation Florist FoodEstablishment FurnitureStore GardenStore GasStation
  GeneralContractor GolfCourse GovernmentOffice GroceryStore HVACBusiness HairSalon
  HardwareStore HealthAndBeautyBusiness HealthClub HobbyShop HomeAndConstructionBusiness
  HomeGoodsStore Hospital Hostel Hotel HousePainter IceCreamShop IndividualPhysician
  InsuranceAgency InternetCafe JewelryStore LegalService Library LiquorStore Locksmith
  LodgingBusiness MedicalBusiness MedicalClinic MensClothingStore MobilePhoneStore Motel
  MotorcycleDealer MotorcycleRepair MovieRentalStore MovieTheater MovingCompany MusicStore
  NailSalon NightClub Notary OfficeEquipmentStore Optician OutletStore PawnShop PetStore
  Pharmacy Physician PhysiciansOffice Plumber PoliceStation PostOffice ProfessionalService
  PublicSwimmingPool RadioStation RealEstateAgent RecyclingCenter Resort Restaurant
  RoofingContractor SelfStorage ShoeStore ShoppingCenter SkiResort SportingGoodsStore
  SportsActivityLocation SportsClub StadiumOrArena Store TattooParlor TelevisionStation
  TennisComplex TireShop TouristInformationCenter ToyStore TravelAgency VacationRental
  WholesaleStore Winery
`
    .trim()
    .split(/\s+/),
);

/** The rules a type uses: a LocalBusiness subtype such as Restaurant uses LocalBusiness. */
function requirementsKey(schemaType: string): string {
  return LOCAL_BUSINESS_SUBTYPES.has(schemaType) ? 'LocalBusiness' : schemaType;
}

// FoodEstablishment and its subtypes: only they have a cuisine and a menu.
const FOOD_ESTABLISHMENT_TYPES = new Set(
  `
  FoodEstablishment Bakery BarOrPub Brewery CafeOrCoffeeShop Distillery FastFoodRestaurant
  IceCreamShop Restaurant Winery
`
    .trim()
    .split(/\s+/),
);
const FOOD_ESTABLISHMENT_REQUIREMENTS: SchemaTypeRequirements = {
  ...GOOGLE_RICH_RESULT_REQUIREMENTS.LocalBusiness,
  recommendedFields: [
    ...GOOGLE_RICH_RESULT_REQUIREMENTS.LocalBusiness.recommendedFields,
    { field: 'servesCuisine', description: 'Cuisine type', priority: 'nice-to-have' },
    { field: 'menu', description: 'Menu URL', priority: 'nice-to-have' },
  ],
};

export function getRequirementsForSchemaType(schemaType: string): SchemaTypeRequirements | null {
  if (FOOD_ESTABLISHMENT_TYPES.has(schemaType)) return FOOD_ESTABLISHMENT_REQUIREMENTS;
  return GOOGLE_RICH_RESULT_REQUIREMENTS[requirementsKey(schemaType)] || null;
}

export function getExpectedSchemaTypesForPageType(pageType: string): string[] {
  const matchingTypes: string[] = [];

  for (const [schemaType, requirements] of Object.entries(GOOGLE_RICH_RESULT_REQUIREMENTS)) {
    if (requirements.matchesPageTypes.includes(pageType)) {
      matchingTypes.push(schemaType);
    }
  }

  return matchingTypes;
}

export function checkSchemaPageTypeMatch(
  schemaType: string,
  pageType: string,
): {
  isMatch: boolean;
  isMismatch: boolean;
  expectedTypes: string[];
} {
  const key = requirementsKey(schemaType);
  const requirements = GOOGLE_RICH_RESULT_REQUIREMENTS[key];
  const expectedTypes = getExpectedSchemaTypesForPageType(pageType);

  if (!requirements) {
    return { isMatch: false, isMismatch: false, expectedTypes };
  }

  const isMatch = requirements.matchesPageTypes.includes(pageType);

  const clearlyWrongTypes: Record<string, string[]> = {
    // No FAQPage here: a product FAQ is valid on a product page, and Google reads it there.
    Product: ['Article', 'BlogPosting', 'NewsArticle', 'Recipe', 'JobPosting'],
    Article: ['Product', 'Recipe', 'JobPosting', 'Event', 'LocalBusiness'],
    BlogPosting: ['Product', 'Recipe', 'JobPosting', 'Event', 'LocalBusiness'],
    Recipe: ['Product', 'Article', 'JobPosting', 'Event', 'LocalBusiness'],
    JobPosting: ['Product', 'Article', 'Recipe', 'Event', 'LocalBusiness'],
    Event: ['Product', 'Article', 'Recipe', 'JobPosting', 'LocalBusiness'],
    LocalBusiness: ['Product', 'Article', 'Recipe', 'JobPosting', 'Event'],
    FAQPage: ['Product', 'Recipe', 'JobPosting', 'Event'],
    HowTo: ['Product', 'Recipe', 'JobPosting', 'Event', 'LocalBusiness'],
    VideoObject: ['Product', 'Recipe', 'JobPosting', 'LocalBusiness'],
    Course: ['Product', 'Recipe', 'JobPosting', 'LocalBusiness'],
    Review: ['Recipe', 'JobPosting', 'LocalBusiness'],
    SoftwareApplication: ['Recipe', 'JobPosting', 'LocalBusiness', 'Article'],
    MobileApplication: ['Recipe', 'JobPosting', 'LocalBusiness', 'Article'],
    WebApplication: ['Recipe', 'JobPosting', 'LocalBusiness', 'Article'],
    Organization: ['Product', 'Recipe', 'JobPosting', 'Event'],
    Person: ['Product', 'Recipe', 'JobPosting', 'Event', 'LocalBusiness'],
    Book: ['Recipe', 'JobPosting', 'Event', 'LocalBusiness'],
    Movie: ['Recipe', 'JobPosting', 'LocalBusiness'],
    MusicAlbum: ['Recipe', 'JobPosting', 'LocalBusiness'],
    Podcast: ['Recipe', 'JobPosting', 'LocalBusiness'],
    Service: ['Recipe', 'JobPosting'],
    RealEstateListing: ['Recipe', 'JobPosting', 'Article'],
    Vehicle: ['Recipe', 'JobPosting', 'Article'],
    CategoryPage: ['Recipe', 'JobPosting', 'Event'],
    CollectionPage: ['Recipe', 'JobPosting', 'Event'],
    SearchResultsPage: ['Recipe', 'JobPosting', 'Event'],
    ContactPage: ['Product', 'Recipe', 'JobPosting', 'Event'],
    AboutPage: ['Product', 'Recipe', 'JobPosting', 'Event'],
    ProfilePage: ['Product', 'Recipe', 'JobPosting', 'Event'],
    CheckoutPage: ['Article', 'Recipe', 'JobPosting', 'Event'],
    HomePage: ['Recipe', 'JobPosting', 'Event'],
    LandingPage: ['Recipe', 'JobPosting'],
    NewsArticle: ['Product', 'Recipe', 'JobPosting', 'Event', 'LocalBusiness'],
    Unknown: [],
  };

  const mismatchTypes = clearlyWrongTypes[pageType] || [];
  const isMismatch = mismatchTypes.includes(key);

  return { isMatch, isMismatch, expectedTypes };
}
