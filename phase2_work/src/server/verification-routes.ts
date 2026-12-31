import { Router, type RequestHandler } from 'express';

/**
 * Legacy self/manual verification is retired.
 * Identity verification is granted only by the signed Didit V3 webhook pipeline.
 */
const retiredVerificationHandler: RequestHandler = (_req, res) => {
  res.status(410).json({ code: 'verification_retired', error: 'Use the Didit identity verification flow.' });
};

export const verificationRouter = Router({ caseSensitive: true, strict: true });
verificationRouter.all('/verify', retiredVerificationHandler);
verificationRouter.all('/status', retiredVerificationHandler);
verificationRouter.all('/challenge', retiredVerificationHandler);
verificationRouter.all('/submit', retiredVerificationHandler);
verificationRouter.all('/decide', retiredVerificationHandler);
export default verificationRouter;
