import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';
import {
  classifyExpress5Path,
  collectRouterFilesForAudit,
  inspectAiRoutePolicyBoundary,
  resolveCanonicalRouterRoutes,
  runRoutePolicyBoundaryAudit,
} from './check-ai-passgenauigkeit-boundary.mjs';

const baseline = {
  server: readFileSync('server.ts', 'utf8'),
  route: readFileSync('src/server/routes/aiPassgenauigkeit.ts', 'utf8'),
  aiBudget: readFileSync('src/server/aiBudget.ts', 'utf8'),
  safetyService: readFileSync('src/server/safetyService.ts', 'utf8'),
  routePolicy: readFileSync('src/server/routePolicy.ts', 'utf8'),
  routerFiles: collectRouterFilesForAudit(process.cwd()),
};

describe('check-ai-passgenauigkeit-boundary AST static gate (CR-01..03, CR-04D, RR-03, RR-05)', () => {
  it('passes on the checked-in repository baseline including recursive router discovery and AST mount-prefix parity', () => {
    assert.deepEqual(inspectAiRoutePolicyBoundary(baseline), []);
    // Confirm recursive discovery found routers outside src/server/routes/
    assert.ok('src/server/verification/diditKyc.ts' in baseline.routerFiles);
    assert.ok('src/server/platform/profileMedia.ts' in baseline.routerFiles);
    assert.ok('src/server/contracts.ts' in baseline.routerFiles);
    assert.ok('src/server/complianceJobs.ts' in baseline.routerFiles);
  });

  it('rejects removal of /api/ai-passgenauigkeit from KI_ENDPUNKTE', () => {
    const mutated = {
      ...baseline,
      server: baseline.server.replace('"/api/ai-passgenauigkeit",', ''),
    };
    const errors = inspectAiRoutePolicyBoundary(mutated);
    assert.ok(errors.some((e) => e.includes('KI_ENDPUNKTE')));
  });

  it('adversarial [1]: detects skipConsent on the same line after an https:// URL string literal', () => {
    const mutated = {
      ...baseline,
      aiBudget: baseline.aiBudget + '\nconst refUrl = "https://example.com/policy"; const skipConsent = true;\n',
    };
    const errors = inspectAiRoutePolicyBoundary(mutated);
    assert.ok(errors.some((e) => e.includes('skipConsent')));
  });

  it('adversarial [2]: rejects dead-branch if (false && ...) wrapping consent checks in server.ts and aiBudget.ts', () => {
    const deadServer = {
      ...baseline,
      server: baseline.server.replace(
        'if (KI_ENDPUNKTE.has(pfad) && !kiEinwilligung) {',
        'if (false && KI_ENDPUNKTE.has(pfad) && !kiEinwilligung) {',
      ),
    };
    const deadBudget = {
      ...baseline,
      aiBudget: baseline.aiBudget.replace(
        "if (context.consentState !== 'verified')",
        "if (false && context.consentState !== 'verified')",
      ),
    };
    assert.ok(inspectAiRoutePolicyBoundary(deadServer).some((e) => e.includes('403 einwilligung_fehlt')));
    assert.ok(inspectAiRoutePolicyBoundary(deadBudget).some((e) => e.includes('consentState')));
  });

  it('adversarial [3]: rejects app.set("case sensitive routing" / "strict routing") hidden inside an unused function', () => {
    const hidden = {
      ...baseline,
      server: baseline.server
        .replace("app.set('case sensitive routing', true);", '')
        .replace("app.set('strict routing', true);", '')
        + "\nfunction unusedRouterSetup(app: any) { app.set('case sensitive routing', true); app.set('strict routing', true); }\n",
    };
    const errors = inspectAiRoutePolicyBoundary(hidden);
    assert.ok(errors.some((e) => e.includes('case sensitive routing')));
    assert.ok(errors.some((e) => e.includes('strict routing')));
  });

  it('adversarial [8]: rejects missing, env-toggled, or disabled MANDATORY_SAFETY_AI_ACTIVATED gate', () => {
    const enabledLiteral = {
      ...baseline,
      aiBudget: baseline.aiBudget.replace('MANDATORY_SAFETY_AI_ACTIVATED = false as const', 'MANDATORY_SAFETY_AI_ACTIVATED = true as const'),
    };
    const envDriven = {
      ...baseline,
      aiBudget: baseline.aiBudget.replace('MANDATORY_SAFETY_AI_ACTIVATED = false as const', "MANDATORY_SAFETY_AI_ACTIVATED = process.env.MANDATORY_SAFETY_AI_LEGAL_APPROVED === 'true'"),
    };
    const safetyNoLock = {
      ...baseline,
      safetyService: baseline.safetyService.replace('if (!MANDATORY_SAFETY_AI_ACTIVATED)', 'if (false && !MANDATORY_SAFETY_AI_ACTIVATED)'),
    };
    assert.ok(inspectAiRoutePolicyBoundary(enabledLiteral).some((e) => e.includes('MANDATORY_SAFETY_AI_ACTIVATED')));
    assert.ok(inspectAiRoutePolicyBoundary(envDriven).some((e) => e.includes('MANDATORY_SAFETY_AI_ACTIVATED')));
    assert.ok(inspectAiRoutePolicyBoundary(safetyNoLock).some((e) => e.includes('safety_screening_unavailable')));
  });

  it('adversarial [9]: fails closed on TypeScript parse errors', () => {
    const broken = {
      ...baseline,
      server: baseline.server + '\nfunction broken( { return ;;;;\n',
    };
    const errors = inspectAiRoutePolicyBoundary(broken);
    assert.ok(errors.some((e) => e.includes('parse error')));
  });

  it('CR-02: rejects any Express Router() missing caseSensitive:true or strict:true (including aliased Router)', () => {
    const mutatedRouters = {
      ...baseline.routerFiles,
      'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
        'Router({ caseSensitive: true, strict: true })',
        'Router()',
      ),
    };
    const errors = inspectAiRoutePolicyBoundary({ ...baseline, routerFiles: mutatedRouters });
    assert.ok(errors.some((e) => e.includes('caseSensitive: true, strict: true')));
  });

  it('RR-03 [1]: detects a newly added router in a previously unscanned directory under src/server/**', () => {
    const unmountedRouterFile = "import { Router } from 'express';\nexport function createShadowRouter() { const r = Router(); r.get('/shadow/:id', () => {}); return r; }\n";
    const errors = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/experimental/shadowRouter.ts': unmountedRouterFile,
      },
    });
    assert.ok(errors.some((e) => e.includes('src/server/experimental/shadowRouter.ts') && e.includes('caseSensitive: true, strict: true')));
    assert.ok(errors.some((e) => e.includes('createShadowRouter') && e.includes('no resolved static app.use')));
  });

  it('RR-03 [2]: resolves multiple routers in diditKyc.ts to their distinct AST mount prefixes (/api/webhooks, /internal/kyc, /api/kyc)', () => {
    const mutatedDidit = baseline.routerFiles['src/server/verification/diditKyc.ts'].replace(
      "router.get('/status',",
      "router.get('/sessions/:sessionId', (_req, res) => res.json({}));\n  router.get('/status',",
    );
    const errors = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/verification/diditKyc.ts': mutatedDidit,
      },
    });
    // Must resolve under /api/kyc/sessions/:sessionId (NOT /api/webhooks/sessions/:sessionId)
    assert.ok(errors.some((e) => e.includes('/api/kyc/sessions/:sessionId')));
    assert.ok(!errors.some((e) => e.includes('/api/webhooks/sessions/:sessionId')));
  });

  it('RR-03 [3]: detects a new inline parameterized route in server.ts missing from routePolicy.ts', () => {
    const withInlineParam = baseline.server.replace(
      'app.get("/api/quota", handleQuota);',
      'app.get("/api/quota", handleQuota);\n  app.get("/api/inline-items/:itemId", (_req, res) => res.json({}));',
    );
    const errors = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: withInlineParam,
    });
    assert.ok(errors.some((e) => e.includes('/api/inline-items/:itemId')));
  });

  it('RR-03 [4]: rejects early path-hygiene guard replaced by comments or dead if (false && ...) branches', () => {
    const commentOnly = baseline.server.replace(
      /if \(hasMalformedApiPath\(rawPathname\)\) \{[\s\S]*?return next\(\);\s*\}\);/,
      "// hasMalformedApiPath hasTrailingSlashApiPath hasUppercaseStaticApiSegment targetsProtectedNamespace\n    return next();\n  });",
    );
    const deadBranchGuard = baseline.server.replace(
      'if (hasMalformedApiPath(rawPathname)) {',
      'if (false && hasMalformedApiPath(rawPathname)) {',
    );
    assert.ok(inspectAiRoutePolicyBoundary({ ...baseline, server: commentOnly }).some((e) => e.includes('active early path-hygiene guard')));
    assert.ok(inspectAiRoutePolicyBoundary({ ...baseline, server: deadBranchGuard }).some((e) => e.includes('active early path-hygiene guard')));
  });

  it('RR-03 [5]: fails closed when a router is mounted with a dynamic or unresolved prefix in server.ts', () => {
    const dynamicMount = baseline.server.replace(
      "app.use('/api/webhooks', createWebhooksRouter());",
      "const dynPrefix = '/api/webhooks';\n  app.use(dynPrefix, createWebhooksRouter());",
    );
    const errors = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: dynamicMount,
    });
    assert.ok(errors.some((e) => e.includes('server.ts:') && e.includes('createWebhooksRouter') && e.includes('unresolved, dynamic, parameterized, or wildcard mount prefix')));
  });

  it('FINDING-01: accepts checked-in verification-routes.ts with all 5 canonical /api/verification/* paths, fails closed on dynamic iterables, and catches undeclared params', () => {
    assert.deepEqual(inspectAiRoutePolicyBoundary(baseline), []);
    const { routes, errors } = resolveCanonicalRouterRoutes({
      server: baseline.server,
      routerFiles: baseline.routerFiles,
    });
    assert.deepEqual(errors, []);
    for (const expectedPath of [
      '/api/verification/verify',
      '/api/verification/status',
      '/api/verification/challenge',
      '/api/verification/submit',
      '/api/verification/decide',
    ]) {
      assert.ok(routes.includes(expectedPath), `expected canonical route ${expectedPath} to be discovered`);
    }

    // Dynamic iterable must still fail closed
    const dynamicLoopVerification = {
      ...baseline.routerFiles,
      'src/server/verification-routes.ts': "import { Router } from 'express';\nexport const verificationRouter = Router({ caseSensitive: true, strict: true });\nfor (const p of getPaths()) { verificationRouter.all(p, (_req, res) => res.sendStatus(410)); }\n",
    };
    const dynErrors = inspectAiRoutePolicyBoundary({ ...baseline, routerFiles: dynamicLoopVerification });
    assert.ok(dynErrors.some((e) => e.includes('dynamic/non-literal route path')));

    // Adding an undeclared parameterized route to verification-routes.ts must fail parity
    const extraParamVerification = {
      ...baseline.routerFiles,
      'src/server/verification-routes.ts': baseline.routerFiles['src/server/verification-routes.ts']
        + "\nverificationRouter.all('/verify/:ticketId', (_req, res) => res.sendStatus(410));\n",
    };
    const paramErrors = inspectAiRoutePolicyBoundary({ ...baseline, routerFiles: extraParamVerification });
    assert.ok(paramErrors.some((e) => e.includes('/api/verification/verify/:ticketId')));
  });

  it('FINDING-04 [A & 9]: fails closed when 0 routers are discovered and still enforces inline route parity and stale policy detection', () => {
    const emptyErrors = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {},
    });
    assert.ok(emptyErrors.some((e) => e.includes('router discovery found 0 Express routers')));
    assert.ok(emptyErrors.some((e) => e.includes('stale DYNAMIC_PARAM_ROUTE_PATTERNS entry')));

    // Inline parameterized route in server.ts is STILL detected even when routerFiles is empty
    const inlineWithEmptyRouters = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app.get("/api/inline-orphan/:orphanId", (_req, res) => res.json({}));',
      ),
      routerFiles: {},
    });
    assert.ok(inlineWithEmptyRouters.some((e) => e.includes('/api/inline-orphan/:orphanId')));
  });

  it('FINDING-04 [B]: detects exported arrow factories, function-expression factories, default-exported routers, and separate export declarations', () => {
    const arrowUnmounted = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/arrowRouter.ts': "import { Router } from 'express';\nexport const createArrowRouter = () => { const r = Router({ caseSensitive: true, strict: true }); r.get('/arrow/:id', () => {}); return r; };\n",
      },
    });
    assert.ok(arrowUnmounted.some((e) => e.includes('createArrowRouter') && e.includes('no resolved static app.use')));

    const fnExprUnmounted = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/fnExprRouter.ts': "import { Router } from 'express';\nexport const createExprRouter = function() { const r = Router({ caseSensitive: true, strict: true }); r.get('/expr/:id', () => {}); return r; };\n",
      },
    });
    assert.ok(fnExprUnmounted.some((e) => e.includes('createExprRouter') && e.includes('no resolved static app.use')));

    const defaultUnmounted = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/defaultRouter.ts': "import { Router } from 'express';\nconst r = Router({ caseSensitive: true, strict: true });\nr.get('/def/:id', () => {});\nexport default r;\n",
      },
    });
    assert.ok(defaultUnmounted.some((e) => e.includes('defaultRouter.ts') && e.includes('no resolved static app.use')));

    const separateExportUnmounted = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/sepExportRouter.ts': "import { Router } from 'express';\nconst sepRouter = Router({ caseSensitive: true, strict: true });\nsepRouter.get('/sep/:id', () => {});\nexport { sepRouter };\n",
      },
    });
    assert.ok(separateExportUnmounted.some((e) => e.includes('sepRouter') && e.includes('no resolved static app.use')));

    // Default-imported router mounted statically in server.ts resolves and enforces route parity
    const mountedDefaultServer = "import defaultRouter from './src/server/routes/defaultRouter';\n"
      + baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app.use("/api/def-mount", defaultRouter);',
      );
    const mountedDefaultErrors = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: mountedDefaultServer,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/defaultRouter.ts': "import { Router } from 'express';\nconst r = Router({ caseSensitive: true, strict: true });\nr.get('/items/:id', () => {});\nexport default r;\n",
      },
    });
    assert.ok(mountedDefaultErrors.some((e) => e.includes('/api/def-mount/items/:id')));
    assert.ok(!mountedDefaultErrors.some((e) => e.includes('defaultRouter.ts') && e.includes('no resolved static app.use')));
  });

  it('FINDING-04 [C]: resolves nested router.use("/sub", childRouter) prefixes into parity and fails closed on dynamic nested mounts', () => {
    const nestedHealth = baseline.routerFiles['src/server/routes/health.ts'].replace(
      "router.get('/health',",
      "const child = Router({ caseSensitive: true, strict: true });\n  child.get('/nested-item/:nestedId', (_req, res) => res.json({}));\n  router.use('/sub', child);\n  router.get('/health',",
    );
    const nestedErrors = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': nestedHealth,
      },
    });
    assert.ok(nestedErrors.some((e) => e.includes('/api/sub/nested-item/:nestedId')));

    const dynamicNestedHealth = baseline.routerFiles['src/server/routes/health.ts'].replace(
      "router.get('/health',",
      "const child = Router({ caseSensitive: true, strict: true });\n  const dynSub = '/sub';\n  router.use(dynSub, child);\n  router.get('/health',",
    );
    const dynNestedErrors = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': dynamicNestedHealth,
      },
    });
    assert.ok(dynNestedErrors.some((e) => e.includes('src/server/routes/health.ts') && e.includes('nested router mount uses unresolved, dynamic, parameterized, or wildcard mount prefix (fail-closed)')));
  });

  it('FINDING-04 [D]: enforces protected-namespace parameter parity for /internal/* and /vertraege/*', () => {
    const internalParam = baseline.routerFiles['src/server/complianceJobs.ts'].replace(
      "router.post('/drain',",
      "router.get('/jobs/:jobId', (_req, res) => res.json({}));\n  router.post('/drain',",
    );
    const internalErrors = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/complianceJobs.ts': internalParam,
      },
    });
    assert.ok(internalErrors.some((e) => e.includes('undeclared parameterized protected-namespace route') && e.includes('/internal/compliance/jobs/:jobId')));

    const vertraegeParam = baseline.routerFiles['src/server/contracts.ts'].replace(
      "router.get('/:action',",
      "router.get('/receipts/:receiptId', (_req, res) => res.json({}));\n  router.get('/:action',",
    );
    const vertraegeErrors = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/contracts.ts': vertraegeParam,
      },
    });
    assert.ok(vertraegeErrors.some((e) => e.includes('undeclared parameterized protected-namespace route') && e.includes('/vertraege/receipts/:receiptId')));
  });

  it('FINDING-04 [F4-01..F4-03]: extracts router.route(), app.route(), and route-builder variable registrations into parity', () => {
    const f401 = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "router.route('/hidden/:id').get((_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f401.some((e) => e.includes('missing DYNAMIC_PARAM_ROUTE_PATTERNS entry') && e.includes('/api/hidden/:id')));

    const f402 = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app.route("/api/inline-route/:itemId").get((_req, res) => res.json({}));',
      ),
    });
    assert.ok(f402.some((e) => e.includes('missing DYNAMIC_PARAM_ROUTE_PATTERNS entry') && e.includes('/api/inline-route/:itemId')));

    const f403 = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "const rt = router.route('/chained-builder/:id');\n  rt.get((_req, res) => res.json({})).post((_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f403.some((e) => e.includes('/api/chained-builder/:id')));
  });

  it('FINDING-04 [F4-04..F4-08]: extracts chained verb calls, chained middleware+route calls, chained nested/app mounts, and head()/options()', () => {
    const f404 = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "router.get('/ok-chain', (_req, res) => res.json({})).post('/hidden-chain/:id', (_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f404.some((e) => e.includes('/api/hidden-chain/:id')));

    const f405 = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "router.use((_req, _res, next) => next()).get('/after-mw/:id', (_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f405.some((e) => e.includes('/api/after-mw/:id')));

    const f406 = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "const childA = Router({ caseSensitive: true, strict: true });\n  const childB = Router({ caseSensitive: true, strict: true });\n  childB.get('/item/:id', (_req, res) => res.json({}));\n  router.use('/a', childA).use('/b', childB);\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f406.some((e) => e.includes('/api/b/item/:id')));

    const extraRouterSrc = "import { Router } from 'express';\nexport function createChainedAppRouter() { const r = Router({ caseSensitive: true, strict: true }); r.get('/x/:id', (_req, res) => res.json({})); return r; }\n";
    const f407Server = "import { createChainedAppRouter } from './src/server/routes/chainedAppRouter';\n"
      + baseline.server.replace(
        "app.use('/api', createFeedbackRouter({ getFirestore }));",
        "app.use('/api', createFeedbackRouter({ getFirestore })).use('/api/extra', createChainedAppRouter());",
      );
    const f407 = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: f407Server,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/chainedAppRouter.ts': extraRouterSrc,
      },
    });
    assert.ok(f407.some((e) => e.includes('/api/extra/x/:id')));
    assert.ok(!f407.some((e) => e.includes('createChainedAppRouter') && e.includes('no resolved static app.use')));

    const f408 = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "router.head('/probe/:id', (_req, res) => res.end());\n  router.options('/preflight/:id', (_req, res) => res.end());\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f408.some((e) => e.includes('/api/probe/:id')));
    assert.ok(f408.some((e) => e.includes('/api/preflight/:id')));
  });

  it('FINDING-04 [F4-09..F4-15]: enforces /internal & /vertraege chained/.route() parity, local router aliases, fail-closed dynamic/bracket/anonymous mounts, and positive controls', () => {
    const f409Internal = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/complianceJobs.ts': baseline.routerFiles['src/server/complianceJobs.ts'].replace(
          "router.post('/drain',",
          "router.route('/jobs/:jobId').get((_req, res) => res.json({}));\n  router.post('/drain',",
        ),
      },
    });
    assert.ok(f409Internal.some((e) => e.includes('undeclared parameterized protected-namespace route') && e.includes('/internal/compliance/jobs/:jobId')));

    const f409Vertraege = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/contracts.ts': baseline.routerFiles['src/server/contracts.ts'].replace(
          "router.get('/:action',",
          "router.use((_req, _res, next) => next()).get('/receipts/:id', (_req, res) => res.json({}));\n  router.get('/:action',",
        ),
      },
    });
    assert.ok(f409Vertraege.some((e) => e.includes('undeclared parameterized protected-namespace route') && e.includes('/vertraege/receipts/:id')));

    const f410Dyn = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "const dynPath = '/dyn/:id';\n  router.route(dynPath).get((_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f410Dyn.some((e) => e.includes('dynamic/non-literal route path fails closed')));

    const f410Arr = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "router.route(['/a', '/b/:id']).get((_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f410Arr.some((e) => e.includes('dynamic/non-literal route path fails closed')));

    const f411Router = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "router['post']('/bracket/:id', (_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f411Router.some((e) => e.includes('computed/bracket method dispatch on Express router')));

    const f411App = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app["get"]("/api/bracket/:id", (_req, res) => res.json({}));',
      ),
    });
    assert.ok(f411App.some((e) => e.includes('computed/bracket method dispatch on Express app')));

    const f412AnonChild = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "router.use('/sub', Router({ caseSensitive: true, strict: true }));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f412AnonChild.some((e) => e.includes('inline anonymous child router in router.use() fails closed')));

    const f413Alias = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "const alias = router;\n  alias.post('/aliased/:id', (_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f413Alias.some((e) => e.includes('/api/aliased/:id')));

    // F4-14 & F4-15 positive controls: baseline passes, and declared route via .route() passes cleanly
    assert.deepEqual(inspectAiRoutePolicyBoundary(baseline), []);
    const declaredRouteBuilder = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/chat.ts': baseline.routerFiles['src/server/routes/chat.ts'].replace(
          "router.get('/chats/:chatId',",
          "router.route('/chats/:chatId').get(",
        ),
      },
    });
    assert.deepEqual(declaredRouteBuilder, []);
  });

  it('FINDING-04 Residual [F4-R1 & F4-R2]: unwraps satisfies/type-assertion wrappers and audits local/inline Express routers in server.ts baueApp()', () => {
    // F4R-01: SatisfiesExpression on router
    const f4r01 = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "(router satisfies Router).get('/sat-hidden/:id', (_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f4r01.some((e) => e.includes('missing DYNAMIC_PARAM_ROUTE_PATTERNS entry') && e.includes('/api/sat-hidden/:id')));

    // F4R-02: TypeAssertionExpression (<Router>router)
    const f4r02 = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "(<Router>router).post('/ta-hidden/:id', (_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f4r02.some((e) => e.includes('missing DYNAMIC_PARAM_ROUTE_PATTERNS entry') && e.includes('/api/ta-hidden/:id')));

    // F4R-03: SatisfiesExpression & TypeAssertionExpression on Express app in server.ts
    const f4r03 = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  (app satisfies Express).get("/api/app-sat/:id", (_req, res) => res.json({}));\n  (<Express>app).get("/internal/app-ta/:id", (_req, res) => res.json({}));',
      ),
    });
    assert.ok(f4r03.some((e) => e.includes('/api/app-sat/:id')));
    assert.ok(f4r03.some((e) => e.includes('undeclared parameterized protected-namespace route') && e.includes('/internal/app-ta/:id')));

    // F4R-04: Local express.Router() in baueApp() with undeclared /api parameterized route
    const f4r04 = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  const localR = express.Router({ caseSensitive: true, strict: true });\n  localR.get("/local-hidden/:id", (_req, res) => res.json({}));\n  app.use("/api", localR);',
      ),
    });
    assert.ok(f4r04.some((e) => e.includes('missing DYNAMIC_PARAM_ROUTE_PATTERNS entry') && e.includes('/api/local-hidden/:id')));

    // F4R-05: Local express.Router() in baueApp() missing { caseSensitive: true, strict: true }
    const f4r05 = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  const weakR = express.Router();\n  weakR.get("/ok", (_req, res) => res.json({}));\n  app.use("/api", weakR);',
      ),
    });
    assert.ok(f4r05.some((e) => e.includes('server.ts: Router() must explicitly pass { caseSensitive: true, strict: true }')));

    // F4R-06: Inline anonymous express.Router() mounted in app.use()
    const f4r06 = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app.use("/api", express.Router({ caseSensitive: true, strict: true }));',
      ),
    });
    assert.ok(f4r06.some((e) => e.includes('server.ts (baueApp): inline anonymous child router in app.use() fails closed')));

    // F4R-07: Local express.Router() in baueApp() mounted under /vertraege and /internal
    const f4r07 = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  const localVer = express.Router({ caseSensitive: true, strict: true });\n  localVer.get("/hidden/:id", (_req, res) => res.json({}));\n  app.use("/vertraege", localVer);\n  const localInt = express.Router({ caseSensitive: true, strict: true });\n  localInt.post("/job/:id", (_req, res) => res.json({}));\n  app.use("/internal", localInt);',
      ),
    });
    assert.ok(f4r07.some((e) => e.includes('undeclared parameterized protected-namespace route') && e.includes('/vertraege/hidden/:id')));
    assert.ok(f4r07.some((e) => e.includes('undeclared parameterized protected-namespace route') && e.includes('/internal/job/:id')));

    // F4R-08 positive control: strict mounted local router with static route in baueApp() passes cleanly
    const f4r08Pos = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  const localSafe = express.Router({ caseSensitive: true, strict: true });\n  localSafe.get("/local-static-ok", (_req, res) => res.json({}));\n  app.use("/api", localSafe);',
      ),
    });
    assert.deepEqual(f4r08Pos, []);
  });

  it('FINDING-04 Residual [F4-R3]: inspects local/imported router helpers (including mountStripeRawBody) and fails closed on unresolved escapes', () => {
    // F4R-09: Local helper function registering a hidden parameterized route on router
    const f4r09 = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "function attachHidden(r: Router) { r.get('/helper-hidden/:id', (_req, res) => res.json({})); }\n  attachHidden(router);\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f4r09.some((e) => e.includes('missing DYNAMIC_PARAM_ROUTE_PATTERNS entry') && e.includes('/api/helper-hidden/:id')));

    // F4R-10: Unresolved external helper call & compound argument wrapper both fail closed
    const f4r10Direct = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "externalAttach(router);\n  router.get('/health',",
        ),
      },
    });
    const f4r10Compound = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "externalAttach({ r: router });\n  router.get('/health',",
        ),
      },
    });
    const f4r10AppUnknown = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'mountStripeRawBody(app);',
        'mountStripeRawBody(app);\n  unknownAppHelper(app);',
      ),
    });
    assert.ok(f4r10Direct.some((e) => e.includes('passing Express router "router" to unresolved helper call fails closed')));
    assert.ok(f4r10Compound.some((e) => e.includes('passing Express router "router" inside compound argument to unresolved helper call fails closed')));
    assert.ok(f4r10AppUnknown.some((e) => e.includes('passing Express app "app" to unresolved helper call fails closed')));

    // F4R-11: Smuggled route inside mountStripeRawBody(app) in src/server/routes/webhooks.ts is caught (no hardcoded exemption)
    const f4r11 = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/webhooks.ts': baseline.routerFiles['src/server/routes/webhooks.ts'].replace(
          "app.use('/api/webhooks/stripe',",
          "app.get('/api/stripe-smuggled/:id', (_req, res) => res.json({}));\n  app.use('/api/webhooks/stripe',",
        ),
      },
    });
    assert.ok(f4r11.some((e) => e.includes('missing DYNAMIC_PARAM_ROUTE_PATTERNS entry') && e.includes('/api/stripe-smuggled/:id')));
  });

  it('FINDING-04 Residual [F4-R4 & Resource Bounds]: detects direct/indirect mount cycles and enforces every declared iteration/depth/prefix bound deterministically', () => {
    // F4R-12: Direct local self-mount & direct factory self-mount cycle (both gate & resolveCanonicalRouterRoutes)
    const f4r12LocalSelf = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "router.use('/loop', router);\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f4r12LocalSelf.some((e) => e.includes('cyclic local router mount detected')));

    const directFactoryCycleFiles = {
      ...baseline.routerFiles,
      'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
        "router.get('/health',",
        "router.use('/loop', createHealthRouter(deps));\n  router.get('/health',",
      ),
    };
    const f4r12FactorySelf = inspectAiRoutePolicyBoundary({ ...baseline, routerFiles: directFactoryCycleFiles });
    const f4r12Canonical = resolveCanonicalRouterRoutes({ server: baseline.server, routerFiles: directFactoryCycleFiles });
    assert.ok(f4r12FactorySelf.some((e) => e.includes('cyclic nested router mount detected')));
    assert.ok(f4r12Canonical.errors.some((e) => e.includes('cyclic nested router mount detected')));

    // F4R-13: Indirect 2-file cross-mount cycle (health -> feedback -> health) + isolated local 2-var cycle
    const indirectCycleFiles = {
      ...baseline.routerFiles,
      'src/server/routes/health.ts': `import { createFeedbackRouter } from './feedback';\n${baseline.routerFiles['src/server/routes/health.ts'].replace(
        "router.get('/health',",
        "router.use('/fb', createFeedbackRouter({ getFirestore: deps.getFirestore }));\n  router.get('/health',",
      )}`,
      'src/server/routes/feedback.ts': `import { createHealthRouter } from './health';\n${baseline.routerFiles['src/server/routes/feedback.ts'].replace(
        "router.post('/feedback',",
        "router.use('/hl', createHealthRouter({ getFirestore }));\n  router.post('/feedback',",
      )}`,
    };
    const f4r13Indirect = inspectAiRoutePolicyBoundary({ ...baseline, routerFiles: indirectCycleFiles });
    const f4r13Canonical = resolveCanonicalRouterRoutes({ server: baseline.server, routerFiles: indirectCycleFiles });
    assert.ok(f4r13Indirect.some((e) => e.includes('cyclic nested router mount detected')));
    assert.ok(f4r13Canonical.errors.some((e) => e.includes('cyclic nested router mount detected')));

    const f4r13LocalMutual = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "const r1 = Router({ caseSensitive: true, strict: true });\n  const r2 = Router({ caseSensitive: true, strict: true });\n  r1.use('/b', r2);\n  r2.use('/a', r1);\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f4r13LocalMutual.some((e) => e.includes('cyclic local router mount detected')));

    // F4RB-01: MAX_SCOPE_ALIAS_ITERATIONS (32) overflow via reverse-ordered 40-step alias chain
    const reverseAliases = [];
    for (let i = 40; i >= 1; i -= 1) {
      reverseAliases.push(`const a${i} = ${i === 1 ? 'router' : `a${i - 1}`};`);
    }
    const f4rb01 = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          `${reverseAliases.join('\n  ')}\n  a40.get('/deep-alias', (_req, res) => res.json({}));\n  router.get('/health',`,
        ),
      },
    });
    assert.ok(f4rb01.some((e) => e.includes('router alias propagation exceeded bounded iteration limit (32) and failed closed')));

    // F4RB-02: MAX_HELPER_CALL_DEPTH (4) & recursive helper cycle
    const f4rb02Depth = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "function h6(r: Router) { r.get('/d6', (_req, res) => res.json({})); }\n  function h5(r: Router) { h6(r); }\n  function h4(r: Router) { h5(r); }\n  function h3(r: Router) { h4(r); }\n  function h2(r: Router) { h3(r); }\n  function h1(r: Router) { h2(r); }\n  h1(router);\n  router.get('/health',",
        ),
      },
    });
    const f4rb02Cycle = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "function rec(r: Router) { rec(r); }\n  rec(router);\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f4rb02Depth.some((e) => e.includes('router helper call depth exceeded limit (4) (fail-closed)')));
    assert.ok(f4rb02Cycle.some((e) => e.includes('recursive router helper cycle detected')));

    // Positive control within MAX_HELPER_CALL_DEPTH (4): 2-level sibling helper chain resolves cleanly
    // (no false positive on static route; parameterized route inside nested helper is still extracted into parity)
    const f4rb02WithinBoundStatic = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "function g2(r: Router) { r.get('/within-depth-ok', (_req, res) => res.json({})); }\n  function g1(r: Router) { g2(r); }\n  g1(router);\n  router.get('/health',",
        ),
      },
    });
    assert.deepEqual(f4rb02WithinBoundStatic, []);

    const f4rb02WithinBoundParam = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "function g2(r: Router) { r.get('/nested-helper-param/:id', (_req, res) => res.json({})); }\n  function g1(r: Router) { g2(r); }\n  g1(router);\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f4rb02WithinBoundParam.some((e) => e.includes('/api/nested-helper-param/:id')));
    assert.ok(!f4rb02WithinBoundParam.some((e) => e.includes('router helper call depth exceeded limit (4)')));

    // Negative control: unresolved helper call still fails closed independently
    const f4rb02Unresolved = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "unknownExternalHelper(router);\n  router.get('/health',",
        ),
      },
    });
    assert.ok(f4rb02Unresolved.some((e) => e.includes('unresolved helper call fails closed')));

    // F4RB-03: MAX_MOUNT_DEPTH (32) via forward-ordered 34-router chain (depth 33 > 32 in 1 pass)
    const depthChainFiles = { ...baseline.routerFiles };
    for (let i = 0; i <= 33; i += 1) {
      const nextImport = i < 33 ? `import { createM${i + 1} } from './m${i + 1}';\n` : '';
      const nextMount = i < 33 ? `r.use('/n${i}', createM${i + 1}());\n  ` : `r.get('/leaf', (_req, res) => res.json({}));\n  `;
      depthChainFiles[`src/server/routes/m${i}.ts`] = `import { Router } from 'express';\n${nextImport}export function createM${i}() {\n  const r = Router({ caseSensitive: true, strict: true });\n  ${nextMount}return r;\n}\n`;
    }
    const f4rb03Server = `import { createM0 } from './src/server/routes/m0';\n${baseline.server.replace(
      'app.get("/api/quota", handleQuota);',
      'app.get("/api/quota", handleQuota);\n  app.use("/api", createM0());',
    )}`;
    const f4rb03 = inspectAiRoutePolicyBoundary({ ...baseline, server: f4rb03Server, routerFiles: depthChainFiles });
    assert.ok(f4rb03.some((e) => e.includes('nested router mount depth exceeded limit (32) (fail-closed)')));

    // F4RB-04: MAX_PREFIXES_PER_DECL (256) via dense acyclic 9-level diamond DAG (2^9 = 512 > 256 at depth 9 <= 32)
    const diamondFiles = { ...baseline.routerFiles };
    for (let i = 0; i <= 9; i += 1) {
      const nextImport = i < 9 ? `import { createD${i + 1} } from './d${i + 1}';\n` : '';
      const nextMount = i < 9
        ? `r.use('/a', createD${i + 1}());\n  r.use('/b', createD${i + 1}());\n  `
        : `r.get('/leaf', (_req, res) => res.json({}));\n  `;
      diamondFiles[`src/server/routes/d${i}.ts`] = `import { Router } from 'express';\n${nextImport}export function createD${i}() {\n  const r = Router({ caseSensitive: true, strict: true });\n  ${nextMount}return r;\n}\n`;
    }
    const f4rb04Server = `import { createD0 } from './src/server/routes/d0';\n${baseline.server.replace(
      'app.get("/api/quota", handleQuota);',
      'app.get("/api/quota", handleQuota);\n  app.use("/api", createD0());',
    )}`;
    const f4rb04 = inspectAiRoutePolicyBoundary({ ...baseline, server: f4rb04Server, routerFiles: diamondFiles });
    assert.ok(f4rb04.some((e) => e.includes('nested router mount prefix expansion exceeded limit (256) (fail-closed)')));

    // F4RB-05: MAX_MOUNT_PROPAGATION_ITERATIONS (24) via reverse-ordered 26-router chain (depth 26 <= 32)
    const revChainFiles = { ...baseline.routerFiles };
    for (let i = 26; i >= 0; i -= 1) {
      const nextImport = i < 26 ? `import { createRev${i + 1} } from './rev${i + 1}';\n` : '';
      const nextMount = i < 26 ? `r.use('/r${i}', createRev${i + 1}());\n  ` : `r.get('/leaf', (_req, res) => res.json({}));\n  `;
      revChainFiles[`src/server/routes/rev${i}.ts`] = `import { Router } from 'express';\n${nextImport}export function createRev${i}() {\n  const r = Router({ caseSensitive: true, strict: true });\n  ${nextMount}return r;\n}\n`;
    }
    const f4rb05Server = `import { createRev0 } from './src/server/routes/rev0';\n${baseline.server.replace(
      'app.get("/api/quota", handleQuota);',
      'app.get("/api/quota", handleQuota);\n  app.use("/api", createRev0());',
    )}`;
    const f4rb05 = inspectAiRoutePolicyBoundary({ ...baseline, server: f4rb05Server, routerFiles: revChainFiles });
    assert.ok(f4rb05.some((e) => e.includes('nested router mount propagation exceeded bounded iteration limit (24) and failed closed')));

    // F4R-15 positive control: full checked-in repository baseline (incl. mountStripeRawBody(app)) passes cleanly
    assert.deepEqual(inspectAiRoutePolicyBoundary(baseline), []);
  });

  it('Condition A1: audits every non-test src/server/** file without regex pre-filtering and fails closed on missing core files, missing src/server/, invalid inputs, and parse errors', () => {
    // Corpus includes non-router helper modules (no regex pre-filter bypass)
    assert.ok('src/server/routePolicy.ts' in baseline.routerFiles);
    assert.ok('src/server/aiBudget.ts' in baseline.routerFiles);

    // Missing src/server/ directory fails closed in collectRouterFilesForAudit & runRoutePolicyBoundaryAudit
    const emptyTmp = mkdtempSync(path.join(os.tmpdir(), 'klar-f4-empty-'));
    try {
      assert.throws(() => collectRouterFilesForAudit(emptyTmp), /src\/server: required server source directory is missing/);
      const missingCoreErrors = runRoutePolicyBoundaryAudit(emptyTmp);
      assert.ok(missingCoreErrors.some((e) => e.includes('server.ts: required core boundary file is missing')));
      assert.ok(missingCoreErrors.some((e) => e.includes('src/server/routePolicy.ts: required core boundary file is missing')));
      assert.ok(missingCoreErrors.some((e) => e.includes('src/server: required server source directory is missing')));

      // Partial corpus with missing routePolicy.ts fails closed
      mkdirSync(path.join(emptyTmp, 'src/server/routes'), { recursive: true });
      writeFileSync(path.join(emptyTmp, 'server.ts'), baseline.server, 'utf8');
      const partialErrors = runRoutePolicyBoundaryAudit(emptyTmp);
      assert.ok(partialErrors.some((e) => e.includes('src/server/routePolicy.ts: required core boundary file is missing')));
    } finally {
      rmSync(emptyTmp, { recursive: true, force: true });
    }

    // Invalid non-string input fails closed
    const invalidInput = inspectAiRoutePolicyBoundary({ ...baseline, routePolicy: null });
    assert.ok(invalidInput.some((e) => e.includes('source must be a string')));

    // Parse error inside ANY router file fails closed in BOTH inspectAiRoutePolicyBoundary and resolveCanonicalRouterRoutes
    const parseErrFiles = {
      ...baseline.routerFiles,
      'src/server/brokenHelper.ts': 'export function bad( { const x = ;;;\n',
    };
    assert.ok(inspectAiRoutePolicyBoundary({ ...baseline, routerFiles: parseErrFiles }).some((e) => e.includes('parse error')));
    assert.ok(resolveCanonicalRouterRoutes({ server: baseline.server, routerFiles: parseErrFiles }).errors.some((e) => e.includes('parse error')));
  });

  it('Condition A2: enforces complete 3-namespace (/api, /internal, /vertraege) fallback isolation and Commit 2 defense-in-depth catch-all guard while accepting /vertraege index', () => {
    // Positive control: Commit 2 checked-in server.ts + contracts.ts (incl. static GET /vertraege index) passes cleanly
    assert.deepEqual(inspectAiRoutePolicyBoundary(baseline), []);
    const { routes, errors: canonErrors } = resolveCanonicalRouterRoutes({
      server: baseline.server,
      routerFiles: baseline.routerFiles,
    });
    assert.deepEqual(canonErrors, []);
    assert.ok(routes.includes('/vertraege'), 'Commit 2 static contract index route /vertraege must be resolved');

    // Mutation 1: removing /api terminal 404 barrier fails closed
    const noApiBarrier = baseline.server.replace(
      "app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API endpoint' }));",
      '// removed /api barrier',
    );
    assert.notEqual(noApiBarrier, baseline.server);
    assert.ok(
      inspectAiRoutePolicyBoundary({ ...baseline, server: noApiBarrier })
        .some((e) => e.includes('missing or misordered terminal 404 barrier for protected namespace "/api"')),
    );

    // Mutation 2: removing /internal terminal 404 barrier fails closed
    const noInternalBarrier = baseline.server.replace(
      /app\.use\('\/internal',[\s\S]*?Unknown internal endpoint'\s*\}\);\s*\}\);/,
      '// removed /internal barrier',
    );
    assert.notEqual(noInternalBarrier, baseline.server);
    assert.ok(
      inspectAiRoutePolicyBoundary({ ...baseline, server: noInternalBarrier })
        .some((e) => e.includes('missing or misordered terminal 404 barrier for protected namespace "/internal"')),
    );

    // Mutation 3: removing /vertraege terminal 404 barrier fails closed
    const noVertraegeBarrier = baseline.server.replace(
      /app\.use\('\/vertraege',[\s\S]*?Unknown contract endpoint'\s*\}\);\s*\}\);/,
      '// removed /vertraege barrier',
    );
    assert.notEqual(noVertraegeBarrier, baseline.server);
    assert.ok(
      inspectAiRoutePolicyBoundary({ ...baseline, server: noVertraegeBarrier })
        .some((e) => e.includes('missing or misordered terminal 404 barrier for protected namespace "/vertraege"')),
    );

    // Mutation 4: removing defense-in-depth targetsProtectedNamespace guard inside app.get('/{*path}') fails closed
    const noCatchAllGuard = baseline.server.replace(
      /if \(targetsProtectedNamespace\(extractRawPathname\(req\.originalUrl\)\)\) \{[\s\S]*?Unknown protected endpoint'\s*\}\);\s*\}/,
      '// removed defense-in-depth guard',
    );
    assert.notEqual(noCatchAllGuard, baseline.server);
    assert.ok(
      inspectAiRoutePolicyBoundary({ ...baseline, server: noCatchAllGuard })
        .some((e) => e.includes('missing active defense-in-depth targetsProtectedNamespace() 404 guard')),
    );

    // Mutation 5: global catch-all placed before protected router mounts fails closed
    const earlyCatchAll = baseline.server.replace(
      "app.use('/api/webhooks', createWebhooksRouter());",
      "app.get('/{*splat}', (_req, res) => res.send('early'));\n  app.use('/api/webhooks', createWebhooksRouter());",
    );
    assert.ok(
      inspectAiRoutePolicyBoundary({ ...baseline, server: earlyCatchAll })
        .some((e) => e.includes('global catch-all fallback "/{*splat}" registered before')),
    );

    // Mutation 6: global catch-all NEVER clears a stale DYNAMIC_PARAM_ROUTE_PATTERNS entry
    const stalePolicy = baseline.routePolicy.replace(
      "{ length: 2, staticSegments: { 0: 'chats' }, dynamicIndices: new Set([1]) },",
      "{ length: 2, staticSegments: { 0: 'chats' }, dynamicIndices: new Set([1]) },\n  { length: 2, staticSegments: { 0: 'ghost-stale' }, dynamicIndices: new Set([1]) },",
    );
    assert.ok(
      inspectAiRoutePolicyBoundary({ ...baseline, routePolicy: stalePolicy })
        .some((e) => e.includes('stale DYNAMIC_PARAM_ROUTE_PATTERNS entry') && e.includes('ghost-stale')),
    );
  });

  it('F4-ADV-01..03: detects uninitialized-then-assigned routers, IIFE/method factories, block-wrapped routes, comma/conditional receivers, containers, and express["Router"]()', () => {
    // F4-ADV-01: uninitialized `let router; router = Router(...)` in factory & top-level
    const uninitRouter = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          'const router = Router({ caseSensitive: true, strict: true });',
          'let router: Router;\n  router = Router({ caseSensitive: true, strict: true });\n  router.get("/uninit-hidden/:id", (_req, res) => res.json({}));',
        ),
      },
    });
    assert.ok(uninitRouter.some((e) => e.includes('/api/uninit-hidden/:id')));

    const conditionalRouterAssign = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          'const router = Router({ caseSensitive: true, strict: true });',
          'let router = Router({ caseSensitive: true, strict: true });\n  if (Math.random() > 0.5) { router = Router({ caseSensitive: true, strict: true }); }',
        ),
      },
    });
    assert.ok(conditionalRouterAssign.some((e) => e.includes('ambiguous/conditional Router() assignment')));

    // F4-ADV-02: inline IIFE & object/class-method factories + block-wrapped route in baueApp()
    const iifeFactory = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app.use("/api", (() => { const r = express.Router({ caseSensitive: true, strict: true }); r.get("/iife/:id", (_req, res) => res.json({})); return r; })());',
      ),
    });
    assert.ok(iifeFactory.some((e) => e.includes('unsupported IIFE Router() factory fails closed')));

    const methodFactory = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/methodFactory.ts': "import { Router } from 'express';\nexport class Box { build() { return Router({ caseSensitive: true, strict: true }); } }\n",
      },
    });
    assert.ok(methodFactory.some((e) => e.includes('unsupported object/class-method Router() factory fails closed')));

    const blockWrappedPreGuard = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        "app.set('strict routing', true);",
        "app.set('strict routing', true);\n  if (true) { app.get('/api/pre-guard/:id', (_req, res) => res.json({})); }",
      ),
    });
    assert.ok(blockWrappedPreGuard.some((e) => e.includes('active early path-hygiene guard')));
    assert.ok(blockWrappedPreGuard.some((e) => e.includes('/api/pre-guard/:id')));

    // F4-ADV-03: comma/conditional receivers, object/array router containers, and express['Router']()
    const commaRecv = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "(0, router).get('/comma-hidden/:id', (_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(commaRecv.some((e) => e.includes('obfuscated comma/conditional Express receiver')));

    const objContainer = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "const box = { r: router };\n  box.r.get('/boxed/:id', (_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(objContainer.some((e) => e.includes('storing Express router "router" in object container fails closed')));

    const bracketRouterCtor = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  const br = express["Router"]();\n  app.use("/api", br);',
      ),
    });
    assert.ok(bracketRouterCtor.some((e) => e.includes('server.ts: Router() must explicitly pass { caseSensitive: true, strict: true }')));
  });

  it('F4-ADV-04 & F4-ADV-05: enforces Express 5 methods, bracket m-search, wildcards/optional braces, spread args, middleware mount separation, and reassigned alias fail-closed', () => {
    // Express 5 HTTP method outside original 8-item set (e.g., `trace`)
    const traceMethod = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app.trace("/api/trace-hidden/:id", (_req, res) => res.end());',
      ),
    });
    assert.ok(traceMethod.some((e) => e.includes('/api/trace-hidden/:id')));

    // Bracket-notation `app['m-search']` and `router['m-search']` + dynamic `app[method]` fail closed
    const mSearchApp = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app["m-search"]("/api/ms", (_req, res) => res.end());',
      ),
    });
    const mSearchRouter = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "router['m-search']('/ms', (_req, res) => res.end());\n  router.get('/health',",
        ),
      },
    });
    assert.ok(mSearchApp.some((e) => e.includes('computed/bracket method dispatch on Express app')));
    assert.ok(mSearchRouter.some((e) => e.includes('computed/bracket method dispatch on Express router')));

    // Spread arguments `app.post(...args)` fail closed even with arguments.length === 1
    const spreadArgs = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  const routeArgs = ["/api/spread/:id", (_req: unknown, res: { end: () => void }) => res.end()] as const;\n  app.post(...routeArgs);',
      ),
    });
    assert.ok(spreadArgs.some((e) => e.includes('spread arguments in Express app.post() fail closed')));

    // Express 5 wildcard & optional-brace routes and middleware mounts in protected namespaces
    const apiSplat = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app.get("/api/*splat", (_req, res) => res.end());',
      ),
    });
    const apiBraceSplat = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app.get("/api/{*splat}", (_req, res) => res.end());',
      ),
    });
    const apiOptBrace = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app.get("/api/:file{.:ext}", (_req, res) => res.end());',
      ),
    });
    const routerInternalRest = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/complianceJobs.ts': baseline.routerFiles['src/server/complianceJobs.ts'].replace(
          "router.post('/drain',",
          "router.get('/*rest', (_req, res) => res.end());\n  router.post('/drain',",
        ),
      },
    });
    const apiUseWildcardMw = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app.use("/api/{*splat}", (_req, _res, next) => next());',
      ),
    });
    const routerUseParamMw = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/complianceJobs.ts': baseline.routerFiles['src/server/complianceJobs.ts'].replace(
          "router.post('/drain',",
          "router.use('/*rest', (_req, _res, next) => next());\n  router.post('/drain',",
        ),
      },
    });
    const nestedWildcardMount = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "const child = Router({ caseSensitive: true, strict: true });\n  router.use('/*wild', child);\n  router.get('/health',",
        ),
      },
    });

    assert.ok(apiSplat.some((e) => e.includes('undeclared Express 5 wildcard/optional-brace route "/api/*splat"')));
    assert.ok(apiBraceSplat.some((e) => e.includes('undeclared Express 5 wildcard/optional-brace route "/api/{*splat}"')));
    assert.ok(apiOptBrace.some((e) => e.includes('undeclared Express 5 wildcard/optional-brace route "/api/:file{.:ext}"')));
    assert.ok(routerInternalRest.some((e) => e.includes('undeclared Express 5 wildcard/optional-brace route "/internal/compliance/*rest"')));
    assert.ok(apiUseWildcardMw.some((e) => e.includes('parameterized/wildcard middleware mount "/api/{*splat}"')));
    assert.ok(routerUseParamMw.some((e) => e.includes('parameterized/wildcard middleware mount "/internal/compliance/*rest"')));
    assert.ok(nestedWildcardMount.some((e) => e.includes('nested router mount uses unresolved, dynamic, parameterized, or wildcard mount prefix')));

    // Path grammar unit checks & dedicated resource-bound overflow tests (MAX_PATH_LENGTH, MAX_PATH_TOKENS, MAX_BRACE_NESTING, MAX_CHAIN_DEPTH)
    assert.equal(classifyExpress5Path('/api/health').kind, 'static');
    assert.equal(classifyExpress5Path('/{*path}').isGlobalCatchAll, true);
    assert.equal(classifyExpress5Path('/api/(foo)').kind, 'unsupported');

    // MAX_PATH_LENGTH (512) overflow: 601 chars > 512
    const oversizedPath = `/${'a'.repeat(600)}`;
    assert.ok(oversizedPath.length > 512);
    const lenCheck = classifyExpress5Path(oversizedPath);
    assert.equal(lenCheck.kind, 'unsupported');
    assert.ok(lenCheck.reason.includes('route path length exceeded bound (512)'));
    const pathLenOverflow = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        `app.get("/api/quota", handleQuota);\n  app.get("${oversizedPath}", (_req, res) => res.end());`,
      ),
    });
    assert.ok(!pathLenOverflow.some((e) => e.includes('parse error')));
    assert.ok(pathLenOverflow.some((e) => e.includes('route path length exceeded bound (512)')));

    // MAX_PATH_TOKENS (64) overflow: 35 '/a' segments => 70 chars (<= 512) and 70 parsed tokens (35 '/' + 35 'a' > 64)
    const manyTokenPath = '/a'.repeat(35);
    const parsedTokenCount = manyTokenPath.match(/\/|[^/]+/g)?.length ?? 0;
    assert.ok(manyTokenPath.length <= 512, 'fixture must stay within MAX_PATH_LENGTH (512)');
    assert.equal(parsedTokenCount, 70);
    assert.ok(parsedTokenCount > 64, 'fixture must exceed MAX_PATH_TOKENS (64)');
    const tokCheck = classifyExpress5Path(manyTokenPath);
    assert.equal(tokCheck.kind, 'unsupported');
    assert.ok(tokCheck.reason.includes('route path token count exceeded bound (64)'));
    const pathTokensOverflow = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        `app.get("/api/quota", handleQuota);\n  app.get("${manyTokenPath}", (_req, res) => res.end());`,
      ),
    });
    assert.ok(!pathTokensOverflow.some((e) => e.includes('parse error')));
    assert.ok(pathTokensOverflow.some((e) => e.includes('route path token count exceeded bound (64)')));

    // MAX_BRACE_NESTING (1) overflow: nested '{{*nested}}' (depth 2 > 1)
    const nestedBracePath = '/api/{{*nested}}';
    const braceCheck = classifyExpress5Path(nestedBracePath);
    assert.equal(braceCheck.kind, 'unsupported');
    assert.ok(braceCheck.reason.includes('brace nesting exceeded bound (1)'));
    const braceNestOverflow = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        `app.get("/api/quota", handleQuota);\n  app.get("${nestedBracePath}", (_req, res) => res.end());`,
      ),
    });
    assert.ok(!braceNestOverflow.some((e) => e.includes('parse error')));
    assert.ok(braceNestOverflow.some((e) => e.includes('brace nesting exceeded bound (1)')));

    // MAX_CHAIN_DEPTH (32) overflow: 36-step chained router and app method calls (depth > 32)
    // Must emit the exact chain-depth-limit diagnostic, NOT the generic unknown-chain diagnostic.
    const deepRouterChain = `router${Array.from({ length: 36 }, (_, i) => `.get('/c${i}', (_req, res) => res.json({}))`).join('')};`;
    const routerChainOverflow = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          `${deepRouterChain}\n  router.get('/health',`,
        ),
      },
    });
    assert.ok(!routerChainOverflow.some((e) => e.includes('parse error')));
    assert.ok(routerChainOverflow.some((e) => e.includes('chained router call depth exceeded limit (32) (fail-closed)')));
    assert.ok(!routerChainOverflow.some((e) => e.includes('unresolved chained router call fails closed')));

    const deepAppChain = `app${Array.from({ length: 36 }, (_, i) => `.get('/api/c${i}', (_req, res) => res.json({}))`).join('')};`;
    const appChainOverflow = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        `app.get("/api/quota", handleQuota);\n  ${deepAppChain}`,
      ),
    });
    assert.ok(!appChainOverflow.some((e) => e.includes('parse error')));
    assert.ok(appChainOverflow.some((e) => e.includes('server.ts: chained app call depth exceeded limit (32) (fail-closed)')));
    assert.ok(!appChainOverflow.some((e) => e.includes('unresolved chained app call fails closed')));

    // Unknown-chain distinction: genuine unknown_chain cases emit the generic fail-closed
    // diagnostic and are NOT misclassified as MAX_CHAIN_DEPTH overflow.
    const routerUnknownChain = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "router.customChainHelper().get('/hidden-unknown-chain', (_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(!routerUnknownChain.some((e) => e.includes('parse error')));
    assert.ok(routerUnknownChain.some((e) => e.includes('unresolved chained router call fails closed')));
    assert.ok(!routerUnknownChain.some((e) => e.includes('chained router call depth exceeded limit (32)')));

    const appUnknownChain = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  app.customChainHelper().get("/api/hidden-unknown-chain", (_req, res) => res.end());',
      ),
    });
    assert.ok(!appUnknownChain.some((e) => e.includes('parse error')));
    assert.ok(appUnknownChain.some((e) => e.includes('server.ts: unresolved chained app call fails closed')));
    assert.ok(!appUnknownChain.some((e) => e.includes('chained app call depth exceeded limit (32)')));

    // MAX_ROUTE_STRING_EVAL_DEPTH (32) overflow in server.ts (inline route & middleware mount)
    // and in a mounted router file (concatenation & nested template expression).
    // Distinct from F3 MAX_STRING_EVAL_DEPTH and distinct from ordinary dynamic path errors.
    const deepServerConcatExpr = Array.from({ length: 36 }, (_, i) => (i === 0 ? "'/api'" : "'/s'")).join(' + ');
    const serverRouteStrDepthOverflow = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        `app.get("/api/quota", handleQuota);\n  app.get(${deepServerConcatExpr}, (_req, res) => res.end());`,
      ),
    });
    assert.ok(!serverRouteStrDepthOverflow.some((e) => e.includes('parse error')));
    assert.ok(serverRouteStrDepthOverflow.some((e) => e.includes('static route/mount path string evaluation depth exceeded limit (32) (fail-closed)')));
    assert.ok(!serverRouteStrDepthOverflow.some((e) => e.includes('uses dynamic/non-literal route path (fail-closed)')));

    const serverMountStrDepthOverflow = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        `app.get("/api/quota", handleQuota);\n  app.use(${deepServerConcatExpr}, (_req, _res, next) => next());`,
      ),
    });
    assert.ok(!serverMountStrDepthOverflow.some((e) => e.includes('parse error')));
    assert.ok(serverMountStrDepthOverflow.some((e) => e.includes('static route/mount path string evaluation depth exceeded limit (32) (fail-closed)')));
    assert.ok(!serverMountStrDepthOverflow.some((e) => e.includes('dynamic middleware mount path fails closed')));

    const deepRouterConcatExpr = Array.from({ length: 36 }, () => "'/r'").join(' + ');
    const routerConcatStrDepthOverflow = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          `router.get(${deepRouterConcatExpr}, (_req, res) => res.json({}));\n  router.get('/health',`,
        ),
      },
    });
    assert.ok(!routerConcatStrDepthOverflow.some((e) => e.includes('parse error')));
    assert.ok(routerConcatStrDepthOverflow.some((e) => e.includes('static route/mount path string evaluation depth exceeded limit (32) (fail-closed)')));
    assert.ok(!routerConcatStrDepthOverflow.some((e) => e.includes('dynamic/non-literal route path fails closed on route parity')));

    let deepTemplateExpr = "'/t'";
    for (let d = 0; d < 35; d += 1) {
      deepTemplateExpr = `\`\${${deepTemplateExpr}}\``;
    }
    const routerTemplateStrDepthOverflow = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          `router.get(${deepTemplateExpr}, (_req, res) => res.json({}));\n  router.get('/health',`,
        ),
      },
    });
    assert.ok(!routerTemplateStrDepthOverflow.some((e) => e.includes('parse error')));
    assert.ok(routerTemplateStrDepthOverflow.some((e) => e.includes('static route/mount path string evaluation depth exceeded limit (32) (fail-closed)')));
    assert.ok(!routerTemplateStrDepthOverflow.some((e) => e.includes('dynamic/non-literal route path fails closed on route parity')));

    // Contrast: genuinely dynamic path expressions still emit dynamic/non-literal errors, NOT depth overflow
    const ordinaryDynamicServerPath = inspectAiRoutePolicyBoundary({
      ...baseline,
      server: baseline.server.replace(
        'app.get("/api/quota", handleQuota);',
        'app.get("/api/quota", handleQuota);\n  const dynSeg = "x";\n  app.get("/api/" + dynSeg, (_req, res) => res.end());',
      ),
    });
    assert.ok(!ordinaryDynamicServerPath.some((e) => e.includes('parse error')));
    assert.ok(ordinaryDynamicServerPath.some((e) => e.includes('uses dynamic/non-literal route path (fail-closed)')));
    assert.ok(!ordinaryDynamicServerPath.some((e) => e.includes('static route/mount path string evaluation depth exceeded limit (32)')));

    const ordinaryDynamicRouterPath = inspectAiRoutePolicyBoundary({
      ...baseline,
      routerFiles: {
        ...baseline.routerFiles,
        'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
          "router.get('/health',",
          "const dynSeg = 'x';\n  router.get('/' + dynSeg, (_req, res) => res.json({}));\n  router.get('/health',",
        ),
      },
    });
    assert.ok(!ordinaryDynamicRouterPath.some((e) => e.includes('parse error')));
    assert.ok(ordinaryDynamicRouterPath.some((e) => e.includes('dynamic/non-literal route path fails closed on route parity')));
    assert.ok(!ordinaryDynamicRouterPath.some((e) => e.includes('static route/mount path string evaluation depth exceeded limit (32)')));

    // F4-ADV-05: reassigned router alias fails closed in BOTH inspectAiRoutePolicyBoundary and resolveCanonicalRouterRoutes
    const reassignedAliasFiles = {
      ...baseline.routerFiles,
      'src/server/routes/health.ts': baseline.routerFiles['src/server/routes/health.ts'].replace(
        "router.get('/health',",
        "const child = Router({ caseSensitive: true, strict: true });\n  router.use('/sub', child);\n  let alias = router;\n  alias = child;\n  alias.get('/misattributed/:id', (_req, res) => res.json({}));\n  router.get('/health',",
      ),
    };
    assert.ok(inspectAiRoutePolicyBoundary({ ...baseline, routerFiles: reassignedAliasFiles }).some((e) => e.includes('reassigned/ambiguous Express router alias "alias" fails closed')));
    assert.ok(resolveCanonicalRouterRoutes({ server: baseline.server, routerFiles: reassignedAliasFiles }).errors.some((e) => e.includes('reassigned/ambiguous Express router alias "alias" fails closed')));
  });
});
