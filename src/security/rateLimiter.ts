import rateLimit, { type Options } from 'express-rate-limit';
import type { RequestHandler } from 'express';

export function rateLimiter(options: Partial<Options> = {}): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
    ...options,
  });
}
