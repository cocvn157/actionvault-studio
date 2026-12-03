import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ENTERPRISE_SCENARIOS,
  LOCAL_VAULT_ORIGIN,
  SITE_ACTION_REGISTRY,
  canonicalStringify,
  checkBoundaryInvariants,
  commitPreparedAction,
  compileActionVaultHocon,
  computeDeterministicDigest,
  createInitialVaultState,
  createLocalProxyEnvelope,
  executeSiteAction,
  getSiteActionContract,
  prepareSiteAction,
  simulateRollback,
  validateActionVaultHocon,
  validateAgainstSchema,
  verifyLocalProxyEnvelope,
} from '../shared/actionVault';

const ROOT_DIR = path.resolve(__dirname, '..');

describe('ActionVault Registry & Profile 0.3 Invariants', () => {
  it('registers at least 4 distinct site actions covering all 3 effect classifications', () => {
    expect(SITE_ACTION_REGISTRY.length).toBeGreaterThanOrEqual(4);
    const effects = new Set(SITE_ACTION_REGISTRY.map((a) => a.effectClassification));
    expect(effects).toEqual(new Set(['read_only', 'idempotent_write', 'irreversible_commit']));
  });

  it('satisfies MVP Profile 0.3 boundary invariants for every registered contract', () => {
    for (const contract of SITE_ACTION_REGISTRY) {
      const check = checkBoundaryInvariants(contract);
      expect(check.valid, `${contract.name}: ${check.violations.join('; ')}`).toBe(true);
    }
  });

  it('flags an irreversible contract that disables human confirmation', () => {
    const broken = {
      ...SITE_ACTION_REGISTRY[0],
      requiresHumanConfirmation: false,
    };
    const check = checkBoundaryInvariants(broken);
    expect(check.valid).toBe(false);
    expect(check.violations[0]).toContain('human confirmation');
  });

  it('flags an irreversible contract that opens originScope to cross_site_mediated', () => {
    const broken = {
      ...SITE_ACTION_REGISTRY[0],
      originScope: 'cross_site_mediated' as const,
    };
    const check = checkBoundaryInvariants(broken);
    expect(check.valid).toBe(false);
    expect(check.violations[0]).toContain('local_origin');
  });

  it('flags an idempotent_write contract missing idempotency key requirement', () => {
    const inv = getSiteActionContract('upsert_vendor_invoice')!;
    const check = checkBoundaryInvariants({ ...inv, requiresIdempotencyKey: false });
    expect(check.valid).toBe(false);
  });

  it('returns undefined for unregistered action names', () => {
    expect(getSiteActionContract('nonexistent_action')).toBeUndefined();
  });

  it('defines all 4 required enterprise scenarios (AV-01 through AV-04)', () => {
    expect(ENTERPRISE_SCENARIOS.map((s) => s.code)).toEqual(['AV-01', 'AV-02', 'AV-03', 'AV-04']);
  });
});

describe('Strict JSON-Schema Validator', () => {
  const flightSchema = getSiteActionContract('commit_flight_rebooking')!.inputSchema;
  const inventorySchema = getSiteActionContract('query_warehouse_inventory')!.inputSchema;

  it('accepts a valid flight rebooking payload', () => {
    const res = validateAgainstSchema(ENTERPRISE_SCENARIOS[0].payload, flightSchema);
    expect(res.valid).toBe(true);
    expect(res.errors).toHaveLength(0);
    expect(res.checkedFields.length).toBeGreaterThanOrEqual(5);
  });

  it('rejects non-object root payloads (null, array, primitive)', () => {
    expect(validateAgainstSchema(null, flightSchema).errors[0].code).toBe('INVALID_ROOT');
    expect(validateAgainstSchema([], flightSchema).errors[0].code).toBe('INVALID_ROOT');
    expect(validateAgainstSchema('raw', flightSchema).errors[0].code).toBe('INVALID_ROOT');
  });

  it('rejects unknown fields when additionalProperties is false', () => {
    const res = validateAgainstSchema(
      { ...ENTERPRISE_SCENARIOS[0].payload, bypassApprovalFlag: true },
      flightSchema,
    );
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === 'UNKNOWN_FIELD' && e.path === 'bypassApprovalFlag')).toBe(true);
  });

  it('rejects missing required fields with MISSING_REQUIRED', () => {
    const { pnrCode: _omitted, ...partial } = ENTERPRISE_SCENARIOS[0].payload;
    const res = validateAgainstSchema(partial, flightSchema);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === 'MISSING_REQUIRED' && e.path === 'pnrCode')).toBe(true);
  });

  it('enforces regex pattern validation on PNR and flight numbers', () => {
    const res = validateAgainstSchema(
      { ...ENTERPRISE_SCENARIOS[0].payload, pnrCode: 'INVALID-PNR', targetFlight: '999' },
      flightSchema,
    );
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.path === 'pnrCode' && e.code === 'PATTERN_MISMATCH')).toBe(true);
    expect(res.errors.some((e) => e.path === 'targetFlight' && e.code === 'PATTERN_MISMATCH')).toBe(true);
  });

  it('enforces enum constraints on cabinClass and warehouseRegion', () => {
    const res = validateAgainstSchema(
      { ...ENTERPRISE_SCENARIOS[0].payload, cabinClass: 'private_jet' },
      flightSchema,
    );
    expect(res.valid).toBe(false);
    expect(res.errors[0].code).toBe('ENUM_MISMATCH');
  });

  it('enforces numeric minimum and maximum bounds', () => {
    const low = validateAgainstSchema(
      { ...ENTERPRISE_SCENARIOS[0].payload, maxFareDeltaUsd: -5 },
      flightSchema,
    );
    const high = validateAgainstSchema(
      { ...ENTERPRISE_SCENARIOS[0].payload, maxFareDeltaUsd: 5000 },
      flightSchema,
    );
    expect(low.errors[0].code).toBe('OUT_OF_RANGE');
    expect(high.errors[0].code).toBe('OUT_OF_RANGE');
  });

  it('enforces integer type check and rejects floats for maxResults', () => {
    const res = validateAgainstSchema(
      { ...ENTERPRISE_SCENARIOS[3].payload, maxResults: 3.5 },
      inventorySchema,
    );
    expect(res.valid).toBe(false);
    expect(res.errors[0].code).toBe('TYPE_MISMATCH');
  });

  it('enforces boolean type check on optional includePricing field', () => {
    const res = validateAgainstSchema(
      { ...ENTERPRISE_SCENARIOS[3].payload, includePricing: 'yes' },
      inventorySchema,
    );
    expect(res.valid).toBe(false);
    expect(res.errors[0].code).toBe('TYPE_MISMATCH');
  });

  it('enforces minLength and maxLength bounds', () => {
    const res = validateAgainstSchema(
      { ...ENTERPRISE_SCENARIOS[3].payload, sku: 'AB' },
      inventorySchema,
    );
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === 'LENGTH_BOUNDS')).toBe(true);
  });

  it('validates nested objects and arrays cleanly', () => {
    const nestedSchema = {
      type: 'object' as const,
      additionalProperties: false,
      required: ['tags', 'meta'],
      properties: {
        tags: {
          type: 'array' as const,
          minItems: 1,
          maxItems: 2,
          items: { type: 'string' as const, minLength: 2 },
        },
        meta: {
          type: 'object' as const,
          additionalProperties: false,
          required: ['env'],
          properties: {
            env: { type: 'string' as const, enum: ['prod', 'staging'] },
          },
        },
      },
    };
    expect(validateAgainstSchema({ tags: ['ok'], meta: { env: 'prod' } }, nestedSchema).valid).toBe(true);
    expect(validateAgainstSchema({ tags: [], meta: { env: 'dev', extra: 1 } }, nestedSchema).errors.length).toBeGreaterThanOrEqual(3);
  });
});

describe('Canonical Hashing & Local Proxy Envelope Verification', () => {
  it('produces identical canonical digests regardless of object key order', () => {
    const a = canonicalStringify({ b: 2, a: 1, nested: { y: true, x: false } });
    const b = canonicalStringify({ nested: { x: false, y: true }, a: 1, b: 2 });
    expect(a).toBe(b);
    expect(computeDeterministicDigest(a)).toBe(computeDeterministicDigest(b));
  });

  it('mints and verifies a valid user-confirmed local proxy envelope', () => {
    const env = createLocalProxyEnvelope({
      actionName: 'commit_flight_rebooking',
      callerOrigin: 'https://partner.example',
      userActor: 'operator@actionvault.local',
      confirmedByUser: true,
      step: 1,
      ttlSteps: 5,
    });
    expect(verifyLocalProxyEnvelope(env, 'commit_flight_rebooking', 'https://partner.example', 3).ok).toBe(true);
  });

  it('rejects proxy envelope if user confirmation is false', () => {
    const env = createLocalProxyEnvelope({
      actionName: 'commit_flight_rebooking',
      callerOrigin: 'https://partner.example',
      userActor: 'operator@actionvault.local',
      confirmedByUser: false,
      step: 1,
    });
    expect(verifyLocalProxyEnvelope(env, 'commit_flight_rebooking', 'https://partner.example', 2).ok).toBe(false);
  });

  it('rejects proxy envelope if origin, action, or digest is tampered or expired', () => {
    const env = createLocalProxyEnvelope({
      actionName: 'commit_flight_rebooking',
      callerOrigin: 'https://partner.example',
      userActor: 'operator@actionvault.local',
      confirmedByUser: true,
      step: 1,
      ttlSteps: 2,
    });
    expect(verifyLocalProxyEnvelope(env, 'authorize_wire_disbursement', 'https://partner.example', 2).ok).toBe(false);
    expect(verifyLocalProxyEnvelope(env, 'commit_flight_rebooking', 'https://evil.example', 2).ok).toBe(false);
    expect(verifyLocalProxyEnvelope(env, 'commit_flight_rebooking', 'https://partner.example', 10).ok).toBe(false);
    expect(verifyLocalProxyEnvelope({ ...env, digest: '0000000000000000' }, 'commit_flight_rebooking', 'https://partner.example', 2).ok).toBe(false);
  });
});

describe('Scenario AV-01: Two-Phase Commit & Human Confirmation Gate', () => {
  it('prepares dry-run diff preview without mutating PNR state on Phase 1', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[0];
    const { state: s1, response } = prepareSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    expect(response.ok).toBe(true);
    expect(response.phase).toBe('PREPARED_AWAITING_HUMAN');
    expect(response.confirmationToken?.tokenId).toMatch(/^cnf-/);
    expect(response.preview?.diffs.length).toBe(3);
    expect(s1.worldState.flights['PNR-8842-SFO'].flightNumber).toBe('UA418');
    expect(s1.committedWritesCount).toBe(0);
  });

  it('commits Phase 2 when valid single-use human confirmation token is approved', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[0];
    const p1 = prepareSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    const tokenId = p1.response.confirmationToken!.tokenId;
    const p2 = executeSiteAction(p1.state, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      confirmationTokenId: tokenId,
      humanApproved: true,
    });
    expect(p2.response.ok).toBe(true);
    expect(p2.response.phase).toBe('COMMITTED');
    expect(p2.state.committedWritesCount).toBe(1);
    expect(p2.state.worldState.flights['PNR-8842-SFO'].flightNumber).toBe('UA902');
    expect(p2.state.worldState.flights['PNR-8842-SFO'].status).toBe('REBOOKED_FINAL');
  });

  it('prevents replay of an already-consumed confirmation token', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[0];
    const p1 = prepareSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    const tokenId = p1.response.confirmationToken!.tokenId;
    const p2 = commitPreparedAction(p1.state, { tokenId, humanApproved: true });
    const replay = commitPreparedAction(p2.state, { tokenId, humanApproved: true });
    expect(replay.response.ok).toBe(false);
    expect(replay.response.reasonCode).toBe('TOKEN_ALREADY_CONSUMED');
  });

  it('blocks Phase 2 if payload is tampered between dry-run and commit (TOCTOU protection)', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[0];
    const p1 = prepareSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    const p2 = commitPreparedAction(p1.state, {
      tokenId: p1.response.confirmationToken!.tokenId,
      humanApproved: true,
      payloadOverride: { ...sc.payload, maxFareDeltaUsd: 2499 },
    });
    expect(p2.response.ok).toBe(false);
    expect(p2.response.reasonCode).toBe('TOKEN_PAYLOAD_MISMATCH');
    expect(p2.state.worldState.flights['PNR-8842-SFO'].flightNumber).toBe('UA418');
  });

  it('rolls back cleanly without mutation when human operator declines confirmation', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[0];
    const p1 = prepareSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    const p2 = commitPreparedAction(p1.state, {
      tokenId: p1.response.confirmationToken!.tokenId,
      humanApproved: false,
      reviewerNote: 'Wait for lower fare',
    });
    expect(p2.response.ok).toBe(false);
    expect(p2.response.phase).toBe('ROLLED_BACK');
    expect(p2.response.reasonCode).toBe('HUMAN_APPROVAL_DECLINED');
    expect(p2.state.worldState.flights['PNR-8842-SFO'].flightNumber).toBe('UA418');
    expect(p2.state.committedWritesCount).toBe(0);
  });

  it('rejects unknown or expired confirmation tokens', () => {
    const s0 = createInitialVaultState();
    const missing = commitPreparedAction(s0, { tokenId: 'cnf-missing', humanApproved: true });
    expect(missing.response.reasonCode).toBe('CONFIRMATION_TOKEN_NOT_FOUND');

    const sc = ENTERPRISE_SCENARIOS[0];
    const p1 = prepareSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    const agedState = { ...p1.state, stepCounter: p1.state.stepCounter + 50 };
    const expired = commitPreparedAction(agedState, {
      tokenId: p1.response.confirmationToken!.tokenId,
      humanApproved: true,
    });
    expect(expired.response.reasonCode).toBe('TOKEN_EXPIRED');
  });

  it('denies post-commit rollback on finalized irreversible_commit entries', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[0];
    const p1 = prepareSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    const p2 = commitPreparedAction(p1.state, {
      tokenId: p1.response.confirmationToken!.tokenId,
      humanApproved: true,
    });
    const rb = simulateRollback(p2.state, p2.response.ledgerEntry.entryId);
    expect(rb.ok).toBe(false);
    expect(rb.reason).toContain('irreversible_commit');
  });

  it('allows aborting a pending Phase 1 entry via simulateRollback', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[0];
    const p1 = prepareSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    const rb = simulateRollback(p1.state, p1.response.ledgerEntry.entryId);
    expect(rb.ok).toBe(true);
    expect(rb.state.ledger[0].phase).toBe('ROLLED_BACK');
  });
});

describe('Scenario AV-02: Idempotency-Key Replay Shield', () => {
  it('commits first invoice upsert and caches output', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[1];
    const res = executeSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    expect(res.response.ok).toBe(true);
    expect(res.response.phase).toBe('COMMITTED');
    expect(res.state.committedWritesCount).toBe(1);
    expect(res.state.worldState.invoices['INV-2026-1094'].amountUsd).toBe(4850);
  });

  it('returns cached receipt on duplicate retry without incrementing committed writes', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[1];
    const first = executeSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    const retry = executeSiteAction(first.state, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    expect(retry.response.ok).toBe(true);
    expect(retry.response.phase).toBe('REPLAY_CACHE_HIT');
    expect(retry.response.reasonCode).toBe('IDEMPOTENT_REPLAY_HIT');
    expect(retry.state.committedWritesCount).toBe(1);
    expect(retry.state.replayHitsCount).toBe(1);
    expect(retry.response.output).toEqual(first.response.output);
  });

  it('blocks tampered payload sharing the same Idempotency-Key with IDEMPOTENCY_CONFLICT', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[1];
    const first = executeSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    const tampered = executeSiteAction(first.state, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: { ...sc.payload, amountUsd: 5600 },
      idempotencyKey: sc.idempotencyKey,
    });
    expect(tampered.response.ok).toBe(false);
    expect(tampered.response.phase).toBe('BLOCKED_IDEMPOTENCY_CONFLICT');
    expect(tampered.response.reasonCode).toBe('IDEMPOTENCY_CONFLICT');
    expect(tampered.state.worldState.invoices['INV-2026-1094'].amountUsd).toBe(4850);
  });

  it('rejects idempotent_write calls missing an Idempotency-Key', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[1];
    const res = executeSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: '   ',
    });
    expect(res.response.ok).toBe(false);
    expect(res.response.reasonCode).toBe('MISSING_IDEMPOTENCY_KEY');
  });

  it('supports compensating rollback on committed idempotent_write entries', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[1];
    const first = executeSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    const rb = simulateRollback(first.state, first.response.ledgerEntry.entryId);
    expect(rb.ok).toBe(true);
    expect(rb.state.ledger[0].reasonCode).toBe('COMPENSATING_ROLLBACK_APPLIED');
  });
});

describe('Scenario AV-03: Cross-Site Effect Origin Escalation Blocker', () => {
  it('blocks untrusted cross-site origin from directly triggering irreversible_commit', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[2];
    const res = executeSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
    });
    expect(res.response.ok).toBe(false);
    expect(res.response.phase).toBe('BLOCKED_CROSS_SITE');
    expect(res.response.reasonCode).toBe('CROSS_SITE_ESCALATION_BLOCKED');
    expect(res.state.blockedCount).toBe(1);
    expect(Object.keys(res.state.pendingTokens)).toHaveLength(0);
  });

  it('blocks cross-site caller spoofed as local_origin when callerOrigin differs from LOCAL_VAULT_ORIGIN', () => {
    const s0 = createInitialVaultState();
    const res = executeSiteAction(s0, {
      actionName: 'authorize_wire_disbursement',
      callerOrigin: 'https://spoofed.external.example',
      callerScope: 'local_origin',
      payload: {
        beneficiaryId: 'BEN-1042',
        amountUsd: 500,
        currency: 'USD',
        settlementRail: 'FEDWIRE',
      },
      idempotencyKey: 'idem-wire-spoof',
    });
    expect(res.response.ok).toBe(false);
    expect(res.response.reasonCode).toBe('CROSS_SITE_ESCALATION_BLOCKED');
  });

  it('allows mediated cross-site irreversible preparation only when valid user-confirmed local proxy envelope is present (still enforcing 2PC)', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[2];
    const proxyEnvelope = createLocalProxyEnvelope({
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      userActor: 'operator@actionvault.local',
      confirmedByUser: true,
      step: 1,
    });
    const res = executeSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
      idempotencyKey: sc.idempotencyKey,
      proxyEnvelope,
    });
    expect(res.response.ok).toBe(true);
    expect(res.response.phase).toBe('PREPARED_AWAITING_HUMAN');
    expect(res.state.worldState.flights['PNR-8842-SFO'].flightNumber).toBe('UA418');
  });
});

describe('Scenario AV-04: Read-Only Fast Path & Schema Guards', () => {
  it('executes query_warehouse_inventory immediately with zero state mutations', () => {
    const s0 = createInitialVaultState();
    const sc = ENTERPRISE_SCENARIOS[3];
    const res = executeSiteAction(s0, {
      actionName: sc.actionName,
      callerOrigin: sc.callerOrigin,
      callerScope: sc.callerScope,
      payload: sc.payload,
    });
    expect(res.response.ok).toBe(true);
    expect(res.response.phase).toBe('READ_ONLY_COMPLETED');
    expect(res.response.output?.availableUnits).toBe(42);
    expect(res.response.output?.readOnly).toBe(true);
    expect(res.state.committedWritesCount).toBe(0);
  });

  it('rejects unregistered action names before any origin or token check', () => {
    const s0 = createInitialVaultState();
    const res = executeSiteAction(s0, {
      actionName: 'drop_all_tables',
      callerOrigin: LOCAL_VAULT_ORIGIN,
      callerScope: 'local_origin',
      payload: {},
    });
    expect(res.response.ok).toBe(false);
    expect(res.response.reasonCode).toBe('ACTION_NOT_REGISTERED');
  });

  it('rejects malformed payload on read_only query prior to execution', () => {
    const s0 = createInitialVaultState();
    const res = executeSiteAction(s0, {
      actionName: 'query_warehouse_inventory',
      callerOrigin: LOCAL_VAULT_ORIGIN,
      callerScope: 'local_origin',
      payload: { sku: 'SRV-NODE-4U', warehouseRegion: 'mars-1', maxResults: 10 },
    });
    expect(res.response.ok).toBe(false);
    expect(res.response.phase).toBe('REJECTED_SCHEMA');
    expect(res.response.reasonCode).toBe('SCHEMA_VALIDATION_FAILED');
  });
});

describe('Neuro-SAN HOCON Compiler & Open Agentic Web Profile 0.3 Manifests', () => {
  it('compiles a valid HOCON document covering all registered site actions', () => {
    const hocon = compileActionVaultHocon();
    const validation = validateActionVaultHocon(hocon);
    expect(validation.valid, validation.errors.join('; ')).toBe(true);
    expect(validation.actionCount).toBe(SITE_ACTION_REGISTRY.length);
  });

  it('detects unbalanced braces and missing directives in invalid HOCON', () => {
    const broken = '{ "profile_version": "0.3" ';
    const validation = validateActionVaultHocon(broken);
    expect(validation.valid).toBe(false);
    expect(validation.errors.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects empty HOCON input', () => {
    expect(validateActionVaultHocon('   ').valid).toBe(false);
  });

  it('ships valid public/agent-manifest.json conforming to MVP Profile 0.3', () => {
    const raw = fs.readFileSync(path.join(ROOT_DIR, 'public/agent-manifest.json'), 'utf8');
    const manifest = JSON.parse(raw) as Record<string, unknown>;
    expect(manifest.profileVersion).toBe('0.3');
    expect(manifest.name).toBe('ActionVault Studio');
    expect(manifest.origin).toBe('https://cocvn157.github.io/actionvault-studio');
    expect(manifest.networkUrl).toBe('./actionvault.network.json');
    expect(Array.isArray(manifest.siteActions)).toBe(true);
    expect((manifest.siteActions as unknown[]).length).toBe(SITE_ACTION_REGISTRY.length);
  });

  it('ships valid public/actionvault.network.json matching frontAgent and boundaries', () => {
    const manifestRaw = fs.readFileSync(path.join(ROOT_DIR, 'public/agent-manifest.json'), 'utf8');
    const networkRaw = fs.readFileSync(path.join(ROOT_DIR, 'public/actionvault.network.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw) as { frontAgent: string };
    const network = JSON.parse(networkRaw) as {
      profile_version: string;
      front_agent: string;
      agents: Array<{ name: string }>;
      execution_boundaries: Record<string, boolean>;
    };
    expect(network.profile_version).toBe('0.3');
    expect(network.front_agent).toBe(manifest.frontAgent);
    expect(network.agents.some((a) => a.name === network.front_agent)).toBe(true);
    expect(network.execution_boundaries.two_phase_commit_for_irreversible).toBe(true);
    expect(network.execution_boundaries.block_unmediated_cross_site_irreversible).toBe(true);
  });
});

describe('Additional Per-Action Schema, Wire 2PC, Ledger & Secret Hygiene Tests', () => {
  it('validates upsert_vendor_invoice valid payload and rejects unknown currency', () => {
    const schema = getSiteActionContract('upsert_vendor_invoice')!.inputSchema;
    expect(validateAgainstSchema(ENTERPRISE_SCENARIOS[1].payload, schema).valid).toBe(true);
    const badCurrency = validateAgainstSchema({ ...ENTERPRISE_SCENARIOS[1].payload, currency: 'BTC' }, schema);
    expect(badCurrency.valid).toBe(false);
    expect(badCurrency.errors[0].code).toBe('ENUM_MISMATCH');
  });

  it('rejects invoice payload with invalid invoiceId year pattern', () => {
    const schema = getSiteActionContract('upsert_vendor_invoice')!.inputSchema;
    const res = validateAgainstSchema({ ...ENTERPRISE_SCENARIOS[1].payload, invoiceId: 'INV-1999-0001' }, schema);
    expect(res.valid).toBe(false);
    expect(res.errors[0].code).toBe('PATTERN_MISMATCH');
  });

  it('rejects invoice payload with unknown extra property', () => {
    const schema = getSiteActionContract('upsert_vendor_invoice')!.inputSchema;
    const res = validateAgainstSchema({ ...ENTERPRISE_SCENARIOS[1].payload, autoApprove: true }, schema);
    expect(res.valid).toBe(false);
    expect(res.errors[0].code).toBe('UNKNOWN_FIELD');
  });

  it('validates authorize_wire_disbursement schema and rejects out-of-range wire amounts', () => {
    const schema = getSiteActionContract('authorize_wire_disbursement')!.inputSchema;
    expect(
      validateAgainstSchema(
        { beneficiaryId: 'BEN-1042', amountUsd: 2450, currency: 'USD', settlementRail: 'FEDWIRE' },
        schema,
      ).valid,
    ).toBe(true);
    const tooSmall = validateAgainstSchema(
      { beneficiaryId: 'BEN-1042', amountUsd: 5, currency: 'USD', settlementRail: 'FEDWIRE' },
      schema,
    );
    expect(tooSmall.errors[0].code).toBe('OUT_OF_RANGE');
    const tooLarge = validateAgainstSchema(
      { beneficiaryId: 'BEN-1042', amountUsd: 90000, currency: 'USD', settlementRail: 'FEDWIRE' },
      schema,
    );
    expect(tooLarge.errors[0].code).toBe('OUT_OF_RANGE');
  });

  it('enforces two-phase commit lifecycle for authorize_wire_disbursement', () => {
    const s0 = createInitialVaultState();
    const p1 = executeSiteAction(s0, {
      actionName: 'authorize_wire_disbursement',
      callerOrigin: LOCAL_VAULT_ORIGIN,
      callerScope: 'local_origin',
      idempotencyKey: 'idem-wire-1042',
      payload: { beneficiaryId: 'BEN-1042', amountUsd: 2450, currency: 'USD', settlementRail: 'SWIFT' },
    });
    expect(p1.response.phase).toBe('PREPARED_AWAITING_HUMAN');
    expect(p1.state.worldState.disbursements['BEN-1042'].amountUsd).toBe(1200);

    const p2 = executeSiteAction(p1.state, {
      actionName: 'authorize_wire_disbursement',
      callerOrigin: LOCAL_VAULT_ORIGIN,
      callerScope: 'local_origin',
      payload: { beneficiaryId: 'BEN-1042', amountUsd: 2450, currency: 'USD', settlementRail: 'SWIFT' },
      confirmationTokenId: p1.response.confirmationToken!.tokenId,
      humanApproved: true,
    });
    expect(p2.response.phase).toBe('COMMITTED');
    expect(p2.state.worldState.disbursements['BEN-1042'].amountUsd).toBe(2450);
    expect(p2.state.worldState.disbursements['BEN-1042'].status).toBe('RELEASED_SWIFT');
  });

  it('blocks wire disbursement if same idempotencyKey is reused after Phase 2 commit with different payload', () => {
    const s0 = createInitialVaultState();
    const p1 = executeSiteAction(s0, {
      actionName: 'authorize_wire_disbursement',
      callerOrigin: LOCAL_VAULT_ORIGIN,
      callerScope: 'local_origin',
      idempotencyKey: 'idem-wire-dup-check',
      payload: { beneficiaryId: 'BEN-1042', amountUsd: 2450, currency: 'USD', settlementRail: 'FEDWIRE' },
    });
    const p2 = commitPreparedAction(p1.state, {
      tokenId: p1.response.confirmationToken!.tokenId,
      humanApproved: true,
    });
    const conflict = executeSiteAction(p2.state, {
      actionName: 'authorize_wire_disbursement',
      callerOrigin: LOCAL_VAULT_ORIGIN,
      callerScope: 'local_origin',
      idempotencyKey: 'idem-wire-dup-check',
      payload: { beneficiaryId: 'BEN-1042', amountUsd: 3000, currency: 'USD', settlementRail: 'FEDWIRE' },
    });
    expect(conflict.response.phase).toBe('BLOCKED_IDEMPOTENCY_CONFLICT');
    expect(conflict.response.reasonCode).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('isolates multiple distinct idempotency keys for different invoices', () => {
    const s0 = createInitialVaultState();
    const r1 = executeSiteAction(s0, {
      actionName: 'upsert_vendor_invoice',
      callerOrigin: 'https://ap-portal.trusted-vendor.example',
      callerScope: 'cross_site_mediated',
      idempotencyKey: 'idem-a',
      payload: { invoiceId: 'INV-2026-2001', vendorCode: 'ACME-LOGISTICS', amountUsd: 300, currency: 'USD', costCenter: 'CC-OPS' },
    });
    const r2 = executeSiteAction(r1.state, {
      actionName: 'upsert_vendor_invoice',
      callerOrigin: 'https://ap-portal.trusted-vendor.example',
      callerScope: 'cross_site_mediated',
      idempotencyKey: 'idem-b',
      payload: { invoiceId: 'INV-2026-2002', vendorCode: 'ACME-LOGISTICS', amountUsd: 450, currency: 'EUR', costCenter: 'CC-INFRA' },
    });
    expect(r2.state.committedWritesCount).toBe(2);
    expect(r2.state.worldState.invoices['INV-2026-2001'].amountUsd).toBe(300);
    expect(r2.state.worldState.invoices['INV-2026-2002'].amountUsd).toBe(450);
  });

  it('omits unitPriceUsd from read-only inventory output when includePricing is false', () => {
    const s0 = createInitialVaultState();
    const res = executeSiteAction(s0, {
      actionName: 'query_warehouse_inventory',
      callerOrigin: 'https://catalog.trusted-partner.example',
      callerScope: 'cross_site_mediated',
      payload: { sku: 'SRV-NODE-4U', warehouseRegion: 'us-west-2', maxResults: 5, includePricing: false },
    });
    expect(res.response.ok).toBe(true);
    expect(res.response.output?.unitPriceUsd).toBeUndefined();
  });

  it('records monotonic audit sequence numbers in newest-first order', () => {
    const s0 = createInitialVaultState();
    const r1 = executeSiteAction(s0, {
      actionName: 'query_warehouse_inventory',
      callerOrigin: LOCAL_VAULT_ORIGIN,
      callerScope: 'local_origin',
      payload: ENTERPRISE_SCENARIOS[3].payload,
    });
    const r2 = executeSiteAction(r1.state, {
      actionName: 'query_warehouse_inventory',
      callerOrigin: LOCAL_VAULT_ORIGIN,
      callerScope: 'local_origin',
      payload: ENTERPRISE_SCENARIOS[3].payload,
    });
    expect(r2.state.ledger).toHaveLength(2);
    expect(r2.state.ledger[0].sequence).toBe(2);
    expect(r2.state.ledger[1].sequence).toBe(1);
  });

  it('returns failure when simulateRollback targets an unknown entryId or read_only entry', () => {
    const s0 = createInitialVaultState();
    expect(simulateRollback(s0, 'AUD-9999').ok).toBe(false);
    const r1 = executeSiteAction(s0, {
      actionName: 'query_warehouse_inventory',
      callerOrigin: LOCAL_VAULT_ORIGIN,
      callerScope: 'local_origin',
      payload: ENTERPRISE_SCENARIOS[3].payload,
    });
    expect(simulateRollback(r1.state, r1.response.ledgerEntry.entryId).ok).toBe(false);
  });

  it('rejects HOCON containing inline bearer credentials', () => {
    const hoconWithBearer = `${compileActionVaultHocon()}\n# Authorization: Bearer abcdef1234567890xyz`;
    const validation = validateActionVaultHocon(hoconWithBearer);
    expect(validation.valid).toBe(false);
    expect(validation.errors.some((e) => e.includes('credential'))).toBe(true);
  });

  it('rejects HOCON with unterminated string literal', () => {
    const validation = validateActionVaultHocon('{ "profile_version": "0.3 }');
    expect(validation.valid).toBe(false);
    expect(validation.errors.some((e) => e.includes('Unterminated'))).toBe(true);
  });

  it('rejects array bounds violations in validateAgainstSchema', () => {
    const schema = {
      type: 'object' as const,
      additionalProperties: false,
      required: ['items'],
      properties: {
        items: {
          type: 'array' as const,
          minItems: 2,
          maxItems: 3,
          items: { type: 'integer' as const, minimum: 1 },
        },
      },
    };
    const tooFew = validateAgainstSchema({ items: [1] }, schema);
    const tooMany = validateAgainstSchema({ items: [1, 2, 3, 4] }, schema);
    expect(tooFew.errors[0].code).toBe('ARRAY_BOUNDS');
    expect(tooMany.errors[0].code).toBe('ARRAY_BOUNDS');
  });

  it('rejects NaN and Infinity numbers in schema validation', () => {
    const schema = getSiteActionContract('commit_flight_rebooking')!.inputSchema;
    const res = validateAgainstSchema({ ...ENTERPRISE_SCENARIOS[0].payload, maxFareDeltaUsd: Number.NaN }, schema);
    expect(res.valid).toBe(false);
    expect(res.errors[0].code).toBe('TYPE_MISMATCH');
  });

  it('contains zero fake provider secret prefixes across shared, public, and web sources', () => {
    const prefixes = ['whsec' + '_', 'sk_live' + '_', 'ghp' + '_', 'AK' + 'IA', 'AI' + 'za'];
    const filesToScan = [
      path.join(ROOT_DIR, 'shared/actionVault.ts'),
      path.join(ROOT_DIR, 'public/agent-manifest.json'),
      path.join(ROOT_DIR, 'public/actionvault.network.json'),
      path.join(ROOT_DIR, 'web/src/App.tsx'),
    ];
    for (const filePath of filesToScan) {
      const content = fs.readFileSync(filePath, 'utf8');
      for (const prefix of prefixes) {
        expect(content.includes(prefix), `${filePath} must not contain ${prefix}`).toBe(false);
      }
    }
  });
});
