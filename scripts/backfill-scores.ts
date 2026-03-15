/**
 * One-time backfill script: computes and stores missing scores for all
 * existing analysis reports that have finalScores with zero/null values.
 *
 * Run: npx tsx scripts/backfill-scores.ts
 */
import { pool } from "../server/db";
import { calculateDetailedContentScore, calculateTotalAIReadinessScore } from "../shared/scoring";

async function backfillScores() {
  console.log("Starting score backfill...");

  // Fetch all complete reports with missing or zero scores
  const result = await pool.query(`
    SELECT id, url, final_scores, deterministic_data, llm_data, ai_prompt_results,
           content_author, content_published_date, content_last_updated_date
    FROM analysis_reports
    WHERE status = 'complete'
  `);

  let updated = 0;
  let skipped = 0;

  for (const row of result.rows) {
    const scores = row.final_scores || {};
    const needsOverall = scores.overall == null || scores.overall === 0;
    const needsContent = scores.content_score == null || scores.content_score === 0;
    const hasLegacyOverall = scores.overall_score != null && scores.overall == null;

    if (!needsOverall && !needsContent && !hasLegacyOverall) {
      skipped++;
      continue;
    }

    try {
      const reportForScoring = {
        url: row.url,
        deterministicData: row.deterministic_data,
        aiPromptResults: row.ai_prompt_results,
        contentAuthor: row.content_author,
        contentPublishedDate: row.content_published_date,
        contentLastUpdatedDate: row.content_last_updated_date,
        llmData: row.llm_data,
      };

      const patchedScores = { ...scores };
      if (needsContent) {
        patchedScores.content_score = Math.round(calculateDetailedContentScore(reportForScoring).overall * 10 * 10) / 10;
      }
      if (needsOverall) {
        patchedScores.overall = calculateTotalAIReadinessScore(reportForScoring);
      }
      if (hasLegacyOverall) {
        patchedScores.overall = scores.overall_score;
      }

      await pool.query(
        `UPDATE analysis_reports SET final_scores = $1, updated_at = NOW() WHERE id = $2`,
        [JSON.stringify(patchedScores), row.id]
      );
      updated++;
      if (updated % 50 === 0) console.log(`  ...updated ${updated} reports so far`);
    } catch (err: any) {
      console.warn(`Failed to backfill report ${row.id}: ${err?.message}`);
    }
  }

  console.log(`Backfill complete: ${updated} updated, ${skipped} already had scores, ${result.rows.length} total.`);
  await pool.end();
}

backfillScores().catch((err) => {
  console.error("Backfill failed:", err);
  process.exit(1);
});
