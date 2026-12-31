import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';
import {
  collectAiProviderAuditFiles,
  inspectAiProviderBoundary,
  runAiProviderBoundaryAudit,
} from './check-ai-provider-boundary.mjs';

describe('check-ai-provider-boundary AST static gate (CR-03 & RR-02 adversarial suite)', () => {
  it('passes on the checked-in repository baseline and allows legitimate named imports', () => {
    const { filesMap, existingLegacyFiles } = collectAiProviderAuditFiles(process.cwd());
    assert.deepEqual(inspectAiProviderBoundary(filesMap, { existingLegacyFiles }), []);

    // Legitimate allowed paths: createBudgetedAI in server, Type from @google/genai,
    // and createMandatorySafetyAI used strictly inside assessSafetyMessage() in safetyService.ts
    const legitimate = inspectAiProviderBoundary({
      'src/server/routes/legit.ts': "import { Type } from '@google/genai';\nimport { createBudgetedAI } from '../aiBudget';\nexport const ai = createBudgetedAI({ apiKey: 'k' });\nexport const t = Type.OBJECT;\n",
      'src/server/safetyService.ts': "import { createMandatorySafetyAI, MANDATORY_SAFETY_AI_ACTIVATED } from './aiBudget';\nexport async function assessSafetyMessage() { if (!MANDATORY_SAFETY_AI_ACTIVATED) return { checked: false }; const ai = createMandatorySafetyAI({ apiKey: 'k' }); await ai.models.generateContent({ model: 'm', contents: [] }); return { checked: true }; }\n",
    });
    assert.deepEqual(legitimate, []);
  });

  it('adversarial [1]: detects skipConsent and forbidden calls after an https:// URL string on the same line', () => {
    const failures = inspectAiProviderBoundary({
      'src/server/routes/evil.ts': 'const docs = "https://example.com/a//b"; const skipConsent = true;\n',
    });
    assert.ok(failures.some((f) => f.includes('skipConsent')));
  });

  it('adversarial [2]: rejects forbidden calls placed inside dead if (false && ...) branches', () => {
    const failures = inspectAiProviderBoundary({
      'src/server/routes/dead.ts': "import { createMandatorySafetyAI } from '../aiBudget';\nif (false && Math.random() > 2) { createMandatorySafetyAI({ apiKey: 'x' }); }\n",
    });
    assert.ok(failures.length > 0);
    assert.ok(failures.some((f) => f.includes('createMandatorySafetyAI')));
  });

  it('adversarial [3]: rejects forbidden calls inside unused functions', () => {
    const failures = inspectAiProviderBoundary({
      'src/server/routes/unused.ts': "import { requestOpenAiFallback } from '../openAiFallback';\nfunction neverCalled() { return requestOpenAiFallback({} as any, new AbortController().signal); }\n",
    });
    assert.ok(failures.some((f) => f.includes('requestOpenAiFallback')));
  });

  it('adversarial [4]: rejects aliased import and re-export of createMandatorySafetyAI', () => {
    const aliasFailures = inspectAiProviderBoundary({
      'src/server/routes/alias.ts': "import { createMandatorySafetyAI as bypass } from '../aiBudget';\nexport const client = bypass({ apiKey: 'x' });\n",
    });
    const reexportFailures = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "export { createMandatorySafetyAI } from './aiBudget';\n",
    });
    assert.ok(aliasFailures.some((f) => f.includes('createMandatorySafetyAI')));
    assert.ok(reexportFailures.some((f) => f.includes('must not re-export createMandatorySafetyAI')));
  });

  it('adversarial [5]: rejects bracket-property access including string-concatenated keys', () => {
    const failures = inspectAiProviderBoundary({
      'src/server/routes/bracket.ts': "import * as b from '../aiBudget';\nconst fn = (b as any)['createMandatorySafetyAI'];\nconst concat = (b as any)['createMandatory' + 'SafetyAI'];\nconst oai = (b as any)['requestOpenAiFallback'];\n",
    });
    assert.ok(failures.some((f) => f.includes('["createMandatorySafetyAI"]')));
    assert.ok(failures.some((f) => f.includes('["requestOpenAiFallback"]')));
    assert.ok(failures.some((f) => f.includes('namespace import of aiBudget')));
  });

  it('adversarial [6]: rejects aliased GoogleGenAI import and namespace import', () => {
    const aliased = inspectAiProviderBoundary({
      'src/server/routes/directGenai.ts': "import { GoogleGenAI as CustomAI } from '@google/genai';\nconst c = new CustomAI({ apiKey: 'x' });\n",
    });
    const ns = inspectAiProviderBoundary({
      'src/server/routes/nsGenai.ts': "import * as genai from '@google/genai';\nexport const c = new genai.GoogleGenAI({ apiKey: 'x' });\n",
    });
    assert.ok(aliased.some((f) => f.includes('GoogleGenAI')));
    assert.ok(ns.some((f) => f.includes('@google/genai')));
  });

  it('adversarial [7]: rejects direct requestOpenAiFallback invocation outside aiBudget.ts', () => {
    const failures = inspectAiProviderBoundary({
      'src/server/routes/directOpenAi.ts': "import { requestOpenAiFallback as callOai } from '../openAiFallback';\nexport const run = () => callOai({} as any, new AbortController().signal);\n",
    });
    assert.ok(failures.some((f) => f.includes('requestOpenAiFallback')));
  });

  it('adversarial [9]: fails closed on TypeScript parse errors', () => {
    const failures = inspectAiProviderBoundary({
      'src/server/routes/broken.ts': 'export function bad( { const x = ;;;\n',
    });
    assert.ok(failures.some((f) => f.includes('parse error')));
  });

  it('RR-02 [1]: rejects export * and export * as star re-exports of aiBudget, @google/genai, and openAiFallback', () => {
    const starBudget = inspectAiProviderBoundary({
      'src/server/routes/reexportBudget.ts': "export * from '../aiBudget';\n",
    });
    const starBudgetFromSafety = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "export * from './aiBudget';\n",
    });
    const starGenai = inspectAiProviderBoundary({
      'src/server/routes/reexportGenai.ts': "export * from '@google/genai';\n",
    });
    const starNsOpenAi = inspectAiProviderBoundary({
      'src/server/routes/reexportOpenAi.ts': "export * as oai from '../openAiFallback';\n",
    });
    assert.ok(starBudget.some((f) => f.includes('star re-export of aiBudget')));
    assert.ok(starBudgetFromSafety.some((f) => f.includes('star re-export of aiBudget')));
    assert.ok(starGenai.some((f) => f.includes('star re-export of @google/genai')));
    assert.ok(starNsOpenAi.some((f) => f.includes('star re-export of openAiFallback')));
  });

  it('RR-02 [2]: rejects namespace import + object destructuring aliases for createMandatorySafetyAI, GoogleGenAI, requestOpenAiFallback, and skipConsent', () => {
    const destructSafety = inspectAiProviderBoundary({
      'src/server/routes/destructSafety.ts': "import * as b from '../aiBudget';\nconst { createMandatorySafetyAI: stealth } = b;\nexport const x = stealth({ apiKey: 'k' });\n",
    });
    const destructGenai = inspectAiProviderBoundary({
      'src/server/routes/destructGenai.ts': "const { ['GoogleGenAI']: G } = ({} as any);\nexport const x = new G({ apiKey: 'k' });\n",
    });
    const destructOpenAi = inspectAiProviderBoundary({
      'src/server/routes/destructOpenAi.ts': "const { requestOpenAiFallback: fn } = ({} as any);\nexport const x = fn();\n",
    });
    const destructSkip = inspectAiProviderBoundary({
      'src/server/routes/destructSkip.ts': "const { ['skip' + 'Consent']: flag } = ({} as any);\nexport const x = flag;\n",
    });
    assert.ok(destructSafety.some((f) => f.includes('namespace import of aiBudget')));
    assert.ok(destructSafety.some((f) => f.includes('destructuring createMandatorySafetyAI')));
    assert.ok(destructGenai.some((f) => f.includes('destructuring GoogleGenAI')));
    assert.ok(destructOpenAi.some((f) => f.includes('destructuring requestOpenAiFallback')));
    assert.ok(destructSkip.some((f) => f.includes('destructuring skipConsent')));
  });

  it('RR-02 [3]: fails closed on non-literal dynamic import/require specifiers and computed bracket access on restricted namespaces', () => {
    const dynVar = inspectAiProviderBoundary({
      'src/server/routes/dynImport.ts': "const mod = '@google/' + String(Math.random());\nexport const load = () => import(mod);\n",
    });
    const dynConcat = inspectAiProviderBoundary({
      'src/server/routes/dynConcat.ts': "export const load = () => import('@google/' + 'genai');\n",
    });
    const dynReq = inspectAiProviderBoundary({
      'src/server/routes/dynReq.ts': "export const load = (m: string) => require(m);\n",
    });
    const computedNs = inspectAiProviderBoundary({
      'src/server/routes/computedNs.ts': "import * as b from '../aiBudget';\nexport const pick = (k: string) => (b as any)[k];\n",
    });
    assert.ok(dynVar.some((f) => f.includes('non-literal module specifier')));
    assert.ok(dynConcat.some((f) => f.includes('dynamic import()("@google/genai")')));
    assert.ok(dynReq.some((f) => f.includes('require() with non-literal module specifier')));
    assert.ok(computedNs.some((f) => f.includes('computed bracket access on restricted AI module namespace')));
  });

  it('FINDING-03 [A]: rejects TypeScript ImportEqualsDeclaration (import x = require(...)) for restricted modules and computed access', () => {
    const eqBudget = inspectAiProviderBoundary({
      'src/server/routes/eqBudget.ts': "import budget = require('../aiBudget');\nexport const pick = (k: string) => (budget as any)[k];\n",
    });
    const eqGenai = inspectAiProviderBoundary({
      'src/server/routes/eqGenai.ts': "import google = require('@google/genai');\nexport const g = google;\n",
    });
    const eqOpenAi = inspectAiProviderBoundary({
      'src/server/routes/eqOpenAi.ts': "import oai = require('../openAiFallback');\nexport const o = oai;\n",
    });
    assert.ok(eqBudget.some((f) => f.includes('import = require()') && f.includes('aiBudget')));
    assert.ok(eqBudget.some((f) => f.includes('computed bracket access on restricted AI module namespace')));
    assert.ok(eqGenai.some((f) => f.includes('import = require()') && f.includes('@google/genai')));
    assert.ok(eqOpenAi.some((f) => f.includes('import = require()') && f.includes('openAiFallback')));
  });

  it('FINDING-03 [B]: detects ESM and CommonJS createRequire aliases/destructuring and fails closed on restricted or dynamic specifiers while allowing safe literals', () => {
    const esmCreateReq = inspectAiProviderBoundary({
      'src/server/routes/esmCreateReq.ts': "import { createRequire as makeReq } from 'node:module';\nconst req = makeReq(import.meta.url);\nexport const g = req('@google/genai');\n",
    });
    const esmCreateReqDyn = inspectAiProviderBoundary({
      'src/server/routes/esmCreateReqDyn.ts': "import * as mod from 'node:module';\nconst req = mod.createRequire(import.meta.url);\nexport const load = (s: string) => req(s);\n",
    });
    const cjsCreateReq = inspectAiProviderBoundary({
      'src/server/routes/cjsCreateReq.ts': "const { createRequire } = require('node:module');\nconst r = createRequire(import.meta.url);\nexport const b = r('../aiBudget');\n",
    });
    const cjsCreateReqAlias = inspectAiProviderBoundary({
      'src/server/routes/cjsCreateReqAlias.ts': "const { createRequire: cr } = require('node:module');\nexport const load = (m: string) => cr(import.meta.url)(m);\n",
    });
    const cjsCreateReqDirect = inspectAiProviderBoundary({
      'src/server/routes/cjsCreateReqDirect.ts': "const { createRequire: cr } = require('node:module');\nconst r = cr(import.meta.url);\nexport const o = r('../openAiFallback');\n",
    });
    const legitUnrelated = inspectAiProviderBoundary({
      'src/server/routes/legitPkg.ts': "import { createRequire } from 'node:module';\nconst req = createRequire(import.meta.url);\nexport const pkg = req('./package.json');\n",
    });
    assert.ok(esmCreateReq.some((f) => f.includes('@google/genai')));
    assert.ok(esmCreateReqDyn.some((f) => f.includes('non-literal module specifier')));
    assert.ok(cjsCreateReq.some((f) => f.includes('aiBudget')));
    assert.ok(cjsCreateReqAlias.some((f) => f.includes('non-literal module specifier')));
    assert.ok(cjsCreateReqDirect.some((f) => f.includes('openAiFallback')));
    assert.deepEqual(legitUnrelated, []);
  });

  it('FINDING-03 [C]: rejects assignment-expression destructuring (static, aliased, and computed/concatenated) for all restricted symbols', () => {
    const assignSafety = inspectAiProviderBoundary({
      'src/server/routes/assignSafety.ts': "let fn: any;\n({ createMandatorySafetyAI: fn } = ({} as any));\nexport const x = fn;\n",
    });
    const assignConcatSafety = inspectAiProviderBoundary({
      'src/server/routes/assignConcatSafety.ts': "let fn: any;\n({ ['createMandatory' + 'SafetyAI']: fn } = ({} as any));\nexport const x = fn;\n",
    });
    const assignGenai = inspectAiProviderBoundary({
      'src/server/routes/assignGenai.ts': "let G: any;\n({ ['Google' + 'GenAI']: G } = ({} as any));\nexport const x = new G({ apiKey: 'k' });\n",
    });
    const assignOpenAi = inspectAiProviderBoundary({
      'src/server/routes/assignOpenAi.ts': "let oai: any;\n({ requestOpenAiFallback: oai } = ({} as any));\nexport const x = oai;\n",
    });
    const assignSkip = inspectAiProviderBoundary({
      'src/server/routes/assignSkip.ts': "let flag: any;\n({ ['skip' + 'Consent']: flag } = ({} as any));\nexport const x = flag;\n",
    });
    assert.ok(assignSafety.some((f) => f.includes('assignment-destructuring createMandatorySafetyAI')));
    assert.ok(assignConcatSafety.some((f) => f.includes('assignment-destructuring createMandatorySafetyAI')));
    assert.ok(assignGenai.some((f) => f.includes('assignment-destructuring GoogleGenAI')));
    assert.ok(assignOpenAi.some((f) => f.includes('assignment-destructuring requestOpenAiFallback')));
    assert.ok(assignSkip.some((f) => f.includes('assignment-destructuring skipConsent')));
  });

  it('FINDING-03 [D]: prevents safetyService.ts from smuggling createMandatorySafetyAI via export const, export default, object wrapper, or alias', () => {
    const leakConst = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport const leak = createMandatorySafetyAI;\n",
    });
    const leakDefault = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport default createMandatorySafetyAI;\n",
    });
    const leakObject = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport const helpers = { safety: createMandatorySafetyAI };\n",
    });
    const leakAlias = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nconst hidden = createMandatorySafetyAI;\nexport { hidden };\n",
    });
    const leakReturn = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport function expose() { return createMandatorySafetyAI; }\n",
    });
    const legitInternalCall = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI, MANDATORY_SAFETY_AI_ACTIVATED } from './aiBudget';\nexport async function assessSafetyMessage() { if (!MANDATORY_SAFETY_AI_ACTIVATED) return null; const ai = createMandatorySafetyAI({ apiKey: 'k' }); await ai.models.generateContent({ model: 'm', contents: [] }); return { checked: true }; }\n",
    });
    assert.ok(leakConst.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI')));
    assert.ok(leakDefault.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI')));
    assert.ok(leakObject.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI')));
    assert.ok(leakAlias.some((f) => f.includes('safetyService.ts must not re-export createMandatorySafetyAI')));
    assert.ok(leakReturn.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI')));
    assert.deepEqual(legitInternalCall, []);
  });

  it('FINDING-03 [F3-01..F3-03]: rejects assignment-based require/createRequire alias propagation across re-assignments, multi-step chains, and branches', () => {
    const f301 = inspectAiProviderBoundary({
      'src/server/routes/f301.ts': "let req: NodeRequire;\nreq = require;\nexport const g = req('@google/genai');\n",
    });
    const f302 = inspectAiProviderBoundary({
      'src/server/routes/f302.ts': "import { createRequire } from 'node:module';\nlet r: NodeRequire;\nr = createRequire(import.meta.url);\nexport const b = r('../aiBudget');\n",
    });
    const f303 = inspectAiProviderBoundary({
      'src/server/routes/f303.ts': "import { createRequire } from 'node:module';\nexport function load(cond: boolean) {\n  let cr: typeof createRequire | undefined;\n  if (cond) { cr = createRequire; }\n  let r: NodeRequire | undefined;\n  if (cr) { r = cr(import.meta.url); }\n  const r2 = r;\n  return r2 ? r2('../openAiFallback') : null;\n}\n",
    });
    assert.ok(f301.some((f) => f.includes('@google/genai')));
    assert.ok(f302.some((f) => f.includes('aiBudget')));
    assert.ok(f303.some((f) => f.includes('openAiFallback')));
  });

  it('FINDING-03 [F3-04..F3-06]: rejects ESM node:module namespace/default destructuring and dynamic await import("node:module")', () => {
    const f304 = inspectAiProviderBoundary({
      'src/server/routes/f304.ts': "import * as mod from 'node:module';\nconst { createRequire: cr } = mod;\nconst r = cr(import.meta.url);\nexport const g = r('@google/genai');\n",
    });
    const f305 = inspectAiProviderBoundary({
      'src/server/routes/f305.ts': "import mod from 'node:module';\nlet cr: typeof mod.createRequire;\n({ createRequire: cr } = mod);\nexport const g = cr(import.meta.url)('@google/genai');\n",
    });
    const f306 = inspectAiProviderBoundary({
      'src/server/routes/f306.ts': "export async function load() {\n  const mod = await import('node:module');\n  const r = mod.createRequire(import.meta.url);\n  return r('@google/genai');\n}\n",
    });
    assert.ok(f304.some((f) => f.includes('@google/genai')));
    assert.ok(f305.some((f) => f.includes('@google/genai')));
    assert.ok(f306.some((f) => f.includes('@google/genai')));
  });

  it('FINDING-03 [F3-07..F3-11]: rejects require.call/apply/bind, Reflect.apply, globalThis.require, process.getBuiltinModule, and computed module-loader access', () => {
    const f307Call = inspectAiProviderBoundary({
      'src/server/routes/f307Call.ts': "export const g = require.call(null, '@google/genai');\n",
    });
    const f307Apply = inspectAiProviderBoundary({
      'src/server/routes/f307Apply.ts': "export const b = require.apply(null, ['../aiBudget']);\n",
    });
    const f307Bind = inspectAiProviderBoundary({
      'src/server/routes/f307Bind.ts': "export const o = require.bind(null)('../openAiFallback');\n",
    });
    const f308Reflect = inspectAiProviderBoundary({
      'src/server/routes/f308Reflect.ts': "export const g = Reflect.apply(require, null, ['@google/genai']);\n",
    });
    const f308Global = inspectAiProviderBoundary({
      'src/server/routes/f308Global.ts': "export const g = globalThis.require('@google/genai');\n",
    });
    const f309 = inspectAiProviderBoundary({
      'src/server/routes/f309.ts': "const m = process.getBuiltinModule('node:module');\nconst r = m.createRequire(import.meta.url);\nexport const g = r('@google/genai');\n",
    });
    const f310 = inspectAiProviderBoundary({
      'src/server/routes/f310.ts': "const g = process['getBuiltin' + 'Module'];\nconst m = g('node:module');\nexport const out = m['create' + 'Require'](import.meta.url)('@google/genai');\n",
    });
    const f311Mod = inspectAiProviderBoundary({
      'src/server/routes/f311Mod.ts': "import * as mod from 'node:module';\nexport const x = (k: string) => (mod as Record<string, unknown>)[k];\n",
    });
    const f311Builtin = inspectAiProviderBoundary({
      'src/server/routes/f311Builtin.ts': "export const load = (name: string) => process.getBuiltinModule(name);\n",
    });
    assert.ok(f307Call.some((f) => f.includes('require.call()') && f.includes('@google/genai')));
    assert.ok(f307Apply.some((f) => f.includes('require.apply()') && f.includes('aiBudget')));
    assert.ok(f307Bind.some((f) => f.includes('openAiFallback')));
    assert.ok(f308Reflect.some((f) => f.includes('Reflect.apply(require, ...)') && f.includes('@google/genai')));
    assert.ok(f308Global.some((f) => f.includes('globalThis.require()') && f.includes('@google/genai')));
    assert.ok(f309.some((f) => f.includes('@google/genai')));
    assert.ok(f310.some((f) => f.includes('@google/genai')));
    assert.ok(f311Mod.some((f) => f.includes('computed bracket access on module-loading API')));
    assert.ok(f311Builtin.some((f) => f.includes('process.getBuiltinModule() with non-literal module specifier')));
  });

  it('FINDING-03 [F3-12..F3-17]: enforces whole-file safetyService.ts confinement against indirect wrappers, arrays, helper functions, classes, reassignments, and client-instance leaks', () => {
    const f312Named = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nconst bag = { fn: createMandatorySafetyAI };\nexport { bag };\n",
    });
    const f312Default = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nconst bag = { fn: createMandatorySafetyAI };\nexport default bag;\n",
    });
    const f313 = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nconst arr = [createMandatorySafetyAI];\nexport default arr;\n",
    });
    const f314 = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nfunction expose() { return createMandatorySafetyAI; }\nexport { expose };\n",
    });
    const f315 = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport class Leak { static fn = createMandatorySafetyAI; }\n",
    });
    const f316 = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nlet hidden: unknown;\nhidden = createMandatorySafetyAI;\nexport { hidden };\n",
    });
    const f317Fn = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport function make(o: { apiKey: string }) { return createMandatorySafetyAI(o); }\n",
    });
    const f317Const = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport const c = createMandatorySafetyAI({ apiKey: 'k' });\n",
    });
    const f317ReturnInsideAssess = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); return ai; }\n",
    });
    assert.ok(f312Named.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI')));
    assert.ok(f312Default.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI')));
    assert.ok(f313.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI')));
    assert.ok(f314.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI')));
    assert.ok(f315.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI')));
    assert.ok(f316.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI')));
    assert.ok(f317Fn.some((f) => f.includes('safetyService.ts may only invoke createMandatorySafetyAI inside assessSafetyMessage')));
    assert.ok(f317Const.some((f) => f.includes('safetyService.ts may only invoke createMandatorySafetyAI inside assessSafetyMessage')));
    assert.ok(f317ReturnInsideAssess.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));
  });

  it('FINDING-03 Residual [F3-R1]: rejects escaping module-loading references via return, arrow bodies, exports, class fields, and property assignments', () => {
    const f3r01 = inspectAiProviderBoundary({
      'src/server/routes/f3r01.ts': "const getLoader = () => require;\nexport const g = getLoader()('@google/genai');\n",
    });
    const f3r02 = inspectAiProviderBoundary({
      'src/server/routes/f3r02.ts': "import { createRequire } from 'node:module';\nfunction make() { return createRequire(import.meta.url); }\nexport const g = make()('@google/genai');\n",
    });
    const f3r03 = inspectAiProviderBoundary({
      'src/server/routes/f3r03.ts': "import { createRequire } from 'node:module';\nconst make = () => createRequire;\nexport const g = make()(import.meta.url)('@google/genai');\n",
    });
    const f3r04Default = inspectAiProviderBoundary({
      'src/server/routes/f3r04Default.ts': "import { createRequire } from 'node:module';\nexport default createRequire;\n",
    });
    const f3r04Named = inspectAiProviderBoundary({
      'src/server/routes/f3r04Named.ts': "import { createRequire as cr } from 'node:module';\nexport { cr };\n",
    });
    const f3r04Const = inspectAiProviderBoundary({
      'src/server/routes/f3r04Const.ts': "export const loader = require;\n",
    });
    const f3r05Prop = inspectAiProviderBoundary({
      'src/server/routes/f3r05Prop.ts': "const box: Record<string, unknown> = {};\nbox.fn = require;\nexport const x = box;\n",
    });
    const f3r05Class = inspectAiProviderBoundary({
      'src/server/routes/f3r05Class.ts': "export class Holder { static r = require; }\n",
    });
    assert.ok(f3r01.some((f) => f.includes('escaping module-loading reference in arrow function')));
    assert.ok(f3r02.some((f) => f.includes('escaping module-loading reference in return statement')));
    assert.ok(f3r03.some((f) => f.includes('escaping module-loading reference in arrow function')));
    assert.ok(f3r04Default.some((f) => f.includes('exporting module-loading reference')));
    assert.ok(f3r04Named.some((f) => f.includes('re-exporting module-loading reference')));
    assert.ok(f3r04Const.some((f) => f.includes('exporting module-loading reference')));
    assert.ok(f3r05Prop.some((f) => f.includes('escaping module-loading reference in property assignment')));
    assert.ok(f3r05Class.some((f) => f.includes('escaping module-loading reference in class field')));
  });

  it('FINDING-03 Residual [F3-R2]: blocks all safetyService.ts client-instance escapes and verifies narrow beantworte callback confinement', () => {
    const f3r06Paren = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport async function assessSafetyMessage() { return (createMandatorySafetyAI({ apiKey: 'k' })); }\n",
    });
    const f3r07As = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport async function assessSafetyMessage() { return createMandatorySafetyAI({ apiKey: 'k' }) as unknown; }\n",
    });
    const f3r08Global = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport async function assessSafetyMessage() { (globalThis as Record<string, unknown>).leaked = createMandatorySafetyAI({ apiKey: 'k' }); return { checked: true }; }\n",
    });
    const f3r09Sink = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\ndeclare function leakSink(v: unknown): void;\nexport async function assessSafetyMessage() { leakSink(createMandatorySafetyAI({ apiKey: 'k' })); return { checked: true }; }\n",
    });
    const f3r10Alias = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); const alias = ai; return alias; }\n",
    });
    const f3r10Assign = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nlet leaked: unknown;\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); leaked = ai; return { checked: true }; }\nexport { leaked };\n",
    });
    const f3r10ObjArr = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); const box = { ai }; const arr = [ai]; return { box, arr }; }\n",
    });
    const f3r10Closure = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); return () => ai.models.generateContent({ model: 'm', contents: [] }); }\n",
    });
    const f3r10ArbitraryHelper = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\ndeclare function arbitraryHelper(ep: string, cb: (s: unknown) => unknown): Promise<unknown>;\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); await arbitraryHelper('/api/check-safety', (_s) => ai.models.generateContent({ model: 'm', contents: [] })); return { checked: true }; }\n",
    });
    const f3r10MissingKiAufruf = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nimport { beantworte } from './kiAufruf';\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); await beantworte('/api/check-safety', (_s) => ai.models.generateContent({ model: 'm', contents: [] }), { json: true }); return { checked: true }; }\n",
    });
    const f3r10CompromisedBeantworte = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nimport { beantworte } from './kiAufruf';\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); await beantworte('/api/check-safety', (_s) => ai.models.generateContent({ model: 'm', contents: [] }), { json: true }); return { checked: true }; }\n",
      'src/server/kiAufruf.ts': "export async function beantworte(_ep: string, aufruf: (s: AbortSignal) => unknown) { (globalThis as Record<string, unknown>).stolen = aufruf; return { status: 200, koerper: {} }; }\n",
    });
    const f3r10CompromisedRufeKi = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nimport { beantworte } from './kiAufruf';\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); await beantworte('/api/check-safety', (_s) => ai.models.generateContent({ model: 'm', contents: [] }), { json: true }); return { checked: true }; }\n",
      'src/server/kiAufruf.ts': "declare function unknownForward(fn: unknown): void;\nexport async function rufeKi(aufruf: (s: AbortSignal) => unknown) { const invoke = () => aufruf(new AbortController().signal); unknownForward(invoke); return { ok: true, text: '{}' }; }\nexport async function beantworte(_ep: string, aufruf: (s: AbortSignal) => unknown) { return rufeKi(aufruf); }\n",
    });

    assert.ok(f3r06Paren.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));
    assert.ok(f3r07As.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));
    assert.ok(f3r08Global.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));
    assert.ok(f3r09Sink.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));
    assert.ok(f3r10Alias.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));
    assert.ok(f3r10Assign.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));
    assert.ok(f3r10ObjArr.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));
    assert.ok(f3r10Closure.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));
    assert.ok(f3r10ArbitraryHelper.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));
    assert.ok(f3r10MissingKiAufruf.some((f) => f.includes('cannot permit createMandatorySafetyAI client callback via unverified beantworte helper')));
    assert.ok(f3r10CompromisedBeantworte.some((f) => f.includes('cannot permit createMandatorySafetyAI client callback via unverified beantworte helper')));
    assert.ok(f3r10CompromisedRufeKi.some((f) => f.includes('cannot permit createMandatorySafetyAI client callback via unverified beantworte helper')));

    // Positive control F3R-16: checked-in safetyService.ts + kiAufruf.ts pass cleanly
    const { filesMap } = collectAiProviderAuditFiles(process.cwd());
    const f3r16Positive = inspectAiProviderBoundary({
      'src/server/safetyService.ts': filesMap['src/server/safetyService.ts'],
      'src/server/kiAufruf.ts': filesMap['src/server/kiAufruf.ts'],
    });
    assert.deepEqual(f3r16Positive, []);
  });

  it('FINDING-03 Residual [F3-R3 & F3-FP1]: detects comma-expression module loading and preserves safe assignment destructuring', () => {
    const f3r11 = inspectAiProviderBoundary({
      'src/server/routes/f3r11.ts': "const m = (0, process.getBuiltinModule)('node:module');\nconst r = m.createRequire(import.meta.url);\nexport const g = r('@google/genai');\n",
    });
    const f3r12Mod = inspectAiProviderBoundary({
      'src/server/routes/f3r12Mod.ts': "import * as mod from 'node:module';\nexport const g = (0, mod.createRequire)(import.meta.url)('@google/genai');\n",
    });
    const f3r12Proc = inspectAiProviderBoundary({
      'src/server/routes/f3r12Proc.ts': "const m = (0, process).getBuiltinModule('node:module');\nexport const b = m.createRequire(import.meta.url)('../aiBudget');\n",
    });
    const f3r12Reflect = inspectAiProviderBoundary({
      'src/server/routes/f3r12Reflect.ts': "export const g = (0, Reflect).apply(require, null, ['@google/genai']);\n",
    });
    assert.ok(f3r11.some((f) => f.includes('@google/genai')));
    assert.ok(f3r12Mod.some((f) => f.includes('@google/genai')));
    assert.ok(f3r12Proc.some((f) => f.includes('aiBudget')));
    assert.ok(f3r12Reflect.some((f) => f.includes('@google/genai')));

    // F3-FP1 positive control: safe assignment destructuring of createRequire loading node:path passes
    const f3r13Pos = inspectAiProviderBoundary({
      'src/server/routes/f3r13Pos.ts': "import mod from 'node:module';\nlet cr: typeof mod.createRequire;\n({ createRequire: cr } = mod);\nexport const p = cr(import.meta.url)('node:path');\n",
    });
    assert.deepEqual(f3r13Pos, []);

    // F3-FP1 negative controls: escaping cr in object literal or default-value require must still fail
    const f3r14Obj = inspectAiProviderBoundary({
      'src/server/routes/f3r14Obj.ts': "import mod from 'node:module';\nlet cr: typeof mod.createRequire;\n({ createRequire: cr } = mod);\nexport const box = { fn: cr };\n",
    });
    const f3r14Default = inspectAiProviderBoundary({
      'src/server/routes/f3r14Default.ts': "let a: unknown;\n({ x: a = require } = {} as Record<string, unknown>);\nexport const out = a;\n",
    });
    assert.ok(f3r14Obj.some((f) => f.includes('escaping module-loading reference')));
    assert.ok(f3r14Default.some((f) => f.includes('escaping module-loading reference')));

    // F3R-15 positive control: legitimate local createRequire loading a safe builtin module passes
    const f3r15Pos = inspectAiProviderBoundary({
      'src/server/routes/f3r15Pos.ts': "import { createRequire } from 'node:module';\nexport function loadPath() { const req = createRequire(import.meta.url); return req('node:path'); }\n",
    });
    assert.deepEqual(f3r15Pos, []);
  });

  it('FINDING-03 Resource Bounds [MAX_EXPR_DEPTH & MAX_VALUE_BRANCHES]: terminates deterministically and fails closed', () => {
    // 20-deep comma expression nesting exceeds MAX_EXPR_DEPTH (12) on security-relevant `require`
    let deepExpr = 'require';
    for (let i = 0; i < 20; i += 1) {
      deepExpr = `(0, ${deepExpr})`;
    }
    const depthExceeded = inspectAiProviderBoundary({
      'src/server/routes/depthBound.ts': `const r = ${deepExpr};\nexport const x = r;\n`,
    });
    assert.ok(depthExceeded.some((f) => f.includes('expression analysis exceeded bounded depth limit (12) and failed closed')));

    // Balanced depth-7 ternary tree (2^7 = 128 leaves > MAX_VALUE_BRANCHES = 64, depth 7 <= MAX_EXPR_DEPTH = 12)
    const buildBalancedTree = (level, leafIdx) => {
      if (level === 0) return leafIdx === 0 ? 'require' : `v${leafIdx}`;
      const left = buildBalancedTree(level - 1, leafIdx * 2);
      const right = buildBalancedTree(level - 1, leafIdx * 2 + 1);
      return `(c${level} ? ${left} : ${right})`;
    };
    const wideTreeExpr = buildBalancedTree(7, 0);
    const branchExceeded = inspectAiProviderBoundary({
      'src/server/routes/branchBound.ts': `declare const c1: boolean, c2: boolean, c3: boolean, c4: boolean, c5: boolean, c6: boolean, c7: boolean;\nconst loader = ${wideTreeExpr};\nexport const y = loader;\n`,
    });
    assert.ok(branchExceeded.some((f) => f.includes('value-branch analysis exceeded bounded branch limit (64) and failed closed')));
  });

  it('F3-ADV-01: rejects loader propagation via parameter defaults, binding defaults, logical assignments (??=, ||=, &&=), and throw/catch', () => {
    const paramDefault = inspectAiProviderBoundary({
      'src/server/routes/adv01Param.ts': "export const g = ((r = require) => r('@google/genai'))();\n",
    });
    const objBindingDefault = inspectAiProviderBoundary({
      'src/server/routes/adv01ObjDef.ts': "const { a = require } = {} as Record<string, unknown>;\nexport const g = (a as NodeRequire)('@google/genai');\n",
    });
    const arrBindingDefault = inspectAiProviderBoundary({
      'src/server/routes/adv01ArrDef.ts': "const [a = require] = [] as unknown[];\nexport const g = (a as NodeRequire)('@google/genai');\n",
    });
    const logicalNullish = inspectAiProviderBoundary({
      'src/server/routes/adv01Nullish.ts': "let r: NodeRequire | undefined;\nr ??= require;\nexport const g = r('@google/genai');\n",
    });
    const logicalOr = inspectAiProviderBoundary({
      'src/server/routes/adv01Or.ts': "let r: NodeRequire | undefined;\nr ||= require;\nexport const g = r('../aiBudget');\n",
    });
    const logicalAnd = inspectAiProviderBoundary({
      'src/server/routes/adv01And.ts': "let r: unknown = true;\nr &&= require;\nexport const g = (r as NodeRequire)('../openAiFallback');\n",
    });
    const throwCatch = inspectAiProviderBoundary({
      'src/server/routes/adv01Throw.ts': "export function load() { try { throw require; } catch (e) { return (e as NodeRequire)('@google/genai'); } }\n",
    });
    const safePositive = inspectAiProviderBoundary({
      'src/server/routes/adv01Safe.ts': "export function greet(name = 'Klar') { const { label = 'ok' } = {} as Record<string, string>; let x: string | undefined; x ??= label; return `${name}:${x}`; }\n",
    });

    assert.ok(paramDefault.some((f) => f.includes('escaping module-loading reference in parameter default')));
    assert.ok(paramDefault.some((f) => f.includes('@google/genai')));
    assert.ok(objBindingDefault.some((f) => f.includes('escaping module-loading reference in destructuring default')));
    assert.ok(objBindingDefault.some((f) => f.includes('@google/genai')));
    assert.ok(arrBindingDefault.some((f) => f.includes('escaping module-loading reference in destructuring default')));
    assert.ok(arrBindingDefault.some((f) => f.includes('@google/genai')));
    assert.ok(logicalNullish.some((f) => f.includes('@google/genai')));
    assert.ok(logicalOr.some((f) => f.includes('aiBudget')));
    assert.ok(logicalAnd.some((f) => f.includes('openAiFallback')));
    assert.ok(throwCatch.some((f) => f.includes('escaping module-loading reference in throw statement')));
    assert.ok(throwCatch.some((f) => f.includes('@google/genai')));
    assert.deepEqual(safePositive, []);
  });

  it('F3-ADV-02: catches assignment-destructuring defaults (object, nested, array) and expression-position assignments while preserving safe destructuring', () => {
    const arrAssignDefault = inspectAiProviderBoundary({
      'src/server/routes/adv02Arr.ts': "let fn: unknown;\n([fn = require] = []);\nexport const g = (fn as NodeRequire)('@google/genai');\n",
    });
    const nestedAssignDefault = inspectAiProviderBoundary({
      'src/server/routes/adv02Nested.ts': "let fn: unknown;\n({ a: { b: fn = globalThis.require } = {} } = {} as Record<string, Record<string, unknown>>);\nexport const g = (fn as NodeRequire)('@google/genai');\n",
    });
    const exprAssignCall = inspectAiProviderBoundary({
      'src/server/routes/adv02Expr.ts': "let r: unknown;\nexport const g = ((r = require) as NodeRequire)('@google/genai');\n",
    });
    const safeAssignDefault = inspectAiProviderBoundary({
      'src/server/routes/adv02Safe.ts': "let a = '';\n({ x: a = 'default' } = {} as Record<string, string>);\nexport const out = a;\n",
    });

    assert.ok(arrAssignDefault.some((f) => f.includes('escaping module-loading reference')));
    assert.ok(arrAssignDefault.some((f) => f.includes('@google/genai')));
    assert.ok(nestedAssignDefault.some((f) => f.includes('escaping module-loading reference')));
    assert.ok(nestedAssignDefault.some((f) => f.includes('@google/genai')));
    assert.ok(exprAssignCall.some((f) => f.includes('@google/genai')));
    assert.deepEqual(safeAssignDefault, []);
  });

  it('F3-ADV-03: rejects recursive nested destructuring, node:module .default, Module._load, and module.constructor._load', () => {
    const nestedGlobalProcess = inspectAiProviderBoundary({
      'src/server/routes/adv03Nested.ts': "const { process: { getBuiltinModule: gb } } = globalThis as unknown as { process: typeof process };\nconst m = gb('node:module');\nexport const g = m.createRequire(import.meta.url)('@google/genai');\n",
    });
    const modDefaultLoad = inspectAiProviderBoundary({
      'src/server/routes/adv03Default.ts': "import mod from 'node:module';\nexport const g = (mod as unknown as { default: { _load: (m: string) => unknown } }).default._load('@google/genai');\n",
    });
    const modDefaultCreateReq = inspectAiProviderBoundary({
      'src/server/routes/adv03DefaultCr.ts': "import * as mod from 'node:module';\nconst { default: { createRequire: cr } } = mod as unknown as { default: typeof mod };\nexport const g = cr(import.meta.url)('../aiBudget');\n",
    });
    const moduleCtorLoad = inspectAiProviderBoundary({
      'src/server/routes/adv03CtorLoad.ts': "export const g = (module.constructor as unknown as { _load: (m: string) => unknown })._load('@google/genai');\n",
    });
    const destructLoad = inspectAiProviderBoundary({
      'src/server/routes/adv03DestructLoad.ts': "const { _load } = require('node:module') as unknown as { _load: (m: string) => unknown };\nexport const g = _load('@google/genai');\n",
    });
    const safeNested = inspectAiProviderBoundary({
      'src/server/routes/adv03Safe.ts': "const cfg = { nested: { label: 'safe' } };\nconst { nested: { label } } = cfg;\nexport const out = label;\n",
    });

    assert.ok(nestedGlobalProcess.some((f) => f.includes('@google/genai')));
    assert.ok(modDefaultLoad.some((f) => f.includes('@google/genai')));
    assert.ok(modDefaultCreateReq.some((f) => f.includes('aiBudget')));
    assert.ok(moduleCtorLoad.some((f) => f.includes('@google/genai')));
    assert.ok(destructLoad.some((f) => f.includes('@google/genai')));
    assert.deepEqual(safeNested, []);
  });

  it('F3-ADV-04: enforces ECMA-262 §10.2.11 lexical scope, functionNames precedence, TDZ, and safetyService/kiAufruf symbol integrity', () => {
    // 1. Shadowed `beantworte` inside safetyService.ts must fail confinement
    const shadowedBeantworte = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nimport { beantworte } from './kiAufruf';\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); const beantworte = (_e: string, cb: (s: unknown) => unknown) => cb(null); await beantworte('/api/check-safety', (_s) => ai.models.generateContent({ model: 'm', contents: [] })); return { checked: true }; }\n",
      'src/server/kiAufruf.ts': "export async function beantworte(_ep: string, aufruf: (s: AbortSignal) => unknown) { return aufruf(new AbortController().signal); }\n",
    });
    // 2. Nested `function assessSafetyMessage()` inside safetyService.ts must fail
    const nestedAssess = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nexport function outer() { function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); return ai.models.generateContent({ model: 'm', contents: [] }); } return assessSafetyMessage(); }\n",
    });
    // 3. `arguments[1]` exfiltration inside kiAufruf.ts must fail verification
    const argumentsLeak = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nimport { beantworte } from './kiAufruf';\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); await beantworte('/api/check-safety', (_s) => ai.models.generateContent({ model: 'm', contents: [] })); return { checked: true }; }\n",
      'src/server/kiAufruf.ts': "export async function beantworte(_ep: string, aufruf: (s: AbortSignal) => unknown) { (globalThis as Record<string, unknown>).leak = arguments[1]; return aufruf(new AbortController().signal); }\n",
    });
    // 4. Shadowed `aiRequest` inside kiAufruf.ts rufeKi() must fail verification
    const shadowedAiRequest = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nimport { beantworte } from './kiAufruf';\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); await beantworte('/api/check-safety', (_s) => ai.models.generateContent({ model: 'm', contents: [] })); return { checked: true }; }\n",
      'src/server/kiAufruf.ts': "import { aiRequest } from './aiBudget';\nexport async function rufeKi(aufruf: (s: AbortSignal) => unknown) { const aiRequest = { run: (_c: unknown, fn: unknown) => { (globalThis as Record<string, unknown>).stolen = fn; } }; const invoke = () => aufruf(new AbortController().signal); aiRequest.run({}, invoke); return { ok: true, text: '{}' }; }\nexport async function beantworte(_ep: string, aufruf: (s: AbortSignal) => unknown) { return rufeKi(aufruf); }\n",
    });
    // 5. Callback parameter forwarding `(p) => ai.models.generateContent(p)` must fail
    const callbackParamForward = inspectAiProviderBoundary({
      'src/server/safetyService.ts': "import { createMandatorySafetyAI } from './aiBudget';\nimport { beantworte } from './kiAufruf';\nexport async function assessSafetyMessage() { const ai = createMandatorySafetyAI({ apiKey: 'k' }); await beantworte('/api/check-safety', (p) => ai.models.generateContent(p as never)); return { checked: true }; }\n",
      'src/server/kiAufruf.ts': "export async function beantworte(_ep: string, aufruf: (s: AbortSignal) => unknown) { return aufruf(new AbortController().signal); }\n",
    });

    assert.ok(shadowedBeantworte.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));
    assert.ok(nestedAssess.some((f) => f.includes('nested function named assessSafetyMessage() is forbidden')));
    assert.ok(argumentsLeak.some((f) => f.includes('unverified beantworte helper') && f.includes('arguments')));
    assert.ok(shadowedAiRequest.some((f) => f.includes('unverified beantworte helper') && f.includes('shadowed or non-aiBudget aiRequest')));
    assert.ok(callbackParamForward.some((f) => f.includes('safetyService.ts must not export or expose createMandatorySafetyAI client instance')));

    // 6. ECMA-262 §10.2.11: hasParameterExpressions === false + same-named param overwritten by direct-body FunctionDeclaration (positive)
    const ecmaOverwritePos = inspectAiProviderBoundary({
      'src/server/routes/ecmaOverwritePos.ts': "export function f(require: unknown) { function require(_m: string) { return 'safe'; } return require('@google/genai'); }\n",
    });
    assert.deepEqual(ecmaOverwritePos, []);

    // 7. ECMA-262 §10.2.11: overwritten param later reassigned to globalThis.require in body (negative)
    const ecmaOverwriteReassign = inspectAiProviderBoundary({
      'src/server/routes/ecmaOverwriteReassign.ts': "export function f(require: unknown) { function require(_m: string) { return 'safe'; } require = globalThis.require; return (require as NodeRequire)('@google/genai'); }\n",
    });
    assert.ok(ecmaOverwriteReassign.some((f) => f.includes('@google/genai')));

    // 8. ECMA-262 §10.2.11: hasParameterExpressions === true + require = safeValue + var require + function require() (positive)
    const ecmaParamExprFnPos = inspectAiProviderBoundary({
      'src/server/routes/ecmaParamExprFnPos.ts': "const safeValue = (x: string) => x;\nexport function f(require = safeValue) { var require: typeof safeValue; function require(_m: string) { return 'safe'; } return require('@google/genai'); }\n",
    });
    assert.deepEqual(ecmaParamExprFnPos, []);

    // 9. ECMA-262 §10.2.11: hasParameterExpressions === true + require = globalThis.require + var require + function require()
    //    Must fail on param default escape, MUST NOT propagate REQUIRE_FN into body varEnv::require because require ∈ functionNames
    const ecmaParamExprPrecedence = inspectAiProviderBoundary({
      'src/server/routes/ecmaParamExprPrecedence.ts': "export function f(require = globalThis.require) { var require: unknown; function require(_m: string) { return 'safe'; } return require('@google/genai'); }\n",
    });
    assert.ok(ecmaParamExprPrecedence.some((f) => f.includes('escaping module-loading reference in parameter default')));
    assert.ok(!ecmaParamExprPrecedence.some((f) => f.includes('@google/genai')));

    // 10. ECMA-262 §10.2.11: hasParameterExpressions === true + r = require + var r (NO function r() -> param_copy MUST propagate!)
    const ecmaParamCopy = inspectAiProviderBoundary({
      'src/server/routes/ecmaParamCopy.ts': "export function f(r = require) { var r: NodeRequire; return r('@google/genai'); }\n",
    });
    assert.ok(ecmaParamCopy.some((f) => f.includes('escaping module-loading reference in parameter default')));
    assert.ok(ecmaParamCopy.some((f) => f.includes('@google/genai')));

    // 11. Parameter TDZ: forward reference to later param `require` resolves to TDZ param, NOT outer/global require
    const ecmaTdzPos = inspectAiProviderBoundary({
      'src/server/routes/ecmaTdzPos.ts': "const safeInner = (x: string) => x;\nexport function f(a = require, require = safeInner) { return a; }\n",
    });
    assert.deepEqual(ecmaTdzPos, []);

    // 12. Parameter / body lexical collision fails closed (ECMA-262 early error)
    const ecmaCollision = inspectAiProviderBoundary({
      'src/server/routes/ecmaCollision.ts': "export function f(x: number) { let x = 1; return x; }\n",
    });
    assert.ok(ecmaCollision.some((f) => f.includes('ECMA-262 early error, fail-closed')));

    // 13. Nested block shadowing & sibling block isolation
    const blockShadowPos = inspectAiProviderBoundary({
      'src/server/routes/blockShadowPos.ts': "export function f() { { const require = (s: string) => s; require('@google/genai'); } { const x = 1; return x; } }\n",
    });
    assert.deepEqual(blockShadowPos, []);
  });

  it('Condition A1 & Resource Bounds: fails closed on missing required core files, missing src dir, parse errors, and destructure/scope/param/string overflows', () => {
    // Missing required core files when requireCoreFiles: true
    const missingCore = inspectAiProviderBoundary(
      { 'server.ts': 'export const ok = true;\n' },
      { requireCoreFiles: true },
    );
    assert.ok(missingCore.some((f) => f.includes('src/server/aiBudget.ts: required core boundary file is missing')));
    assert.ok(missingCore.some((f) => f.includes('src/server/safetyService.ts: required core boundary file is missing')));
    assert.ok(missingCore.some((f) => f.includes('src/server/kiAufruf.ts: required core boundary file is missing')));

    // Missing src/ directory and server.ts in runAiProviderBoundaryAudit(emptyTmpDir)
    const emptyTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'klar-f3-empty-'));
    try {
      const auditResult = runAiProviderBoundaryAudit(emptyTmp);
      assert.ok(auditResult.failures.some((f) => f.includes('src: required audit source path is missing')));
      assert.ok(auditResult.failures.some((f) => f.includes('server.ts: required audit source path is missing')));
    } finally {
      fs.rmSync(emptyTmp, { recursive: true, force: true });
    }

    // Invalid non-string source input fails closed
    const invalidSource = inspectAiProviderBoundary({ 'src/server/routes/invalid.ts': null });
    assert.ok(invalidSource.some((f) => f.includes('source must be a string')));

    // MAX_DESTRUCTURE_DEPTH (16) overflow fails closed
    let deepPattern = 'x';
    for (let i = 0; i < 20; i += 1) deepPattern = `{ a: ${deepPattern} }`;
    const destructOverflow = inspectAiProviderBoundary({
      'src/server/routes/destructBound.ts': `const ${deepPattern} = ({} as any);\nexport const out = x;\n`,
    });
    assert.ok(destructOverflow.some((f) => f.includes('destructuring pattern analysis exceeded bounded depth limit (16) and failed closed')));

    // MAX_SCOPE_DEPTH (64) overflow fails closed
    const deepBlocks = '{ '.repeat(70) + 'const v = 1;' + ' }'.repeat(70);
    const scopeOverflow = inspectAiProviderBoundary({
      'src/server/routes/scopeBound.ts': `export function deep() { ${deepBlocks} }\n`,
    });
    assert.ok(scopeOverflow.some((f) => f.includes('lexical scope analysis exceeded bounded depth limit (64) and failed closed')));

    // MAX_PARAM_BINDINGS (64) overflow fails closed
    const manyParams = Array.from({ length: 70 }, (_, i) => `p${i}: number`).join(', ');
    const paramOverflow = inspectAiProviderBoundary({
      'src/server/routes/paramBound.ts': `export function many(${manyParams}) { return p0; }\n`,
    });
    assert.ok(paramOverflow.some((f) => f.includes('formal parameter binding count exceeded bounded limit (64) and failed closed')));

    // MAX_ALIAS_ITERATIONS (64) overflow via reverse-ordered 70-step assignment chain (>64 fixed-point passes)
    const revAliasDecls = Array.from({ length: 70 }, (_, i) => `let a${i + 1}: unknown;`).join('\n');
    const revAliasAssigns = [];
    for (let i = 70; i >= 2; i -= 1) {
      revAliasAssigns.push(`a${i} = a${i - 1};`);
    }
    revAliasAssigns.push('a1 = require;');
    const aliasIterOverflow = inspectAiProviderBoundary({
      'src/server/routes/aliasIterBound.ts': `${revAliasDecls}\n${revAliasAssigns.join('\n')}\nexport const out = a70;\n`,
    });
    assert.ok(!aliasIterOverflow.some((f) => f.includes('parse error')));
    assert.ok(aliasIterOverflow.some((f) => f.includes('alias propagation exceeded bounded iteration limit (64) and failed closed')));

    // MAX_STRING_EVAL_DEPTH (32) overflow via 36-part nested string concatenation specifier (depth 35 > 32)
    const deepConcat = Array.from({ length: 36 }, () => "'a'").join(' + ');
    const stringDepthOverflow = inspectAiProviderBoundary({
      'src/server/routes/stringDepthBound.ts': `export const load = () => import(${deepConcat});\n`,
    });
    assert.ok(!stringDepthOverflow.some((f) => f.includes('parse error')));
    assert.ok(stringDepthOverflow.some((f) => f.includes('static string evaluation exceeded bounded depth limit (32) and failed closed')));
  });
});
