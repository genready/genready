/**
 * The Listen part of the 2-minute tracking tick (phase 3d). Each step has its own try/catch:
 * an error in one is logged with a label and never stops the next one.
 */
import { pool } from '../../db';
import { createTrackingLlm, type TrackingLlm } from '../aiTracking/llm';
import { errorLabel } from '../aiTracking/queue';
import { createBrightData, type BrightData } from './brightdata';
import { finishCollectedJobs } from './comments';
import { pollJobs, triggerJobs } from './collect';
import { listenLimits, listenState } from './config';
import { createDueJobs, expireJobs } from './jobs';
import { listenPaused } from './pause';
import { listenLevel, listenUsedUsd, maybeSendListenAlert } from './spend';

async function attempt(what: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(`[listen] ${what} failed: ${errorLabel(err)}`);
  }
}

/** The mail for the 85% and 100% levels. A spend that cannot be read sends nothing. */
async function sendAlert(now: Date): Promise<void> {
  const limits = listenLimits();
  const client = await pool.connect();
  let used: number;
  try {
    used = await listenUsedUsd(client, now, limits);
  } finally {
    client.release();
  }
  await maybeSendListenAlert(listenLevel(used, limits), now);
}

export async function runListenSteps(
  now: Date,
  deps: { bd?: BrightData; llm?: TrackingLlm | null } = {},
): Promise<void> {
  if (listenState() !== 'enabled' || listenPaused(now)) return;
  const bd = deps.bd ?? createBrightData();
  if (!bd) return;
  const llm = deps.llm === undefined ? createTrackingLlm() : deps.llm;
  await attempt('the creation of jobs', () => createDueJobs(now, llm));
  await attempt('the trigger step', () => triggerJobs(bd, now));
  await attempt('the poll step', () => pollJobs(bd, now));
  await attempt('the finish step', () => finishCollectedJobs(bd, llm, now));
  await attempt('the expiry of jobs', () => expireJobs(now));
  await attempt('the spend alert', () => sendAlert(now));
}
