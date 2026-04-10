import { describe, it, expect } from 'vitest';
import { analyzeAIText, type AITextAnalysis } from '../services/aiTextService';

describe('analyzeAIText', () => {
  // ── Gate: short text ──────────────────────────────────────────────────

  it('returns score -1 for text shorter than 150 words', () => {
    const result = analyzeAIText('This is a short text with fewer than 150 words.');
    expect(result.score).toBe(-1);
    expect(result.verdict).toBe('pass');
  });

  // ── Human text samples ────────────────────────────────────────────────

  it('scores clearly human text as pass (score >= 7)', () => {
    // Informal, varied, uses exclamation, no AI phrases
    const humanText = `
      I've been running my bakery for twelve years now, and let me tell you,
      nothing beats the smell of fresh sourdough at 4 AM. My grandmother taught me
      the recipe when I was fifteen, and I've tweaked it maybe a hundred times since.

      The secret? Well, it's not really a secret. You need a good starter - mine's
      named Gerald, and he's been alive since 2012. Every morning I feed him equal
      parts flour and water, give him a good stir, and put him back in his warm spot
      by the oven. Some days he's more bubbly than others, and that's just life.

      Last month we sold 847 loaves. That's up from 612 in January, which I'm pretty
      happy about! We also started doing a rye bread that people seem to love.
      Susan from the farmers market says it's the best she's had outside of Berlin,
      which is high praise coming from her.

      The thing nobody tells you about running a bakery is how much math is involved.
      Flour costs went up 23% this year, and butter is through the roof. I had to
      raise prices by $0.50 per loaf in March, and honestly I was nervous about it.
      But customers understood. Most of them, anyway.
    `.trim();

    const result = analyzeAIText(humanText);
    expect(result.score).toBeGreaterThanOrEqual(7);
    expect(result.verdict).toBe('pass');
  });

  // ── AI-generated text samples ──────────────────────────────────────────

  it('scores heavily AI text as fail (score < 4)', () => {
    // Typical ChatGPT output with many AI markers
    const aiText = `
      In today's rapidly evolving digital landscape, businesses must navigate the
      complexities of artificial intelligence to remain competitive. The transformative
      potential of AI stands as a testament to human innovation, offering comprehensive
      solutions that streamline operations and foster growth.

      Furthermore, leveraging cutting-edge technology plays a pivotal role in driving
      sustainable success. Organizations that harness the power of AI can elevate their
      operations to unprecedented levels, facilitating seamless integration across
      multifaceted business processes.

      It's worth noting that the robust capabilities of modern AI systems empower
      businesses to optimize their workflows meticulously. Moreover, these innovative
      tools bolster productivity by providing holistic approaches to complex challenges
      -- from data analysis to customer engagement.

      Additionally, the groundbreaking advancements in machine learning have catalyzed
      a paradigm shift in how organizations approach strategic planning. By fostering
      collaboration between human expertise and AI-driven insights, companies can
      cultivate a dynamic environment that nurtures growth and innovation.

      In conclusion, the comprehensive landscape of AI technology offers unparalleled
      opportunities for businesses willing to embrace change. Let's delve into the
      specific strategies that can help your organization harness these transformative
      capabilities and navigate the path to sustained excellence.
    `.trim();

    const result = analyzeAIText(aiText);
    expect(result.score).toBeLessThan(4);
    expect(result.verdict).toBe('fail');
    expect(result.topTellPhrases.length).toBeGreaterThan(0);
    expect(result.topTellWords.length).toBeGreaterThan(0);
    expect(result.triggeredFamilies).toBeGreaterThanOrEqual(3);
  });

  // ── Em dash detection ─────────────────────────────────────────────────

  it('detects em dashes (U+2014) as a signal', () => {
    // Text with em dashes scattered throughout
    const words = [];
    for (let i = 0; i < 200; i++) words.push('word');
    const textWithEmDashes =
      words.join(' ') +
      '. This is a test sentence \u2014 with an em dash. Another one here \u2014 for good measure.';

    const resultWithDashes = analyzeAIText(textWithEmDashes);
    const resultWithout = analyzeAIText(
      words.join(' ') + '. This is a test sentence with normal punctuation for comparison only.',
    );

    // The em dash version should have a higher AI fingerprint in the punctuation signal
    expect(resultWithDashes.signals.punctuation.emDashDensity).toBeGreaterThan(0);
    expect(resultWithout.signals.punctuation.emDashDensity).toBe(0);
  });

  // ── Phrase detection ──────────────────────────────────────────────────

  it('detects AI tell phrases', () => {
    const text =
      `
      Let us delve into the topic of modern architecture. It's worth noting that
      sustainable design plays a crucial role in urban development. The rich tapestry
      of architectural styles stands as a testament to human creativity. Furthermore,
      at the forefront of innovation, architects navigate the complexities of
      environmental regulations while fostering sustainable communities.
    `.trim() +
      ' ' +
      Array(120).fill('neutral filler text here').join(' ');

    const result = analyzeAIText(text);
    expect(result.topTellPhrases).toContain('delve into');
    expect(result.topTellPhrases.length).toBeGreaterThanOrEqual(3);
    expect(result.signals.phrases.score).toBeGreaterThan(0.2);
  });

  // ── Vocabulary detection ──────────────────────────────────────────────

  it('detects AI-overused vocabulary', () => {
    const text =
      `
      This comprehensive platform leverages robust technology to streamline
      operations seamlessly. The innovative solution facilitates holistic
      optimization while empowering teams to elevate their performance. Through
      meticulous engineering and cutting-edge approaches, businesses can foster
      transformative growth and bolster their competitive advantage.
    `.trim() +
      ' ' +
      Array(100).fill('normal sentence here about regular things').join(' ');

    const result = analyzeAIText(text);
    expect(result.topTellWords.length).toBeGreaterThan(0);
    const wordNames = result.topTellWords.map((w) => w.word);
    expect(wordNames).toContain('comprehensive');
    expect(result.signals.vocabulary.score).toBeGreaterThan(0.1);
  });

  // ── Academic dampening ────────────────────────────────────────────────

  it('dampens connective signals for academic page types', () => {
    const text =
      `
      Furthermore, the methodology demonstrates significant improvements over
      baseline approaches. Moreover, the empirical results corroborate our
      theoretical framework. Additionally, the computational complexity analysis
      reveals polynomial time bounds. Nevertheless, several limitations warrant
      further investigation. Subsequently, we propose extensions that address
      these constraints comprehensively.
    `.trim() +
      ' ' +
      Array(120).fill('the experiment tested various conditions').join(' ');

    const normalResult = analyzeAIText(text);
    const academicResult = analyzeAIText(text, 'ScholarlyArticle');

    // Academic should have lower punctuation signal due to conjunction dampening
    expect(academicResult.signals.punctuation.conjunctionStartDensity).toBeLessThan(
      normalResult.signals.punctuation.conjunctionStartDensity,
    );
  });

  // ── Multi-signal agreement ────────────────────────────────────────────

  it('requires 3+ families for score to drop below 5', () => {
    // Text with only strong punctuation signal but nothing else
    const text =
      Array(200).fill('simple word').join(' ') +
      '. Test \u2014 dash \u2014 more \u2014 dashes \u2014 everywhere \u2014 here.';

    const result = analyzeAIText(text);
    // With only 1 signal family strong, multi-signal agreement should cap the penalty
    if (result.triggeredFamilies < 3) {
      expect(result.score).toBeGreaterThanOrEqual(5);
    }
  });

  // ── Structural uniformity ─────────────────────────────────────────────

  it('detects uniform paragraph structure', () => {
    // AI-like: every paragraph is exactly the same length
    const uniformParagraphs = Array(8)
      .fill(null)
      .map(() => Array(25).fill('word').join(' ') + '.')
      .join('\n\n');

    // Human-like: varied paragraph lengths
    const variedParagraphs = [
      Array(40).fill('word').join(' ') + '.',
      Array(10).fill('word').join(' ') + '.',
      Array(30).fill('word').join(' ') + '.',
      Array(5).fill('word').join(' ') + '.',
      Array(50).fill('word').join(' ') + '.',
      Array(15).fill('word').join(' ') + '.',
    ].join('\n\n');

    const uniformResult = analyzeAIText(uniformParagraphs);
    const variedResult = analyzeAIText(variedParagraphs);

    expect(uniformResult.signals.structure.paragraphCV).toBeLessThan(
      variedResult.signals.structure.paragraphCV,
    );
    expect(uniformResult.signals.structure.score).toBeGreaterThan(
      variedResult.signals.structure.score,
    );
  });

  // ── Statistical: hapax legomena ───────────────────────────────────────

  it('detects low hapax ratio (repetitive vocabulary)', () => {
    // Repetitive: uses same words over and over
    const repetitive =
      Array(200)
        .fill(null)
        .map(
          () =>
            ['the', 'system', 'provides', 'comprehensive', 'solutions', 'for', 'business', 'needs'][
              Math.floor(Math.random() * 8)
            ],
        )
        .join(' ') + '.';

    const result = analyzeAIText(repetitive);
    expect(result.signals.statistical.hapaxRatio).toBeLessThan(0.3);
  });

  // ── Confidence levels ─────────────────────────────────────────────────

  it('returns medium or high confidence for AI text with multiple triggers', () => {
    const aiText = `
      In today's digital landscape, businesses must leverage comprehensive AI solutions
      to navigate the complexities of modern technology. The transformative potential
      of cutting-edge innovation stands as a testament to human ingenuity.

      It's worth noting that robust platforms facilitate seamless integration across
      all business processes. Furthermore, organizations that harness holistic approaches
      can streamline operations and foster sustainable growth through meticulous planning.

      Moreover, the groundbreaking capabilities of modern systems empower teams to elevate
      performance meticulously. Additionally, these innovative tools bolster productivity
      while cultivating dynamic environments that nurture collaboration.

      Let's delve into the multifaceted strategies that catalyze unprecedented success
      in this rapidly evolving paradigm. The nuanced interplay between technology and
      human expertise plays a pivotal role in shaping outcomes for the better.

      The comprehensive nature of these solutions cannot be overstated. By leveraging
      robust analytics and streamlining workflows, organizations can foster innovation
      at scale. It's worth noting that the holistic approach empowers teams to navigate
      complexities with confidence and facilitate meaningful transformation.
    `.trim();

    const result = analyzeAIText(aiText);
    expect(['medium', 'high']).toContain(result.confidence);
    expect(result.triggeredFamilies).toBeGreaterThanOrEqual(2);
    expect(result.score).toBeLessThan(5); // Should detect as AI
  });

  // ── Verdict mapping ───────────────────────────────────────────────────

  it('maps score ranges to correct verdicts', () => {
    // We can't easily control exact scores, so just verify the verdict logic
    // by checking the actual outputs
    const humanText = Array(200).fill('unique different varied interesting').join(' ') + '.';
    const result = analyzeAIText(humanText);

    if (result.score >= 7) expect(result.verdict).toBe('pass');
    else if (result.score >= 4) expect(result.verdict).toBe('warn');
    else expect(result.verdict).toBe('fail');
  });

  // ── Return structure ──────────────────────────────────────────────────

  it('returns all expected fields', () => {
    const text = Array(200).fill('test content here for analysis purpose today').join(' ') + '.';
    const result = analyzeAIText(text);

    expect(result).toHaveProperty('score');
    expect(result).toHaveProperty('aiFingerprint');
    expect(result).toHaveProperty('signals');
    expect(result).toHaveProperty('signals.punctuation');
    expect(result).toHaveProperty('signals.phrases');
    expect(result).toHaveProperty('signals.vocabulary');
    expect(result).toHaveProperty('signals.structure');
    expect(result).toHaveProperty('signals.statistical');
    expect(result).toHaveProperty('topTellPhrases');
    expect(result).toHaveProperty('topTellWords');
    expect(result).toHaveProperty('confidence');
    expect(result).toHaveProperty('verdict');
    expect(result).toHaveProperty('triggeredFamilies');

    expect(typeof result.score).toBe('number');
    expect(result.score).toBeGreaterThanOrEqual(1);
    expect(result.score).toBeLessThanOrEqual(10);
    expect(['pass', 'warn', 'fail']).toContain(result.verdict);
    expect(['high', 'medium', 'low']).toContain(result.confidence);
  });
});
