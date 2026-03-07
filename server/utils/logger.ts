/**
 * Structured logger built on pino.
 * - JSON output in production
 * - Pretty (human-readable) output in development
 * - Child loggers for per-module context
 */
import pino from 'pino';

const isDev = process.env.NODE_ENV !== 'production';

export const logger = pino({
  level: process.env.LOG_LEVEL || (isDev ? 'debug' : 'info'),
  timestamp: pino.stdTimeFunctions.isoTime,
  ...(isDev
    ? {
        transport: {
          target: 'pino/file',
          options: { destination: 1 }, // stdout, human-readable via pino default
        },
        // Use basic formatting in dev without pino-pretty dependency
        formatters: {
          level(label) {
            return { level: label.toUpperCase() };
          },
        },
      }
    : {
        formatters: {
          level(label) {
            return { level: label.toUpperCase() };
          },
        },
      }),
});

/**
 * Create a child logger with a module tag.
 * Usage: const log = createLogger('security');
 */
export function createLogger(module: string): pino.Logger {
  return logger.child({ module });
}

// Pre-built child loggers for core modules
export const dbLogger = createLogger('db');
export const securityLog = createLogger('security');
export const workerLogger = createLogger('worker');
export const appLogger = createLogger('app');

export default logger;
