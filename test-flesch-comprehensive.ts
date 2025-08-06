// Comprehensive test to compare Flesch scores with different text samples
import { performance } from 'perf_hooks';

// Original flawed syllable counting function
function countSyllablesOld(word: string): number {
  if (!word || word.length === 0) return 0;
  word = word.toLowerCase().trim();
  if (word.length === 1) return 1;
  
  // Removes endings BEFORE counting - THE BUG!
  word = word.replace(/(?:[^laeiouy]|^)ed$/i, '');
  word = word.replace(/(?:[^laeiouy]|^)es$/i, '');
  word = word.replace(/(?:[^laeiouy]|^)e$/i, '');
  word = word.replace(/le$/i, '');
  
  let syllableCount = 0;
  let previousWasVowel = false;
  
  for (let i = 0; i < word.length; i++) {
    const char = word[i];
    const isVowel = /[aeiouy]/i.test(char);
    if (isVowel && !previousWasVowel) {
      syllableCount++;
    }
    previousWasVowel = isVowel;
  }
  
  return Math.max(1, syllableCount);
}

// Fixed syllable counting function
function countSyllablesNew(word: string): number {
  if (!word || word.length === 0) return 0;
  
  word = word.toLowerCase().trim();
  word = word.replace(/'/g, '');
  
  if (word.length === 1) return 1;
  
  // Special cases dictionary (abbreviated for test)
  const specialCases: Record<string, number> = {
    'the': 1, 'be': 1, 'to': 1, 'of': 1, 'and': 1, 'in': 1,
    'created': 3, 'table': 2, 'simple': 2, 'algorithm': 4,
    'beautiful': 4, 'information': 4, 'technology': 4,
    'development': 4, 'implementation': 5, 'documentation': 5,
  };
  
  if (specialCases[word]) {
    return specialCases[word];
  }
  
  let syllableCount = 0;
  let previousWasVowel = false;
  
  // Count vowel groups FIRST
  for (let i = 0; i < word.length; i++) {
    const char = word[i];
    const isVowel = /[aeiouy]/i.test(char);
    
    if (isVowel) {
      if (!previousWasVowel) {
        syllableCount++;
      }
      previousWasVowel = true;
    } else {
      previousWasVowel = false;
    }
  }
  
  // Adjustments AFTER counting
  if (word.match(/[^aeiou]e$/i) && syllableCount > 1) {
    if (!word.match(/[^aeiou]le$/i)) {
      syllableCount--;
    }
  }
  
  if (word.match(/[^td]ed$/i) && syllableCount > 1) {
    syllableCount--;
  }
  
  if (word.match(/[^aeiouysxz]es$/i) && syllableCount > 1) {
    syllableCount--;
  }
  
  return Math.max(1, syllableCount);
}

function calculateFleschScore(text: string, syllableCounter: (word: string) => number, includeShortWords: boolean = true): number {
  const sentences = text
    .replace(/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|Inc|Corp|Ltd|etc|vs|ie|eg)\./gi, (match) => match.replace('.', '<!DOT!>'))
    .replace(/\d+\.\d+/g, (match) => match.replace('.', '<!DOT!>'))
    .split(/[.!?]+/)
    .map(s => s.replace(/<!DOT!>/g, '.').trim())
    .filter(s => s.length > 3);
  
  const words = text
    .toLowerCase()
    .replace(/[^\w\s'-]/g, ' ')
    .split(/\s+/)
    .filter(word => {
      if (!includeShortWords) {
        // Old buggy behavior: filter out single-letter words
        return word.length > 0 && /[a-z]/i.test(word) && word.length > 1;
      } else {
        // Fixed behavior: include all valid words
        return word.length > 0 && /[a-z]/i.test(word);
      }
    });
  
  if (sentences.length === 0 || words.length === 0) return 0;
  
  const totalSyllables = words.reduce((sum, word) => sum + syllableCounter(word), 0);
  const avgSentenceLength = words.length / sentences.length;
  const avgSyllablesPerWord = totalSyllables / words.length;
  
  return 206.835 - (1.015 * avgSentenceLength) - (84.6 * avgSyllablesPerWord);
}

// Test samples
const testSamples = [
  {
    name: "Simple Text",
    text: "The cat sat on the mat. The dog ran in the park. I like to read books."
  },
  {
    name: "Technical Text",
    text: "The implementation of advanced algorithms requires careful consideration of computational complexity. System architecture and database optimization are essential for scalable applications. Documentation should include detailed specifications and implementation notes."
  },
  {
    name: "Business Text",
    text: "Our company provides innovative solutions for enterprise clients. We leverage cutting-edge technology to deliver exceptional value. Customer satisfaction remains our primary objective. Strategic partnerships enable sustainable growth."
  },
  {
    name: "Academic Text",
    text: "Research methodology encompasses systematic investigation and analysis. Theoretical frameworks provide foundational understanding for empirical studies. Quantitative data collection facilitates statistical evaluation. Academic publications disseminate scholarly contributions."
  },
  {
    name: "Marketing Copy",
    text: "Discover amazing products that transform your daily life. Experience unparalleled quality and exceptional service. Join thousands of satisfied customers worldwide. Limited time offer available exclusively online."
  },
  {
    name: "News Article",
    text: "Government officials announced new regulations affecting technology companies. Industry leaders expressed concerns about implementation timelines. Economic analysts predict significant market impact. Stakeholders await further clarification regarding compliance requirements."
  }
];

console.log('Comprehensive Flesch Score Comparison');
console.log('=====================================\n');

let totalOldScore = 0;
let totalNewScore = 0;

testSamples.forEach(({ name, text }) => {
  const oldScoreWithFilter = calculateFleschScore(text, countSyllablesOld, false);
  const newScoreNoFilter = calculateFleschScore(text, countSyllablesNew, true);
  
  const difference = newScoreNoFilter - oldScoreWithFilter;
  const percentChange = (difference / oldScoreWithFilter * 100);
  
  totalOldScore += oldScoreWithFilter;
  totalNewScore += newScoreNoFilter;
  
  console.log(`${name}:`);
  console.log(`  Old (buggy): ${oldScoreWithFilter.toFixed(1)}`);
  console.log(`  New (fixed): ${newScoreNoFilter.toFixed(1)}`);
  console.log(`  Difference: +${difference.toFixed(1)} points (${percentChange > 0 ? '+' : ''}${percentChange.toFixed(1)}%)`);
  console.log();
});

const avgOldScore = totalOldScore / testSamples.length;
const avgNewScore = totalNewScore / testSamples.length;
const avgDifference = avgNewScore - avgOldScore;
const avgPercentChange = (avgDifference / avgOldScore * 100);

console.log('Average Results:');
console.log('================');
console.log(`Average Old Score: ${avgOldScore.toFixed(1)}`);
console.log(`Average New Score: ${avgNewScore.toFixed(1)}`);
console.log(`Average Improvement: +${avgDifference.toFixed(1)} points (${avgPercentChange > 0 ? '+' : ''}${avgPercentChange.toFixed(1)}%)`);

// Show syllable counting differences for a sample sentence
console.log('\n\nDetailed Syllable Analysis:');
console.log('===========================');
const sampleSentence = "The implementation created simple table structures for database optimization.";
const sampleWords = sampleSentence.toLowerCase().replace(/[^\w\s'-]/g, ' ').split(/\s+/).filter(w => w.length > 0);

console.log(`Sample: "${sampleSentence}"\n`);
sampleWords.forEach(word => {
  const oldCount = countSyllablesOld(word);
  const newCount = countSyllablesNew(word);
  if (oldCount !== newCount) {
    console.log(`  "${word}": ${oldCount} → ${newCount} syllables (${newCount > oldCount ? '+' : ''}${newCount - oldCount})`);
  }
});