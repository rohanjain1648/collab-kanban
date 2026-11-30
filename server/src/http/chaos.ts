import type { RequestHandler } from 'express';
import type { ApiErrorBody } from '../../../shared/types.js';
import type { Config } from '../config.js';

/** Paths that must stay reliable: the live stream, health checks and cron jobs. */
function isExempt(path: string): boolean {
  return (
    !path.startsWith('/api/') || path === '/api/events' || path === '/api/health' || path.startsWith('/api/cron/')
  );
}

function headerNumber(raw: string | undefined, min: number, max: number): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Makes the API fail on purpose (the brief: "The API may occasionally fail to test error handling").
 * Failures happen before any work is done, so a failed request never changes data.
 */
export function chaosMiddleware(
  cfg: Pick<Config, 'failureRate' | 'allowChaosHeaders' | 'latencyMs'>,
  random: () => number = Math.random,
): RequestHandler {
  return async (req, res, next) => {
    if (req.method === 'OPTIONS' || isExempt(req.path)) {
      next();
      return;
    }
    const headerRate = cfg.allowChaosHeaders ? headerNumber(req.get('x-chaos-failure-rate'), 0, 1) : null;
    const headerLatency = cfg.allowChaosHeaders ? headerNumber(req.get('x-chaos-latency-ms'), 0, 10_000) : null;
    const rate = headerRate ?? cfg.failureRate;
    const latency = headerLatency ?? cfg.latencyMs;

    if (latency > 0) await sleep(latency);
    if (rate > 0 && random() < rate) {
      const body: ApiErrorBody = {
        error: { code: 'SIMULATED_FAILURE', message: 'Simulated server failure. Please try again.' },
      };
      res.status(503).json(body);
      return;
    }
    next();
  };
}
