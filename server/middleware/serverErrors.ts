/** Records each answer with a server error, with the error that the route wrote to the log. */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';
import { SERVER_ERROR_EVENT } from '@shared/clientErrors';
import type { AuthenticatedRequest } from '../auth';
import { recordError, type ErrorEvent } from '../services/errorTracking';
import { visitorOf } from '../services/visitor';
import { describeServerError } from '../utils/describeServerError';

/** What a request wrote to the log last: an error, and a line without one. */
interface Notes {
  error?: Error;
  line?: string;
}

const requestNotes = new AsyncLocalStorage<Notes>();
let isInstalled = false;

/**
 * Almost every route catches its error, writes it with console.error and
 * answers 500. So the log line is the one place that all of them share.
 */
export function installErrorNotes(): void {
  if (isInstalled) return;
  isInstalled = true;
  const write = console.error;
  console.error = (...args: unknown[]) => {
    const notes = requestNotes.getStore();
    if (notes) {
      const error = args.find((arg): arg is Error => arg instanceof Error);
      if (error) notes.error = error;
      // The payment routes write only the message, to keep the rest out of the log.
      else notes.line = args.filter((arg) => typeof arg === 'string').join(' ');
    }
    write.apply(console, args);
  };
}

/** Tracking never breaks an answer. */
function record(makeEvent: () => ErrorEvent): void {
  try {
    void recordError(makeEvent());
  } catch {
    // The route wrote its error to the log already.
  }
}

/** 503 is a planned refusal: a feature that is off, or a busy server. */
const isServerError = (status: number): boolean => status >= 500 && status !== 503;

/** Mount it before every route. */
export const serverErrorMiddleware: RequestHandler = (req, res, next) => {
  const notes: Notes = {};
  res.on('finish', () => {
    if (!isServerError(res.statusCode)) return;
    record(() => ({
      userId: (req as AuthenticatedRequest).account?.actorId,
      eventType: SERVER_ERROR_EVENT,
      eventData: {
        method: req.method,
        // The pattern. The address itself can hold a token.
        route: req.route ? `${req.baseUrl}${String(req.route.path)}` : '(no route)',
        status: res.statusCode,
        ...describeServerError(notes.error ?? (notes.line?.trim() || `HTTP ${res.statusCode}`)),
      },
      ...visitorOf(req),
    }));
  });
  requestNotes.run(notes, next);
};

/** For an exception that no route caught. */
export function recordProcessError(err: unknown): void {
  record(() => ({
    eventType: SERVER_ERROR_EVENT,
    eventData: { kind: 'process', ...describeServerError(err) },
  }));
}
