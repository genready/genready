/**
 * Turning the page-type classifier's label into a schema.org type, and what
 * that type should carry. Shared by the fix checklist advice and the JSON-LD
 * fix file so the two never disagree.
 *
 * The classifier also says HomePage, LandingPage, CategoryPage, Unknown or
 * whatever a model returned. None is a schema.org type, and none may reach
 * advice or a file unchecked: the checklist once told a category page to
 * "Add CategoryPage JSON-LD with these fields: headline, author, ...".
 */
const JSONLD_TYPES = new Set([
  'Article',
  'BlogPosting',
  'NewsArticle',
  'Product',
  'FAQPage',
  'Organization',
  'WebPage',
  'CollectionPage',
  'AboutPage',
  'ContactPage',
  'Recipe',
  'Event',
  'HowTo',
  'Course',
  'JobPosting',
  'LocalBusiness',
  'SoftwareApplication',
  'VideoObject',
  'ProfilePage',
  'QAPage',
]);

const JSONLD_TYPE_ALIASES = new Map([['CategoryPage', 'CollectionPage']]);

export function schemaTypeFor(detected: unknown): string {
  if (typeof detected !== 'string') return 'WebPage';
  if (JSONLD_TYPES.has(detected)) return detected;
  return JSONLD_TYPE_ALIASES.get(detected) ?? 'WebPage';
}

const ARTICLE = 'headline, author, datePublished and dateModified';
const PAGE = 'name, description and dateModified';

/** The properties the checklist asks for, per schema.org type. */
const RECOMMENDED_PROPS: Record<string, string> = {
  Article: ARTICLE,
  BlogPosting: ARTICLE,
  NewsArticle: ARTICLE,
  Product: 'name, description, image and offers',
  FAQPage: 'mainEntity, with each question and its answer',
  Organization: 'name, logo, url and sameAs',
  WebPage: PAGE,
  CollectionPage: PAGE,
  AboutPage: PAGE,
  ContactPage: PAGE,
  Recipe: 'name, image, recipeIngredient and recipeInstructions',
  Event: 'name, startDate, location and organizer',
  HowTo: 'name and step',
  Course: 'name, description and provider',
  JobPosting: 'title, description, datePosted, hiringOrganization and jobLocation',
  LocalBusiness: 'name, address, telephone and openingHours',
  SoftwareApplication: 'name, operatingSystem, applicationCategory and offers',
  VideoObject: 'name, description, thumbnailUrl and uploadDate',
  ProfilePage: 'mainEntity (the Person or Organization), name and dateModified',
  QAPage: 'mainEntity, with the question and its accepted answer',
};

export function recommendedPropsFor(schemaType: string): string {
  return RECOMMENDED_PROPS[schemaType] ?? PAGE;
}
