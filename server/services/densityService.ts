import nlp from 'compromise';
import { pickQuickWinExamples, type QuickWinExamples } from './quickWinExamples';

export interface SentenceDensityItem {
  text: string;
  density: number;
  class: 'high' | 'medium' | 'low';
  entities: string[];
  entityBreakdown?: {
    names: string[];
    stats: string[];
    numbers: string[];
    terms: string[];
  };
  fillerWords: string[];
  suggestion?: string;
  claimScore: number;
}

export interface DensityAnalysis {
  entityRatio: number;
  entityScore: number;
  fluffPercentage: number;
  fluffScore: number;
  totalTokens: number;
  entityCount: number; // unique deduplicated entities
  topicCount: number; // named entities from topics()
  nounChunkCount: number; // filtered noun chunks
  numericCount: number; // numbers, %, currencies, dates
  fluffWords: { word: string; count: number }[]; // top filler words found, sorted by count desc
  claimDensity?: {
    avgScore: number;
    highClaimPct: number;
    score: number;
  };
  /** Real sentences for the Quick Wins to quote (see quickWinExamples.ts). */
  examples?: QuickWinExamples;
}

const PRONOUNS = new Set([
  'i',
  'me',
  'my',
  'mine',
  'myself',
  'you',
  'your',
  'yours',
  'yourself',
  'yourselves',
  'he',
  'him',
  'his',
  'himself',
  'she',
  'her',
  'hers',
  'herself',
  'it',
  'its',
  'itself',
  'we',
  'us',
  'our',
  'ours',
  'ourselves',
  'they',
  'them',
  'their',
  'theirs',
  'themselves',
  'this',
  'that',
  'these',
  'those',
  'which',
  'who',
  'whom',
  'whose',
  'what',
  'something',
  'anything',
  'everything',
  'nothing',
  'someone',
  'anyone',
  'everyone',
  'nobody',
  'one',
  'ones',
  'other',
  'others',
  'another',
]);

/** Generic/vague nouns that shouldn't count as entities - they carry no citable information */
const GENERIC_NOUNS = new Set([
  // Time / frequency
  'time',
  'times',
  'moment',
  'day',
  'days',
  'week',
  'weeks',
  'month',
  'months',
  'year',
  'years',
  'today',
  'tomorrow',
  'yesterday',
  'sometimes',
  'always',
  'never',
  'often',
  'usually',
  'now',
  'then',
  'soon',
  'later',
  'recently',
  'currently',
  // Vague references
  'thing',
  'things',
  'stuff',
  'way',
  'ways',
  'kind',
  'kinds',
  'type',
  'types',
  'sort',
  'sorts',
  'lot',
  'lots',
  'bit',
  'bits',
  'part',
  'parts',
  'piece',
  'pieces',
  'point',
  'points',
  'case',
  'cases',
  'fact',
  'facts',
  'issue',
  'issues',
  // Generic actions / states
  'example',
  'examples',
  'reason',
  'reasons',
  'result',
  'results',
  'effect',
  'effects',
  'change',
  'changes',
  'problem',
  'problems',
  'question',
  'questions',
  'answer',
  'answers',
  'idea',
  'ideas',
  'option',
  'options',
  'choice',
  'choices',
  // Relational / structural
  'place',
  'places',
  'area',
  'areas',
  'side',
  'sides',
  'end',
  'ends',
  'top',
  'bottom',
  'beginning',
  'middle',
  'rest',
  'start',
  'number',
  'numbers',
  'amount',
  'amounts',
  'level',
  'levels',
  'rate',
  'rates',
  // People (generic)
  'people',
  'person',
  'someone',
  'everyone',
  'anyone',
  'nobody',
  'user',
  'users',
  'reader',
  'readers',
  'visitor',
  'visitors',
  // Web / content (generic)
  'page',
  'pages',
  'site',
  'sites',
  'website',
  'websites',
  'content',
  'post',
  'posts',
  'article',
  'articles',
  'section',
  'sections',
  'link',
  'links',
  'list',
  'lists',
  'image',
  'images',
  'text',
  'texts',
  'word',
  'words',
  'line',
  'lines',
  'form',
  'forms',
  'button',
  'buttons',
  'feature',
  'features',
  // Process / meta
  'step',
  'steps',
  'process',
  'method',
  'approach',
  'way',
  'manner',
  'need',
  'needs',
  'use',
  'uses',
  'help',
  'work',
  'order',
  // Business / marketing (generic)
  'solution',
  'solutions',
  'platform',
  'platforms',
  'tool',
  'tools',
  'service',
  'services',
  'product',
  'products',
  'team',
  'teams',
  'company',
  'companies',
  'business',
  'businesses',
  'customer',
  'customers',
  'client',
  'clients',
  'market',
  'markets',
  'industry',
  'industries',
  'technology',
  'technologies',
  'system',
  'systems',
  'software',
  'application',
  'applications',
  'data',
  'experience',
  'experiences',
  'value',
  'growth',
  'performance',
  'quality',
  'success',
  'strategy',
  'strategies',
  'brand',
  'brands',
  'enterprise',
  'enterprises',
  'organization',
  'organizations',
  'world',
  'future',
  'goal',
  'goals',
  'challenge',
  'challenges',
  'opportunity',
  'opportunities',
  'insight',
  'insights',
  'innovation',
  'innovations',
  'resource',
  'resources',
  'network',
  'networks',
  'score',
  'scores',
  'request',
  'requests',
  'response',
  'responses',
  'second',
  'seconds',
  'minute',
  'minutes',
  'hour',
  'hours',
  'ability',
  'abilities',
  'benefit',
  'benefits',
  'advantage',
  'advantages',
  'power',
  'factor',
  'factors',
  'aspect',
  'aspects',
  'element',
  'elements',
  'practice',
  'practices',
  'framework',
  'frameworks',
  'model',
  'models',
  'standard',
  'standards',
  'principle',
  'principles',
  'concept',
  'concepts',
  'function',
  'functions',
  'role',
  'roles',
  'task',
  'tasks',
  'project',
  'projects',
  'effort',
  'efforts',
  'measure',
  'measures',
  'action',
  'actions',
  'decision',
  'decisions',
]);

/** Determiners to strip from the beginning of noun chunks before filtering */
const DETERMINERS = new Set([
  'the',
  'a',
  'an',
  'our',
  'your',
  'their',
  'my',
  'his',
  'her',
  'its',
  'this',
  'that',
  'these',
  'those',
  'some',
  'any',
  'every',
  'each',
]);

/** Strip trailing/leading punctuation from entities */
const cleanEntity = (s: string) =>
  s
    .replace(/[.,!?;:'"()]+$/, '')
    .replace(/^['"(]+/, '')
    .trim();

/**
 * Smooth interpolation between data points for score mapping.
 * Points should be sorted by x ascending.
 */
function interpolateScore(value: number, points: [number, number][]): number {
  if (value <= points[0][0]) return points[0][1];
  if (value >= points[points.length - 1][0]) return points[points.length - 1][1];

  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    if (value >= x0 && value <= x1) {
      const t = (value - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return points[points.length - 1][1];
}

const FILLER_WORDS = [
  'very',
  'really',
  'just',
  'actually',
  'basically',
  'literally',
  'absolutely',
  'definitely',
  'certainly',
  'quite',
  'rather',
  'somewhat',
  'extremely',
  'incredibly',
  'truly',
  'totally',
  'completely',
  'utterly',
  'deeply',
  'obviously',
  'essentially',
  'virtually',
  'practically',
  'perhaps',
  'maybe',
  'probably',
  'possibly',
  'apparently',
  'seemingly',
  'arguably',
];

/**
 * Constructions where a filler word is doing real work, expressed as a
 * negative lookahead appended to that word's pattern.
 *
 * `\brather\b` matched "rather than" — a comparative conjunction, not a
 * hedge — so every "X rather than Y" in a piece of technical writing was
 * counted as padding and named back to the author as a word to delete. The
 * same shape of mistake catches `just` inside "just-in-time".
 */
const FILLER_WORD_EXCEPTIONS: Record<string, string> = {
  // "rather than" compares; "rather large" hedges.
  rather: '(?!\\s+than\\b)',
  // "just-in-time" is a term of art; "just in case" and "just now" are
  // temporal, not minimising. A bare "just a small change" still counts.
  just: '(?!-in-time\\b)(?!\\s+(?:in\\s+case|now|as|about|before|after|when|then)\\b)',
};

const FILLER_PHRASES = [
  'in order to',
  'due to the fact that',
  'in spite of the fact that',
  'for the purpose of',
  'with regard to',
  // 'with respect to' is deliberately absent. In mathematics and engineering
  // it is the standard phrasing — "flat with respect to input size", "the
  // derivative with respect to x" — with no shorter equivalent that keeps the
  // meaning. 'with regard to' and 'in regard to' stay: those do reduce to
  // "about" without loss.
  'in regard to',
  'in terms of',
  'on the basis of',
  'in the event that',
  'in the process of',
  'at this point in time',
  'at the present time',
  'prior to the start of',
  'subsequent to',
  'in close proximity to',
  'a large number of',
  'a significant number of',
  'the vast majority of',
  'each and every',
  'first and foremost',
  'one of the most',
  'it is important to note',
  'it is important to note that',
  'it is worth noting that',
  'it is worth mentioning that',
  'it should be noted that',
  'it is important to mention',
  'it is important to understand',
  'it is essential to understand',
  'it is crucial to understand',
  'it is interesting to note',
  'what is important here is',
  'the important thing is',
  'one thing to keep in mind is',
  'as a matter of fact',
  'needless to say',
  'it goes without saying',
  'as you can see',
  'as we all know',
  'as you may know',
  'as mentioned above',
  'as previously mentioned',
  'as stated earlier',
  'as discussed above',
  'as noted above',
  'one could argue that',
  'it could be said that',
  'it can be argued that',
  'there is no doubt that',
  'it is safe to say',
  'it is fair to say',
  'it is clear that',
  'it is evident that',
  'it is obvious that',
  'it is widely known that',
  'it is generally accepted that',
  'it is no secret that',
  'it is well known that',
  'when it comes to',
  'at the end of the day',
  'for all intents and purposes',
  'the bottom line is',
  'all things considered',
  'having said that',
  'that being said',
  'with that being said',
  'with that in mind',
  'in light of the fact that',
  'by virtue of the fact that',
  'regardless of the fact that',
  'the reality is that',
  'the truth is that',
  'the fact of the matter is',
  'the fact that',
  'the thing is',
  'take your business to the next level',
  "in today's fast-paced world",
  "in today's digital age",
  "in today's competitive landscape",
  'in this day and age',
  'now more than ever',
  'look no further',
];

const RE_QUANTIFIER =
  /\d+(\.\d+)?\s*(%|percent|px|em|rem|kg|lb|lbs|mi|km|mph|kph|gb|tb|mb|hours?|days?|weeks?|months?|years?|users?|customers?|employees?|subscribers?|dollars?|usd|eur|gbp|billion|million|thousand|trillion)|\$\d[\d,.]*|€\d[\d,.]*|£\d[\d,.]*|\d+(\.\d+)?%|\d+(\.\d+)?x\b|\b(one|two|three|four|five|six|seven|eight|nine|ten)[\s-](third|quarter|half|fifth|sixth|seventh|eighth|ninth|tenth)s?\b|\b\d+\s*(billion|million|thousand|trillion)\b|(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}|\bQ[1-4]\s+\d{4}\b/i;
const RE_ATTRIBUTION =
  /\b(according to|reported by|as reported by|found that|showed that|revealed that|confirmed that|demonstrated that|estimated that|published in|published by|study by|a study from|research from|a report by|a report from|findings from|evidence from|data from|survey by|analysis by|cited by|noted by|as noted by|researchers at|scientists at|analysts at|based on|as per)\b/i;
const RE_CAUSATION =
  /\b(increased by|decreased by|grew by|declined by|dropped by|rose by|fell by|surged|plummeted|versus|compared to|compared with|leads to|results in|resulted in|caused by|due to|faster than|slower than|higher than|lower than|outperformed|surpassed|exceeded|ranked|correlates with|accounts for|represents|constitutes|comprises)\b/i;
const IMPERATIVE_VERBS = new Set([
  'click',
  'visit',
  'learn',
  'try',
  'get',
  'sign',
  'subscribe',
  'download',
  'read',
  'check',
  'see',
  'go',
  'start',
  'join',
  'explore',
  'discover',
  'find',
  'buy',
  'shop',
  'order',
  'call',
  'contact',
  'submit',
  'enter',
  'select',
  'choose',
  'watch',
  'listen',
  'follow',
  'share',
  'create',
  'make',
  'build',
  'add',
  'remove',
  'open',
  'enable',
  'disable',
]);
const RE_VERSION = /v?\d+\.\d+/;
const RE_HEDGING =
  /\b(might|could|possibly|perhaps|maybe|seemingly|arguably|probably|likely|unlikely|roughly|approximately|generally|typically)\b|\b(some say|it seems|tend to|tends to|appears to|in some cases|to some extent|sort of|kind of|more or less|may not|may be|may have)\b/i;
const RE_DEFINITION =
  /\b(is a|is an|is the|are the|refers to|is defined as|is known as|known as|stands for|means that|describes)\b/i;
const RE_TEMPORAL =
  /\b(in \d{4}|since \d{4}|as of \d{4}|as of (january|february|march|april|may|june|july|august|september|october|november|december)|last quarter|this quarter|last year|this year|year-over-year|quarter-over-quarter|month-over-month|YoY|QoQ|MoM)\b/i;

function computeClaimDensity(sentenceData: SentenceDensityItem[]): DensityAnalysis['claimDensity'] {
  const totalSentences = sentenceData.length;
  if (totalSentences === 0) return undefined;
  const avgClaimScore = sentenceData.reduce((s, d) => s + d.claimScore, 0) / totalSentences;
  const highClaimCount = sentenceData.filter((d) => d.claimScore >= 0.6).length;
  const highClaimPct = Math.round((highClaimCount / totalSentences) * 100 * 10) / 10;
  const claimDensityScore = interpolateScore(avgClaimScore, [
    [0, 1],
    [0.15, 3],
    [0.3, 5],
    [0.45, 7],
    [0.6, 9],
    [0.75, 10],
  ]);
  return {
    avgScore: Math.round(avgClaimScore * 1000) / 1000,
    highClaimPct,
    score: Math.round(Math.max(1, Math.min(10, claimDensityScore)) * 100) / 100,
  };
}

/**
 * `sentDoc` is one sentence of the page's parse, and `nouns` and `sentTopics`
 * are its share of the page's lists. Computing them again for every sentence
 * repeated the page's work.
 */
function analyzeSingleSentence(
  sentDoc: ReturnType<typeof nlp>,
  nouns: string[],
  sentTopics: string[],
): SentenceDensityItem | null {
  const sent = sentDoc.text();
  const sentWords = sent.split(/\s+/).filter((w) => w.length > 0);
  const wordCount = sentWords.length;
  if (wordCount === 0) return null;

  const filteredSentNouns = nouns.filter((n) => {
    const lower = n.toLowerCase().trim();
    const words = lower.split(/\s+/);
    if (
      words.length === 1 &&
      (PRONOUNS.has(lower) || GENERIC_NOUNS.has(lower.replace(/[.,!?;:'"]+$/, '')))
    )
      return false;
    if (words.length > 1) {
      const wordsToCheck = DETERMINERS.has(words[0]) ? words.slice(1) : words;
      if (
        wordsToCheck.length === 1 &&
        GENERIC_NOUNS.has(wordsToCheck[0].replace(/[.,!?;:'"]+$/, ''))
      ) {
        const hasProperNoun = n
          .split(/\s+/)
          .some((w) => /^[A-Z]/.test(w) && !DETERMINERS.has(w.toLowerCase()));
        if (!hasProperNoun) return false;
      }
      const headWord = words[words.length - 1];
      const hasProperNoun = n.split(/\s+/).some((w) => /^[A-Z]/.test(w));
      if (!hasProperNoun && GENERIC_NOUNS.has(headWord)) return false;
    }
    return true;
  });
  const sentNumbers: string[] = sentDoc.numbers().out('array') || [];

  const entityItems = new Set<string>();
  const entityCategories = {
    names: new Set<string>(),
    stats: new Set<string>(),
    numbers: new Set<string>(),
    terms: new Set<string>(),
  };

  for (const n of filteredSentNouns) {
    const cleaned = cleanEntity(n.toLowerCase().trim());
    if (!cleaned) continue;
    entityItems.add(cleaned);
    const hasProper = n
      .split(/\s+/)
      .some((w) => /^[A-Z]/.test(w) && !DETERMINERS.has(w.toLowerCase()));
    if (hasProper) entityCategories.names.add(cleaned);
    else entityCategories.terms.add(cleaned);
  }
  for (const t of sentTopics) {
    const cleaned = cleanEntity(t.toLowerCase().trim());
    if (!cleaned) continue;
    entityItems.add(cleaned);
    entityCategories.names.add(cleaned);
  }
  for (const num of sentNumbers) {
    const cleaned = cleanEntity(num.toLowerCase().trim());
    if (!cleaned) continue;
    entityItems.add(cleaned);
    if (/[%$€£¥]/.test(num)) entityCategories.stats.add(cleaned);
    else entityCategories.numbers.add(cleaned);
  }

  const sentPercentages = sent.match(/\d+(\.\d+)?%/g) || [];
  for (const p of sentPercentages) {
    const c = cleanEntity(p);
    entityItems.add(c);
    entityCategories.stats.add(c);
  }

  const sentCurrencies =
    sent.match(/[$€£¥]\d[\d,.]+|\d[\d,.]+\s*(USD|EUR|GBP|dollars|euros)/gi) || [];
  for (const c of sentCurrencies) {
    const cl = cleanEntity(c.toLowerCase());
    entityItems.add(cl);
    entityCategories.stats.add(cl);
  }

  const sentDateExprs =
    sent.match(
      /\b(?:Q[1-4]\s+\d{4})\b|(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4})\b|\b(?:in|since|by|before|after|until)\s+\d{4}\b/gi,
    ) || [];
  for (const d of sentDateExprs) {
    const cl = cleanEntity(d.toLowerCase());
    entityItems.add(cl);
    entityCategories.stats.add(cl);
  }

  const properNounMatches = sent.match(/(?<=\s)[A-Z][a-zA-Z]*(?:\s+[A-Z][a-zA-Z]*)*/g) || [];
  for (const pn of properNounMatches) {
    const pnLower = pn.toLowerCase().trim();
    const pnWords = pnLower.split(/\s+/);
    if (
      pnWords.length === 1 &&
      (GENERIC_NOUNS.has(pnLower) || DETERMINERS.has(pnLower) || PRONOUNS.has(pnLower))
    )
      continue;
    const cl = cleanEntity(pnLower);
    if (cl) {
      entityItems.add(cl);
      entityCategories.names.add(cl);
    }
  }

  const entityList = Array.from(entityItems);

  const sentLower = sent.toLowerCase();
  const sentFillers: string[] = [];
  for (const phrase of FILLER_PHRASES) {
    const regex = new RegExp(`\\b${phrase.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    if (regex.test(sentLower)) sentFillers.push(phrase);
  }
  for (const word of FILLER_WORDS) {
    const regex = new RegExp(`\\b${word}\\b`, 'gi');
    if (regex.test(sentLower)) sentFillers.push(word);
  }

  let claimScore = 0;
  if (entityItems.size > 0) claimScore += 0.15;
  if (RE_QUANTIFIER.test(sent)) claimScore += 0.2;
  if (RE_ATTRIBUTION.test(sent)) claimScore += 0.15;
  if (RE_CAUSATION.test(sent)) claimScore += 0.1;

  const trimmedSent = sent.trim();
  const isQuestion = trimmedSent.endsWith('?');
  const firstWord = (sentWords[0] || '').toLowerCase().replace(/[^a-z]/g, '');
  const isImperative = IMPERATIVE_VERBS.has(firstWord);
  if (!isQuestion && !isImperative) claimScore += 0.1;

  const hasProperNounMidSentence = sentWords.slice(1).some((w, i) => {
    if (w === 'I' || w === "I'm" || w === "I've" || w === "I'll" || w === "I'd") return false;
    const prevWord = sentWords[i];
    if (prevWord && /[.!?:"]$/.test(prevWord)) return false;
    return /^[A-Z][a-z]/.test(w);
  });
  const hasVersionNumber = RE_VERSION.test(sent);
  const hasPlaceNames = sentTopics.length > 0;
  if (hasProperNounMidSentence || hasVersionNumber || hasPlaceNames) claimScore += 0.15;

  if (RE_DEFINITION.test(sent)) claimScore += 0.1;
  if (RE_TEMPORAL.test(sent)) claimScore += 0.05;
  if (RE_HEDGING.test(sent)) claimScore -= 0.15;
  if (sentFillers.length >= 2) claimScore -= 0.1;
  else if (sentFillers.length === 1) claimScore -= 0.05;

  claimScore = Math.max(0, Math.min(1, claimScore));
  claimScore = Math.round(claimScore * 1000) / 1000;

  const density = entityItems.size / wordCount;
  const cls: 'high' | 'medium' | 'low' =
    density >= 0.25 ? 'high' : density >= 0.15 ? 'medium' : 'low';

  const pronounRatio =
    sentWords.filter((w) => PRONOUNS.has(w.toLowerCase().replace(/[.,!?;:]/g, ''))).length /
    wordCount;
  const hasHedging = RE_HEDGING.test(sent);
  const hasAttribution = RE_ATTRIBUTION.test(sent);
  const hasQuantifier = RE_QUANTIFIER.test(sent);
  const hasDefinition = RE_DEFINITION.test(sent);

  let suggestion: string | undefined;
  if (isQuestion) suggestion = 'Convert to a direct statement with the answer';
  else if (isImperative) suggestion = 'CTAs are not cited. Pair with an informational sentence';
  else if (cls === 'low' && entityItems.size === 0 && sentFillers.length >= 2)
    suggestion = `Remove "${sentFillers[0]}" and "${sentFillers[1]}", nothing specific to cite`;
  else if (cls === 'low' && entityItems.size === 0 && sentFillers.length === 0)
    suggestion = 'Add a specific name, number, or data point';
  else if (hasHedging && entityItems.size > 0) {
    const hedge = sent.match(
      /\b(might|could|possibly|perhaps|maybe|seemingly|arguably|probably|likely|unlikely|roughly|approximately|generally|typically)\b/i,
    );
    suggestion = `Remove hedging ("${hedge?.[0] || 'hedge'}") and state the claim directly`;
  } else if (hasHedging && entityItems.size === 0) {
    const hedge = sent.match(
      /\b(might|could|possibly|perhaps|maybe|seemingly|arguably|probably|likely|unlikely)\b/i,
    );
    suggestion = `Too vague, remove "${hedge?.[0] || 'hedge'}" and add a concrete fact`;
  } else if (pronounRatio > 0.3 && cls !== 'high')
    suggestion = 'Replace pronouns with specific names or references';
  else if (wordCount > 40 && cls !== 'high')
    suggestion = 'Split into two shorter sentences. Each becomes independently citable';
  else if (sentFillers.length >= 2 && entityItems.size > 0)
    suggestion = `Good details buried in filler, remove "${sentFillers[0]}" and "${sentFillers[1]}"`;
  else if (sentFillers.length === 1 && entityItems.size > 0 && cls !== 'high')
    suggestion = `Remove "${sentFillers[0]}" for a cleaner sentence`;
  else if (
    entityCategories.names.size > 0 &&
    entityCategories.stats.size === 0 &&
    entityCategories.numbers.size === 0 &&
    cls !== 'high'
  )
    suggestion = 'Add a number or statistic to strengthen this';
  else if (hasAttribution && !hasQuantifier && cls !== 'high')
    suggestion = 'Good source reference, add the specific data point';
  else if (cls === 'medium' && density >= 0.2)
    suggestion = 'Almost "likely cited", one more specific detail pushes it over';
  else if (hasQuantifier && !hasAttribution && cls !== 'high')
    suggestion = 'Strong data, add the source for credibility';
  else if (hasDefinition && claimScore < 0.4)
    suggestion = 'Good structure, make the definition more specific';
  else if (cls === 'medium' && entityItems.size === 0)
    suggestion = 'Add specifics: names, numbers, or concrete outcomes';
  else if (cls === 'high' && sentFillers.length > 0)
    suggestion = `Strong sentence, removing "${sentFillers[0]}" makes it tighter`;

  return {
    text: sent,
    density: Math.round(density * 1000) / 1000,
    class: cls,
    entities: entityList,
    entityBreakdown: {
      names: Array.from(entityCategories.names),
      stats: Array.from(entityCategories.stats),
      numbers: Array.from(entityCategories.numbers),
      terms: Array.from(entityCategories.terms),
    },
    fillerWords: sentFillers,
    suggestion,
    claimScore,
  };
}

/** Match texts of a compromise view, keyed by the index of the sentence each sits in. */
function groupBySentence(view: any, texts: string[]): Map<number, string[]> {
  const groups = new Map<number, string[]>();
  (view?.ptrs ?? []).forEach((ptr: number[], i: number) => {
    const group = groups.get(ptr[0]) ?? [];
    group.push(texts[i]);
    groups.set(ptr[0], group);
  });
  return groups;
}

/**
 * Analyze text density: entity-to-token ratio and fluff/bloat penalty.
 */
function createEmptyDensityAnalysis(): DensityAnalysis {
  return {
    entityRatio: 0,
    entityScore: 1,
    fluffPercentage: 0,
    fluffScore: 5,
    totalTokens: 0,
    entityCount: 0,
    topicCount: 0,
    nounChunkCount: 0,
    numericCount: 0,
    fluffWords: [],
  };
}

export function analyzeDensity(text: string): DensityAnalysis {
  const empty: DensityAnalysis = createEmptyDensityAnalysis();

  if (!text || text.trim().length === 0) return empty;

  const tokens = text.split(/\s+/).filter((w) => w.length > 0);
  const totalTokens = tokens.length;
  if (totalTokens === 0) return empty;

  const doc = nlp(text);

  // --- Sophisticated Entity Extraction ---

  // 1. Named entities (topics: people, places, orgs, brands)
  const topicView = (doc as any).topics?.();
  const topics: string[] = topicView?.out?.('array') || [];
  const topicCount = topics.length;

  // 2. Noun chunks - filter out pronouns and generic nouns
  const nounView = doc.nouns();
  const allNouns: string[] = nounView.out('array') || [];
  const filteredNouns = allNouns.filter((noun) => {
    const lower = noun.toLowerCase().trim();
    const words = lower.split(/\s+/);
    // Filter single-word pronouns and generic nouns; keep multi-word noun chunks if head noun is specific
    if (
      words.length === 1 &&
      (PRONOUNS.has(lower) || GENERIC_NOUNS.has(lower.replace(/[.,!?;:'"]+$/, '')))
    )
      return false;
    // For multi-word chunks, strip leading determiner before checking
    if (words.length > 1) {
      const wordsToCheck = DETERMINERS.has(words[0]) ? words.slice(1) : words;
      // If after stripping it becomes single-word, check against GENERIC_NOUNS
      if (
        wordsToCheck.length === 1 &&
        GENERIC_NOUNS.has(wordsToCheck[0].replace(/[.,!?;:'"]+$/, ''))
      ) {
        const hasProperNoun = noun
          .split(/\s+/)
          .some((w) => /^[A-Z]/.test(w) && !DETERMINERS.has(w.toLowerCase()));
        if (!hasProperNoun) return false;
      }
      const headWord = words[words.length - 1];
      const hasProperNoun = noun.split(/\s+/).some((w) => /^[A-Z]/.test(w));
      if (!hasProperNoun && GENERIC_NOUNS.has(headWord)) return false;
    }
    return true;
  });
  const nounChunkCount = filteredNouns.length;

  // 3. Numbers, dates, percentages, currencies
  const numbers: string[] = doc.numbers().out('array') || [];
  const dates: string[] = (doc as any).dates?.()?.out?.('array') || [];
  const percentages = text.match(/\d+(\.\d+)?%/g) || [];
  const currencies = text.match(/[$€£¥]\d[\d,.]+|\d[\d,.]+\s*(USD|EUR|GBP|dollars|euros)/gi) || [];

  const numericCount = numbers.length + dates.length + percentages.length + currencies.length;

  // 4. Deduplicate all into a single Set (lowercase normalized, with punctuation stripped)
  const entitySet = new Set<string>();
  for (const t of topics) entitySet.add(cleanEntity(t.toLowerCase().trim()));
  for (const n of filteredNouns) entitySet.add(cleanEntity(n.toLowerCase().trim()));
  for (const num of numbers) entitySet.add(cleanEntity(num.toLowerCase().trim()));
  for (const d of dates) entitySet.add(cleanEntity(d.toLowerCase().trim()));
  for (const p of percentages) entitySet.add(cleanEntity(p.toLowerCase().trim()));
  for (const c of currencies) entitySet.add(cleanEntity(c.toLowerCase().trim()));

  const entityCount = entitySet.size;
  const entityRatio = (entityCount / totalTokens) * 100;

  // Score mapping: adjusted for proper entity extraction (lower ratios expected)
  const entityScore = interpolateScore(entityRatio, [
    [0, 1],
    [3, 3],
    [6, 5],
    [10, 7],
    [15, 9],
    [20, 10],
  ]);

  // --- Filler/Fluff Word Detection ---
  const fluffWords: { word: string; count: number }[] = [];
  const lowerText = text.toLowerCase();
  let fillerTokenCount = 0;

  for (const phrase of FILLER_PHRASES) {
    const regex = new RegExp(`\\b${phrase.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    const matches = lowerText.match(regex);
    if (matches && matches.length > 0) {
      fluffWords.push({ word: phrase, count: matches.length });
      fillerTokenCount += matches.length * phrase.split(/\s+/).length;
    }
  }

  for (const word of FILLER_WORDS) {
    const guard = FILLER_WORD_EXCEPTIONS[word];
    const regex = new RegExp(`\\b${word}\\b${guard ?? ''}`, 'gi');
    const matches = lowerText.match(regex);
    if (matches && matches.length > 0) {
      fluffWords.push({ word, count: matches.length });
      fillerTokenCount += matches.length;
    }
  }
  fluffWords.sort((a, b) => b.count - a.count);
  const topFluffWords = fluffWords.slice(0, 15);

  let fluffPercentage = (fillerTokenCount / totalTokens) * 100;
  const plainSentences = text.split(/[.!?\n]+/).filter((s) => s.trim().length > 0);
  if (plainSentences.length > 0) {
    const avgSentenceLength = totalTokens / plainSentences.length;
    if (avgSentenceLength > 35) fluffPercentage += 3;
  }

  const fluffScore = interpolateScore(fluffPercentage, [
    [0, 10],
    [3, 9],
    [6, 8],
    [10, 7],
    [15, 5],
    [20, 3],
    [30, 1],
  ]);

  // Compute claim density from sentences (needed for scoring)
  const sentenceData: SentenceDensityItem[] = [];
  // Nouns and topics never cross a sentence, so the page's lists split by
  // sentence are each sentence's own.
  const nounsBySentence = groupBySentence(nounView, allNouns);
  const topicsBySentence = groupBySentence(topicView, topics);
  doc.sentences().forEach((sent: any) => {
    const n: number = sent.ptrs[0][0];
    const analyzed = analyzeSingleSentence(
      sent,
      nounsBySentence.get(n) ?? [],
      topicsBySentence.get(n) ?? [],
    );
    if (analyzed) sentenceData.push(analyzed);
  });
  const claimDensity = computeClaimDensity(sentenceData);

  return {
    entityRatio: Math.round(entityRatio * 100) / 100,
    entityScore: Math.round(Math.max(1, Math.min(10, entityScore)) * 100) / 100,
    fluffPercentage: Math.round(fluffPercentage * 100) / 100,
    fluffScore: Math.round(Math.max(1, Math.min(10, fluffScore)) * 100) / 100,
    totalTokens,
    entityCount,
    topicCount,
    nounChunkCount,
    numericCount,
    fluffWords: topFluffWords,
    claimDensity,
    examples: pickQuickWinExamples(sentenceData),
  };
}

export function analyzeDensityFromMarkdown(markdown: string): DensityAnalysis {
  const empty = createEmptyDensityAnalysis();
  if (!markdown || markdown.trim().length === 0) return empty;

  // analyzeDensity already computes claimDensity from sentences
  return analyzeDensity(markdown);
}
