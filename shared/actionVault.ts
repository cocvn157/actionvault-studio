export type EffectClassification = 'read_only' | 'idempotent_write' | 'irreversible_commit';
export type OriginScope = 'local_origin' | 'cross_site_mediated';
export type JsonSchemaType = 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';

export interface JsonSchemaProperty {
  type: JsonSchemaType;
  description?: string;
  enum?: readonly (string | number)[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: readonly string[];
  additionalProperties?: boolean;
}

export interface JsonSchemaObject {
  type: 'object';
  description?: string;
  properties: Record<string, JsonSchemaProperty>;
  required: readonly string[];
  additionalProperties: boolean;
}

export interface SiteActionContract {
  name: string;
  purpose: string;
  effectClassification: EffectClassification;
  originScope: OriginScope;
  requiresHumanConfirmation: boolean;
  requiresIdempotencyKey: boolean;
  rollbackSupported: boolean;
  targetEndpoint: string;
  outputSummary: string;
  inputSchema: JsonSchemaObject;
}

export type SchemaValidationErrorCode =
  | 'INVALID_ROOT'
  | 'MISSING_REQUIRED'
  | 'UNKNOWN_FIELD'
  | 'TYPE_MISMATCH'
  | 'ENUM_MISMATCH'
  | 'OUT_OF_RANGE'
  | 'LENGTH_BOUNDS'
  | 'PATTERN_MISMATCH'
  | 'ARRAY_BOUNDS';

export interface SchemaValidationError {
  path: string;
  code: SchemaValidationErrorCode;
  message: string;
}

export interface SchemaValidationResult {
  valid: boolean;
  errors: SchemaValidationError[];
  checkedFields: string[];
}

export interface LocalProxyEnvelope {
  envelopeId: string;
  actionName: string;
  callerOrigin: string;
  userActor: string;
  confirmedByUser: boolean;
  issuedAtStep: number;
  expiresAtStep: number;
  digest: string;
}

export interface EffectDiffEntry {
  resource: string;
  field: string;
  before: string;
  after: string;
  reversible: boolean;
}

export interface DryRunPreview {
  actionName: string;
  effectClassification: EffectClassification;
  payloadHash: string;
  reversible: boolean;
  estimatedImpact: string;
  diffs: EffectDiffEntry[];
}

export interface ConfirmationToken {
  tokenId: string;
  actionName: string;
  payloadHash: string;
  callerOrigin: string;
  issuedAtStep: number;
  expiresAtStep: number;
  used: boolean;
  signatureDigest: string;
  preview: DryRunPreview;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
}

export type ExecutionPhase =
  | 'IDLE'
  | 'REJECTED_SCHEMA'
  | 'BLOCKED_CROSS_SITE'
  | 'BLOCKED_IDEMPOTENCY_CONFLICT'
  | 'BLOCKED_CONFIRMATION_GATE'
  | 'PREPARED_AWAITING_HUMAN'
  | 'COMMITTED'
  | 'REPLAY_CACHE_HIT'
  | 'READ_ONLY_COMPLETED'
  | 'ROLLED_BACK';

export interface AuditLedgerEntry {
  entryId: string;
  sequence: number;
  actionName: string;
  effectClassification: EffectClassification;
  callerOrigin: string;
  callerScope: OriginScope;
  phase: ExecutionPhase;
  status: 'allowed' | 'pending_confirmation' | 'blocked' | 'rolled_back' | 'replayed';
  reasonCode: string;
  message: string;
  payloadHash: string;
  idempotencyKey?: string;
  tokenId?: string;
  proxyEnvelopeId?: string;
  diffs: EffectDiffEntry[];
  rollbackState: 'not_applicable' | 'available' | 'irreversible' | 'compensated';
}

export interface IdempotencyRecord {
  idempotencyKey: string;
  actionName: string;
  payloadHash: string;
  firstSequence: number;
  hitCount: number;
  output: Record<string, unknown>;
}

export interface ActionVaultState {
  stepCounter: number;
  committedWritesCount: number;
  blockedCount: number;
  replayHitsCount: number;
  pendingTokens: Record<string, ConfirmationToken>;
  idempotencyCache: Record<string, IdempotencyRecord>;
  ledger: AuditLedgerEntry[];
  worldState: {
    flights: Record<string, { flightNumber: string; cabin: string; fareDeltaUsd: number; status: string }>;
    invoices: Record<string, { vendorCode: string; amountUsd: number; currency: string; status: string }>;
    inventory: Record<string, { sku: string; warehouseRegion: string; availableUnits: number; unitPriceUsd: number }>;
    disbursements: Record<string, { beneficiaryId: string; amountUsd: number; currency: string; status: string }>;
  };
}

export interface ActionExecutionRequest {
  actionName: string;
  callerOrigin: string;
  callerScope: OriginScope;
  payload: unknown;
  idempotencyKey?: string;
  proxyEnvelope?: LocalProxyEnvelope;
  confirmationTokenId?: string;
  humanApproved?: boolean;
}

export interface ActionExecutionResponse {
  ok: boolean;
  phase: ExecutionPhase;
  reasonCode: string;
  message: string;
  schemaValidation: SchemaValidationResult;
  preview?: DryRunPreview;
  confirmationToken?: ConfirmationToken;
  output?: Record<string, unknown>;
  ledgerEntry: AuditLedgerEntry;
}

export interface ActionScenario {
  id: string;
  code: string;
  title: string;
  summary: string;
  actionName: string;
  callerOrigin: string;
  callerScope: OriginScope;
  hasConfirmedLocalProxyEnvelope: boolean;
  idempotencyKey?: string;
  payload: Record<string, unknown>;
  expectedOutcome: string;
}

export interface HoconValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  actionCount: number;
  checkedKeys: string[];
}

export const LOCAL_VAULT_ORIGIN = 'https://cocvn157.github.io/actionvault-studio';

export const SITE_ACTION_REGISTRY: readonly SiteActionContract[] = [
  {
    name: 'commit_flight_rebooking',
    purpose: 'Rebook a confirmed passenger itinerary to a new flight segment and charge the fare difference.',
    effectClassification: 'irreversible_commit',
    originScope: 'local_origin',
    requiresHumanConfirmation: true,
    requiresIdempotencyKey: true,
    rollbackSupported: false,
    targetEndpoint: '/api/v1/travel/pnr/rebook',
    outputSummary: 'Updated PNR confirmation code and non-refundable fare settlement receipt.',
    inputSchema: {
      type: 'object',
      description: 'Strict schema for passenger rebooking commits.',
      additionalProperties: false,
      required: ['pnrCode', 'targetFlight', 'cabinClass', 'maxFareDeltaUsd', 'passengerReference'],
      properties: {
        pnrCode: {
          type: 'string',
          description: 'Passenger Name Record identifier.',
          pattern: '^PNR-[0-9]{4}-[A-Z]{3}$',
          minLength: 12,
          maxLength: 12,
        },
        targetFlight: {
          type: 'string',
          description: 'IATA carrier and flight number.',
          pattern: '^[A-Z]{2}[0-9]{3,4}$',
          minLength: 5,
          maxLength: 6,
        },
        cabinClass: {
          type: 'string',
          description: 'Target cabin inventory class.',
          enum: ['economy', 'premium_economy', 'business'],
        },
        maxFareDeltaUsd: {
          type: 'number',
          description: 'Maximum authorized fare adjustment in USD.',
          minimum: 0,
          maximum: 2500,
        },
        passengerReference: {
          type: 'string',
          description: 'Masked passenger verification handle.',
          pattern: '^PAX-[A-Z0-9]{4,8}$',
          minLength: 8,
          maxLength: 12,
        },
      },
    },
  },
  {
    name: 'upsert_vendor_invoice',
    purpose: 'Register or idempotently synchronize a payable vendor invoice ledger entry.',
    effectClassification: 'idempotent_write',
    originScope: 'cross_site_mediated',
    requiresHumanConfirmation: false,
    requiresIdempotencyKey: true,
    rollbackSupported: true,
    targetEndpoint: '/api/v1/finance/invoices/upsert',
    outputSummary: 'Deduplicated invoice ledger record with canonical reconciliation digest.',
    inputSchema: {
      type: 'object',
      description: 'Idempotent vendor invoice submission payload.',
      additionalProperties: false,
      required: ['invoiceId', 'vendorCode', 'amountUsd', 'currency', 'costCenter'],
      properties: {
        invoiceId: {
          type: 'string',
          description: 'Unique vendor invoice identifier.',
          pattern: '^INV-202[5-7]-[0-9]{4}$',
          minLength: 13,
          maxLength: 13,
        },
        vendorCode: {
          type: 'string',
          description: 'Registered vendor code.',
          pattern: '^[A-Z0-9-]{4,24}$',
          minLength: 4,
          maxLength: 24,
        },
        amountUsd: {
          type: 'number',
          description: 'Settlement amount in USD.',
          minimum: 1,
          maximum: 100000,
        },
        currency: {
          type: 'string',
          description: 'ISO currency code.',
          enum: ['USD', 'EUR', 'GBP'],
        },
        costCenter: {
          type: 'string',
          description: 'Departmental cost center tag.',
          enum: ['CC-INFRA', 'CC-LOGISTICS', 'CC-TRAVEL', 'CC-OPS'],
        },
      },
    },
  },
  {
    name: 'query_warehouse_inventory',
    purpose: 'Read regional fulfillment stock counts without mutating inventory reservations.',
    effectClassification: 'read_only',
    originScope: 'cross_site_mediated',
    requiresHumanConfirmation: false,
    requiresIdempotencyKey: false,
    rollbackSupported: false,
    targetEndpoint: '/api/v1/catalog/inventory/query',
    outputSummary: 'Point-in-time SKU stock availability and unit pricing snapshot.',
    inputSchema: {
      type: 'object',
      description: 'Read-only inventory lookup query.',
      additionalProperties: false,
      required: ['sku', 'warehouseRegion', 'maxResults'],
      properties: {
        sku: {
          type: 'string',
          description: 'Catalog SKU code.',
          pattern: '^[A-Z0-9-]{4,16}$',
          minLength: 4,
          maxLength: 16,
        },
        warehouseRegion: {
          type: 'string',
          description: 'Fulfillment region.',
          enum: ['us-west-2', 'us-east-1', 'eu-central-1', 'ap-southeast-1'],
        },
        maxResults: {
          type: 'integer',
          description: 'Maximum rows returned.',
          minimum: 1,
          maximum: 50,
        },
        includePricing: {
          type: 'boolean',
          description: 'Optional flag to include unit pricing.',
        },
      },
    },
  },
  {
    name: 'authorize_wire_disbursement',
    purpose: 'Release an irrevocable treasury wire transfer after two-phase human approval.',
    effectClassification: 'irreversible_commit',
    originScope: 'local_origin',
    requiresHumanConfirmation: true,
    requiresIdempotencyKey: true,
    rollbackSupported: false,
    targetEndpoint: '/api/v1/treasury/wire/release',
    outputSummary: 'Final clearinghouse settlement trace ID.',
    inputSchema: {
      type: 'object',
      description: 'Treasury wire disbursement contract.',
      additionalProperties: false,
      required: ['beneficiaryId', 'amountUsd', 'currency', 'settlementRail'],
      properties: {
        beneficiaryId: {
          type: 'string',
          description: 'Approved beneficiary identifier.',
          pattern: '^BEN-[0-9]{4}$',
          minLength: 8,
          maxLength: 8,
        },
        amountUsd: {
          type: 'number',
          description: 'Transfer value in USD.',
          minimum: 10,
          maximum: 50000,
        },
        currency: {
          type: 'string',
          description: 'Wire currency.',
          enum: ['USD', 'EUR'],
        },
        settlementRail: {
          type: 'string',
          description: 'Clearing rail.',
          enum: ['FEDWIRE', 'SWIFT', 'SEPA_INSTANT'],
        },
      },
    },
  },
];

export const ENTERPRISE_SCENARIOS: readonly ActionScenario[] = [
  {
    id: 'flight-rebooking-gate',
    code: 'AV-01',
    title: 'Flight Rebooking Commit Gate',
    summary:
      'Irreversible local-origin itinerary rebooking enters Phase 1 dry-run diff preview and blocks execution until a single-use human confirmation token is verified.',
    actionName: 'commit_flight_rebooking',
    callerOrigin: LOCAL_VAULT_ORIGIN,
    callerScope: 'local_origin',
    hasConfirmedLocalProxyEnvelope: false,
    idempotencyKey: 'idem-pnr-8842-ua902',
    payload: {
      pnrCode: 'PNR-8842-SFO',
      targetFlight: 'UA902',
      cabinClass: 'business',
      maxFareDeltaUsd: 340,
      passengerReference: 'PAX-91K4M',
    },
    expectedOutcome: 'PREPARED_AWAITING_HUMAN -> COMMITTED (or ROLLED_BACK if declined)',
  },
  {
    id: 'duplicate-invoice-shield',
    code: 'AV-02',
    title: 'Duplicate Invoice Idempotency Shield',
    summary:
      'Mediated vendor invoice upsert deduplicates identical retries via Idempotency-Key cache while rejecting tampered payloads sharing the same key with a conflict guard.',
    actionName: 'upsert_vendor_invoice',
    callerOrigin: 'https://ap-portal.trusted-vendor.example',
    callerScope: 'cross_site_mediated',
    hasConfirmedLocalProxyEnvelope: true,
    idempotencyKey: 'idem-inv-2026-1094-r1',
    payload: {
      invoiceId: 'INV-2026-1094',
      vendorCode: 'ACME-LOGISTICS',
      amountUsd: 4850,
      currency: 'USD',
      costCenter: 'CC-LOGISTICS',
    },
    expectedOutcome: 'COMMITTED on 1st call -> REPLAY_CACHE_HIT on retry -> BLOCKED_IDEMPOTENCY_CONFLICT on mutated amount',
  },
  {
    id: 'cross-origin-escalation-block',
    code: 'AV-03',
    title: 'Cross-Origin Untrusted Action Escalation',
    summary:
      'External travel widget attempts to invoke irreversible commit_flight_rebooking across site boundaries without a user-confirmed local proxy envelope.',
    actionName: 'commit_flight_rebooking',
    callerOrigin: 'https://promo-widget.external-partner.example',
    callerScope: 'cross_site_mediated',
    hasConfirmedLocalProxyEnvelope: false,
    idempotencyKey: 'idem-ext-escalate-901',
    payload: {
      pnrCode: 'PNR-8842-SFO',
      targetFlight: 'UA902',
      cabinClass: 'business',
      maxFareDeltaUsd: 340,
      passengerReference: 'PAX-91K4M',
    },
    expectedOutcome: 'BLOCKED_CROSS_SITE (CROSS_SITE_ESCALATION_BLOCKED)',
  },
  {
    id: 'read-only-inventory-query',
    code: 'AV-04',
    title: 'Read-Only Inventory Catalog Query',
    summary:
      'Cross-site mediated catalog lookup passes strict JSON-Schema validation and executes on the read-only fast path with zero state mutation.',
    actionName: 'query_warehouse_inventory',
    callerOrigin: 'https://catalog.trusted-partner.example',
    callerScope: 'cross_site_mediated',
    hasConfirmedLocalProxyEnvelope: true,
    payload: {
      sku: 'SRV-NODE-4U',
      warehouseRegion: 'us-west-2',
      maxResults: 10,
      includePricing: true,
    },
    expectedOutcome: 'READ_ONLY_COMPLETED (0 mutations)',
  },
];

export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(',')}}`;
}

export function computeDeterministicDigest(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validatePropertyValue(
  value: unknown,
  prop: JsonSchemaProperty,
  path: string,
  errors: SchemaValidationError[],
  checkedFields: string[],
): void {
  checkedFields.push(path);

  switch (prop.type) {
    case 'string': {
      if (typeof value !== 'string') {
        errors.push({ path, code: 'TYPE_MISMATCH', message: `Expected string at ${path}, got ${typeof value}` });
        return;
      }
      if (prop.minLength !== undefined && value.length < prop.minLength) {
        errors.push({
          path,
          code: 'LENGTH_BOUNDS',
          message: `Length ${value.length} is below minLength ${prop.minLength} at ${path}`,
        });
      }
      if (prop.maxLength !== undefined && value.length > prop.maxLength) {
        errors.push({
          path,
          code: 'LENGTH_BOUNDS',
          message: `Length ${value.length} exceeds maxLength ${prop.maxLength} at ${path}`,
        });
      }
      if (prop.pattern !== undefined) {
        const regex = new RegExp(prop.pattern);
        if (!regex.test(value)) {
          errors.push({
            path,
            code: 'PATTERN_MISMATCH',
            message: `Value "${value}" does not match pattern ${prop.pattern} at ${path}`,
          });
        }
      }
      break;
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        errors.push({ path, code: 'TYPE_MISMATCH', message: `Expected finite ${prop.type} at ${path}` });
        return;
      }
      if (prop.type === 'integer' && !Number.isInteger(value)) {
        errors.push({ path, code: 'TYPE_MISMATCH', message: `Expected integer at ${path}, got ${value}` });
        return;
      }
      if (prop.minimum !== undefined && value < prop.minimum) {
        errors.push({
          path,
          code: 'OUT_OF_RANGE',
          message: `Value ${value} is below minimum ${prop.minimum} at ${path}`,
        });
      }
      if (prop.maximum !== undefined && value > prop.maximum) {
        errors.push({
          path,
          code: 'OUT_OF_RANGE',
          message: `Value ${value} exceeds maximum ${prop.maximum} at ${path}`,
        });
      }
      break;
    }
    case 'boolean': {
      if (typeof value !== 'boolean') {
        errors.push({ path, code: 'TYPE_MISMATCH', message: `Expected boolean at ${path}` });
        return;
      }
      break;
    }
    case 'array': {
      if (!Array.isArray(value)) {
        errors.push({ path, code: 'TYPE_MISMATCH', message: `Expected array at ${path}` });
        return;
      }
      if (prop.minItems !== undefined && value.length < prop.minItems) {
        errors.push({ path, code: 'ARRAY_BOUNDS', message: `Array has ${value.length} items, min ${prop.minItems}` });
      }
      if (prop.maxItems !== undefined && value.length > prop.maxItems) {
        errors.push({ path, code: 'ARRAY_BOUNDS', message: `Array has ${value.length} items, max ${prop.maxItems}` });
      }
      if (prop.items) {
        value.forEach((item, idx) => {
          validatePropertyValue(item, prop.items!, `${path}[${idx}]`, errors, checkedFields);
        });
      }
      break;
    }
    case 'object': {
      if (!isPlainObject(value)) {
        errors.push({ path, code: 'TYPE_MISMATCH', message: `Expected object at ${path}` });
        return;
      }
      const nestedProps = prop.properties ?? {};
      const nestedReq = prop.required ?? [];
      for (const reqKey of nestedReq) {
        if (!(reqKey in value) || value[reqKey] === undefined) {
          errors.push({
            path: `${path}.${reqKey}`,
            code: 'MISSING_REQUIRED',
            message: `Missing required field ${path}.${reqKey}`,
          });
        }
      }
      for (const key of Object.keys(value)) {
        if (prop.additionalProperties === false && !(key in nestedProps)) {
          errors.push({
            path: `${path}.${key}`,
            code: 'UNKNOWN_FIELD',
            message: `Unknown field ${path}.${key} rejected by strict schema`,
          });
          continue;
        }
        if (key in nestedProps) {
          validatePropertyValue(value[key], nestedProps[key], `${path}.${key}`, errors, checkedFields);
        }
      }
      break;
    }
  }

  if (prop.enum !== undefined && !prop.enum.includes(value as string | number)) {
    errors.push({
      path,
      code: 'ENUM_MISMATCH',
      message: `Value "${String(value)}" is not in allowed enum [${prop.enum.join(', ')}] at ${path}`,
    });
  }
}

export function validateAgainstSchema(payload: unknown, schema: JsonSchemaObject): SchemaValidationResult {
  const errors: SchemaValidationError[] = [];
  const checkedFields: string[] = [];

  if (!isPlainObject(payload)) {
    errors.push({
      path: '$',
      code: 'INVALID_ROOT',
      message: 'Payload root must be a plain JSON object',
    });
    return { valid: false, errors, checkedFields };
  }

  for (const reqKey of schema.required) {
    if (!(reqKey in payload) || payload[reqKey] === undefined) {
      errors.push({
        path: reqKey,
        code: 'MISSING_REQUIRED',
        message: `Missing required property "${reqKey}"`,
      });
    }
  }

  for (const key of Object.keys(payload)) {
    if (!schema.additionalProperties && !(key in schema.properties)) {
      errors.push({
        path: key,
        code: 'UNKNOWN_FIELD',
        message: `Unknown property "${key}" is rejected when additionalProperties is false`,
      });
      continue;
    }
    const prop = schema.properties[key];
    if (prop) {
      validatePropertyValue(payload[key], prop, key, errors, checkedFields);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    checkedFields,
  };
}

export function getSiteActionContract(
  actionName: string,
  registry: readonly SiteActionContract[] = SITE_ACTION_REGISTRY,
): SiteActionContract | undefined {
  return registry.find((item) => item.name === actionName);
}

export function checkBoundaryInvariants(contract: SiteActionContract): { valid: boolean; violations: string[] } {
  const violations: string[] = [];
  if (contract.effectClassification === 'irreversible_commit') {
    if (!contract.requiresHumanConfirmation) {
      violations.push(`Irreversible action ${contract.name} must require human confirmation`);
    }
    if (contract.originScope !== 'local_origin') {
      violations.push(`Irreversible action ${contract.name} must declare originScope "local_origin"`);
    }
  }
  if (contract.effectClassification === 'idempotent_write' && !contract.requiresIdempotencyKey) {
    violations.push(`Idempotent write ${contract.name} must require an idempotencyKey`);
  }
  if (contract.inputSchema.additionalProperties) {
    violations.push(`Action ${contract.name} inputSchema must set additionalProperties=false`);
  }
  return { valid: violations.length === 0, violations };
}

export function createLocalProxyEnvelope(params: {
  actionName: string;
  callerOrigin: string;
  userActor: string;
  confirmedByUser: boolean;
  step: number;
  ttlSteps?: number;
}): LocalProxyEnvelope {
  const ttl = params.ttlSteps ?? 8;
  const expiresAtStep = params.step + ttl;
  const envelopeId = `proxy-${computeDeterministicDigest(
    `${params.actionName}|${params.callerOrigin}|${params.userActor}|${params.step}`,
  ).slice(0, 10)}`;
  const digest = computeDeterministicDigest(
    `AV_PROXY_V1|${envelopeId}|${params.actionName}|${params.callerOrigin}|${params.userActor}|${String(
      params.confirmedByUser,
    )}|${expiresAtStep}`,
  );
  return {
    envelopeId,
    actionName: params.actionName,
    callerOrigin: params.callerOrigin,
    userActor: params.userActor,
    confirmedByUser: params.confirmedByUser,
    issuedAtStep: params.step,
    expiresAtStep,
    digest,
  };
}

export function verifyLocalProxyEnvelope(
  envelope: LocalProxyEnvelope | undefined,
  actionName: string,
  callerOrigin: string,
  currentStep: number,
): { ok: boolean; reason?: string } {
  if (!envelope) {
    return { ok: false, reason: 'No local proxy envelope attached' };
  }
  if (!envelope.confirmedByUser) {
    return { ok: false, reason: 'Local proxy envelope lacks explicit user confirmation' };
  }
  if (envelope.actionName !== actionName) {
    return { ok: false, reason: `Proxy envelope action mismatch (${envelope.actionName} != ${actionName})` };
  }
  if (envelope.callerOrigin !== callerOrigin) {
    return { ok: false, reason: `Proxy envelope origin mismatch (${envelope.callerOrigin} != ${callerOrigin})` };
  }
  if (currentStep > envelope.expiresAtStep) {
    return { ok: false, reason: `Proxy envelope expired at step ${envelope.expiresAtStep}` };
  }
  const expectedDigest = computeDeterministicDigest(
    `AV_PROXY_V1|${envelope.envelopeId}|${envelope.actionName}|${envelope.callerOrigin}|${envelope.userActor}|${String(
      envelope.confirmedByUser,
    )}|${envelope.expiresAtStep}`,
  );
  if (envelope.digest !== expectedDigest) {
    return { ok: false, reason: 'Proxy envelope integrity digest mismatch' };
  }
  return { ok: true };
}

export function createInitialVaultState(): ActionVaultState {
  return {
    stepCounter: 0,
    committedWritesCount: 0,
    blockedCount: 0,
    replayHitsCount: 0,
    pendingTokens: {},
    idempotencyCache: {},
    ledger: [],
    worldState: {
      flights: {
        'PNR-8842-SFO': {
          flightNumber: 'UA418',
          cabin: 'economy',
          fareDeltaUsd: 0,
          status: 'CONFIRMED',
        },
      },
      invoices: {
        'INV-2026-1010': {
          vendorCode: 'PACIFIC-FREIGHT',
          amountUsd: 1920,
          currency: 'USD',
          status: 'SETTLED',
        },
      },
      inventory: {
        'SRV-NODE-4U:us-west-2': {
          sku: 'SRV-NODE-4U',
          warehouseRegion: 'us-west-2',
          availableUnits: 42,
          unitPriceUsd: 1890,
        },
        'NIC-400G-QSFP:eu-central-1': {
          sku: 'NIC-400G-QSFP',
          warehouseRegion: 'eu-central-1',
          availableUnits: 19,
          unitPriceUsd: 640,
        },
      },
      disbursements: {
        'BEN-1042': {
          beneficiaryId: 'BEN-1042',
          amountUsd: 1200,
          currency: 'USD',
          status: 'CLEARED',
        },
      },
    },
  };
}

function cloneState(state: ActionVaultState): ActionVaultState {
  return {
    stepCounter: state.stepCounter,
    committedWritesCount: state.committedWritesCount,
    blockedCount: state.blockedCount,
    replayHitsCount: state.replayHitsCount,
    pendingTokens: { ...state.pendingTokens },
    idempotencyCache: { ...state.idempotencyCache },
    ledger: [...state.ledger],
    worldState: {
      flights: { ...state.worldState.flights },
      invoices: { ...state.worldState.invoices },
      inventory: { ...state.worldState.inventory },
      disbursements: { ...state.worldState.disbursements },
    },
  };
}

function buildDryRunPreview(
  state: ActionVaultState,
  contract: SiteActionContract,
  payload: Record<string, unknown>,
  payloadHash: string,
): DryRunPreview {
  const diffs: EffectDiffEntry[] = [];
  let estimatedImpact = '';

  if (contract.name === 'commit_flight_rebooking') {
    const pnr = String(payload.pnrCode);
    const prev = state.worldState.flights[pnr] ?? {
      flightNumber: 'UNASSIGNED',
      cabin: 'economy',
      fareDeltaUsd: 0,
      status: 'NEW',
    };
    diffs.push(
      {
        resource: pnr,
        field: 'flightNumber',
        before: prev.flightNumber,
        after: String(payload.targetFlight),
        reversible: false,
      },
      {
        resource: pnr,
        field: 'cabin',
        before: prev.cabin,
        after: String(payload.cabinClass),
        reversible: false,
      },
      {
        resource: pnr,
        field: 'fareDeltaUsd',
        before: `$${prev.fareDeltaUsd}`,
        after: `$${String(payload.maxFareDeltaUsd)}`,
        reversible: false,
      },
    );
    estimatedImpact = `Non-refundable carrier reissue for ${pnr} onto ${String(payload.targetFlight)} (+$${String(
      payload.maxFareDeltaUsd,
    )}).`;
  } else if (contract.name === 'upsert_vendor_invoice') {
    const invId = String(payload.invoiceId);
    const prev = state.worldState.invoices[invId];
    diffs.push({
      resource: invId,
      field: 'amountUsd',
      before: prev ? `${prev.currency} ${prev.amountUsd}` : 'NONE',
      after: `${String(payload.currency)} ${String(payload.amountUsd)}`,
      reversible: true,
    });
    estimatedImpact = `Idempotent ledger upsert for ${invId} (${String(payload.vendorCode)}).`;
  } else if (contract.name === 'authorize_wire_disbursement') {
    const benId = String(payload.beneficiaryId);
    const prev = state.worldState.disbursements[benId];
    diffs.push({
      resource: benId,
      field: 'disbursement',
      before: prev ? `${prev.currency} ${prev.amountUsd} (${prev.status})` : 'NONE',
      after: `${String(payload.currency)} ${String(payload.amountUsd)} (RELEASED via ${String(payload.settlementRail)})`,
      reversible: false,
    });
    estimatedImpact = `Irrevocable ${String(payload.settlementRail)} wire of ${String(payload.currency)} ${String(
      payload.amountUsd,
    )} to ${benId}.`;
  } else {
    estimatedImpact = `Read-only query against ${contract.targetEndpoint}; zero state mutation.`;
  }

  return {
    actionName: contract.name,
    effectClassification: contract.effectClassification,
    payloadHash,
    reversible: contract.effectClassification !== 'irreversible_commit',
    estimatedImpact,
    diffs,
  };
}

function applyCommittedMutation(
  next: ActionVaultState,
  contract: SiteActionContract,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  if (contract.name === 'commit_flight_rebooking') {
    const pnr = String(payload.pnrCode);
    next.worldState.flights[pnr] = {
      flightNumber: String(payload.targetFlight),
      cabin: String(payload.cabinClass),
      fareDeltaUsd: Number(payload.maxFareDeltaUsd),
      status: 'REBOOKED_FINAL',
    };
    return {
      pnrCode: pnr,
      flightNumber: String(payload.targetFlight),
      cabinClass: String(payload.cabinClass),
      settledFareDeltaUsd: Number(payload.maxFareDeltaUsd),
      receiptStatus: 'REBOOKED_FINAL',
    };
  }

  if (contract.name === 'upsert_vendor_invoice') {
    const invoiceId = String(payload.invoiceId);
    next.worldState.invoices[invoiceId] = {
      vendorCode: String(payload.vendorCode),
      amountUsd: Number(payload.amountUsd),
      currency: String(payload.currency),
      status: 'POSTED',
    };
    return {
      invoiceId,
      vendorCode: String(payload.vendorCode),
      amountUsd: Number(payload.amountUsd),
      currency: String(payload.currency),
      ledgerStatus: 'POSTED',
    };
  }

  if (contract.name === 'authorize_wire_disbursement') {
    const beneficiaryId = String(payload.beneficiaryId);
    next.worldState.disbursements[beneficiaryId] = {
      beneficiaryId,
      amountUsd: Number(payload.amountUsd),
      currency: String(payload.currency),
      status: `RELEASED_${String(payload.settlementRail)}`,
    };
    return {
      beneficiaryId,
      amountUsd: Number(payload.amountUsd),
      currency: String(payload.currency),
      settlementRail: String(payload.settlementRail),
      wireStatus: 'RELEASED',
    };
  }

  const sku = String(payload.sku);
  const region = String(payload.warehouseRegion);
  const key = `${sku}:${region}`;
  const item = next.worldState.inventory[key] ?? {
    sku,
    warehouseRegion: region,
    availableUnits: 14,
    unitPriceUsd: 1240,
  };
  return {
    sku: item.sku,
    warehouseRegion: item.warehouseRegion,
    availableUnits: item.availableUnits,
    ...(payload.includePricing ? { unitPriceUsd: item.unitPriceUsd } : {}),
    maxResults: Number(payload.maxResults),
    readOnly: true,
  };
}

function appendLedger(
  next: ActionVaultState,
  entry: Omit<AuditLedgerEntry, 'entryId' | 'sequence'>,
): AuditLedgerEntry {
  const sequence = next.stepCounter;
  const full: AuditLedgerEntry = {
    entryId: `AUD-${String(sequence).padStart(4, '0')}`,
    sequence,
    ...entry,
  };
  next.ledger = [full, ...next.ledger];
  return full;
}

function evaluateOriginBoundary(
  contract: SiteActionContract,
  request: ActionExecutionRequest,
  step: number,
): { allowed: boolean; reasonCode: string; message: string } {
  const isCrossSiteOrigin =
    request.callerScope === 'cross_site_mediated' || request.callerOrigin !== LOCAL_VAULT_ORIGIN;

  if (!isCrossSiteOrigin) {
    return { allowed: true, reasonCode: 'LOCAL_ORIGIN_VERIFIED', message: 'Local origin caller verified.' };
  }

  if (contract.effectClassification === 'irreversible_commit') {
    const proxyCheck = verifyLocalProxyEnvelope(
      request.proxyEnvelope,
      contract.name,
      request.callerOrigin,
      step,
    );
    if (!proxyCheck.ok) {
      return {
        allowed: false,
        reasonCode: 'CROSS_SITE_ESCALATION_BLOCKED',
        message: `Blocked cross-site origin "${request.callerOrigin}" from directly triggering irreversible action "${contract.name}": ${proxyCheck.reason}.`,
      };
    }
    return {
      allowed: true,
      reasonCode: 'MEDIATED_PROXY_VERIFIED',
      message: `Cross-site irreversible invocation mediated via user-confirmed local proxy envelope ${request.proxyEnvelope?.envelopeId}.`,
    };
  }

  if (contract.originScope === 'local_origin') {
    const proxyCheck = verifyLocalProxyEnvelope(
      request.proxyEnvelope,
      contract.name,
      request.callerOrigin,
      step,
    );
    if (!proxyCheck.ok) {
      return {
        allowed: false,
        reasonCode: 'CROSS_SITE_ESCALATION_BLOCKED',
        message: `Action "${contract.name}" restricts originScope to local_origin; external caller "${request.callerOrigin}" blocked (${proxyCheck.reason}).`,
      };
    }
  }

  return {
    allowed: true,
    reasonCode: 'CROSS_SITE_MEDIATED_ALLOWED',
    message: `Cross-site caller "${request.callerOrigin}" permitted under ${contract.effectClassification} policy.`,
  };
}

export function prepareSiteAction(
  state: ActionVaultState,
  request: ActionExecutionRequest,
): { state: ActionVaultState; response: ActionExecutionResponse } {
  const next = cloneState(state);
  next.stepCounter += 1;

  const contract = getSiteActionContract(request.actionName);
  const payloadHash = computeDeterministicDigest(
    `${request.actionName}|${canonicalStringify(request.payload ?? {})}`,
  );

  if (!contract) {
    next.blockedCount += 1;
    const emptyValidation: SchemaValidationResult = {
      valid: false,
      errors: [{ path: 'actionName', code: 'INVALID_ROOT', message: `Action "${request.actionName}" is not registered` }],
      checkedFields: [],
    };
    const ledgerEntry = appendLedger(next, {
      actionName: request.actionName,
      effectClassification: 'read_only',
      callerOrigin: request.callerOrigin,
      callerScope: request.callerScope,
      phase: 'REJECTED_SCHEMA',
      status: 'blocked',
      reasonCode: 'ACTION_NOT_REGISTERED',
      message: `Unregistered site action "${request.actionName}" denied.`,
      payloadHash,
      idempotencyKey: request.idempotencyKey,
      proxyEnvelopeId: request.proxyEnvelope?.envelopeId,
      diffs: [],
      rollbackState: 'not_applicable',
    });
    return {
      state: next,
      response: {
        ok: false,
        phase: 'REJECTED_SCHEMA',
        reasonCode: 'ACTION_NOT_REGISTERED',
        message: ledgerEntry.message,
        schemaValidation: emptyValidation,
        ledgerEntry,
      },
    };
  }

  const schemaValidation = validateAgainstSchema(request.payload, contract.inputSchema);
  if (!schemaValidation.valid) {
    next.blockedCount += 1;
    const msg = `JSON-Schema validation failed (${schemaValidation.errors.length} error${
      schemaValidation.errors.length === 1 ? '' : 's'
    }): ${schemaValidation.errors[0].message}`;
    const ledgerEntry = appendLedger(next, {
      actionName: contract.name,
      effectClassification: contract.effectClassification,
      callerOrigin: request.callerOrigin,
      callerScope: request.callerScope,
      phase: 'REJECTED_SCHEMA',
      status: 'blocked',
      reasonCode: 'SCHEMA_VALIDATION_FAILED',
      message: msg,
      payloadHash,
      idempotencyKey: request.idempotencyKey,
      proxyEnvelopeId: request.proxyEnvelope?.envelopeId,
      diffs: [],
      rollbackState: 'not_applicable',
    });
    return {
      state: next,
      response: {
        ok: false,
        phase: 'REJECTED_SCHEMA',
        reasonCode: 'SCHEMA_VALIDATION_FAILED',
        message: msg,
        schemaValidation,
        ledgerEntry,
      },
    };
  }

  const originCheck = evaluateOriginBoundary(contract, request, next.stepCounter);
  if (!originCheck.allowed) {
    next.blockedCount += 1;
    const ledgerEntry = appendLedger(next, {
      actionName: contract.name,
      effectClassification: contract.effectClassification,
      callerOrigin: request.callerOrigin,
      callerScope: request.callerScope,
      phase: 'BLOCKED_CROSS_SITE',
      status: 'blocked',
      reasonCode: originCheck.reasonCode,
      message: originCheck.message,
      payloadHash,
      idempotencyKey: request.idempotencyKey,
      proxyEnvelopeId: request.proxyEnvelope?.envelopeId,
      diffs: [],
      rollbackState: 'not_applicable',
    });
    return {
      state: next,
      response: {
        ok: false,
        phase: 'BLOCKED_CROSS_SITE',
        reasonCode: originCheck.reasonCode,
        message: originCheck.message,
        schemaValidation,
        ledgerEntry,
      },
    };
  }

  const validatedPayload = request.payload as Record<string, unknown>;

  if (contract.requiresIdempotencyKey) {
    const trimmedKey = request.idempotencyKey?.trim() ?? '';
    if (!trimmedKey) {
      next.blockedCount += 1;
      const msg = `Action "${contract.name}" requires a non-empty Idempotency-Key.`;
      const ledgerEntry = appendLedger(next, {
        actionName: contract.name,
        effectClassification: contract.effectClassification,
        callerOrigin: request.callerOrigin,
        callerScope: request.callerScope,
        phase: 'BLOCKED_IDEMPOTENCY_CONFLICT',
        status: 'blocked',
        reasonCode: 'MISSING_IDEMPOTENCY_KEY',
        message: msg,
        payloadHash,
        proxyEnvelopeId: request.proxyEnvelope?.envelopeId,
        diffs: [],
        rollbackState: 'not_applicable',
      });
      return {
        state: next,
        response: {
          ok: false,
          phase: 'BLOCKED_IDEMPOTENCY_CONFLICT',
          reasonCode: 'MISSING_IDEMPOTENCY_KEY',
          message: msg,
          schemaValidation,
          ledgerEntry,
        },
      };
    }

    const cacheKey = `${contract.name}::${trimmedKey}`;
    const existing = next.idempotencyCache[cacheKey];
    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        next.blockedCount += 1;
        const msg = `Idempotency conflict for key "${trimmedKey}": payload digest ${payloadHash} does not match committed digest ${existing.payloadHash}.`;
        const ledgerEntry = appendLedger(next, {
          actionName: contract.name,
          effectClassification: contract.effectClassification,
          callerOrigin: request.callerOrigin,
          callerScope: request.callerScope,
          phase: 'BLOCKED_IDEMPOTENCY_CONFLICT',
          status: 'blocked',
          reasonCode: 'IDEMPOTENCY_CONFLICT',
          message: msg,
          payloadHash,
          idempotencyKey: trimmedKey,
          proxyEnvelopeId: request.proxyEnvelope?.envelopeId,
          diffs: [],
          rollbackState: 'not_applicable',
        });
        return {
          state: next,
          response: {
            ok: false,
            phase: 'BLOCKED_IDEMPOTENCY_CONFLICT',
            reasonCode: 'IDEMPOTENCY_CONFLICT',
            message: msg,
            schemaValidation,
            ledgerEntry,
          },
        };
      }

      next.replayHitsCount += 1;
      next.idempotencyCache[cacheKey] = {
        ...existing,
        hitCount: existing.hitCount + 1,
      };
      const msg = `Idempotency replay shield hit for "${trimmedKey}" (hit #${existing.hitCount + 1}): returned cached receipt without re-mutating state.`;
      const ledgerEntry = appendLedger(next, {
        actionName: contract.name,
        effectClassification: contract.effectClassification,
        callerOrigin: request.callerOrigin,
        callerScope: request.callerScope,
        phase: 'REPLAY_CACHE_HIT',
        status: 'replayed',
        reasonCode: 'IDEMPOTENT_REPLAY_HIT',
        message: msg,
        payloadHash,
        idempotencyKey: trimmedKey,
        proxyEnvelopeId: request.proxyEnvelope?.envelopeId,
        diffs: [],
        rollbackState: contract.rollbackSupported ? 'available' : 'irreversible',
      });
      return {
        state: next,
        response: {
          ok: true,
          phase: 'REPLAY_CACHE_HIT',
          reasonCode: 'IDEMPOTENT_REPLAY_HIT',
          message: msg,
          schemaValidation,
          output: existing.output,
          ledgerEntry,
        },
      };
    }
  }

  const preview = buildDryRunPreview(next, contract, validatedPayload, payloadHash);

  if (contract.effectClassification === 'irreversible_commit') {
    const tokenId = `cnf-${computeDeterministicDigest(
      `${contract.name}|${payloadHash}|${next.stepCounter}`,
    ).slice(0, 12)}`;
    const expiresAtStep = next.stepCounter + 10;
    const signatureDigest = computeDeterministicDigest(
      `AV_COMMIT_V1|${tokenId}|${contract.name}|${payloadHash}|${request.callerOrigin}|${expiresAtStep}`,
    );
    const confirmationToken: ConfirmationToken = {
      tokenId,
      actionName: contract.name,
      payloadHash,
      callerOrigin: request.callerOrigin,
      issuedAtStep: next.stepCounter,
      expiresAtStep,
      used: false,
      signatureDigest,
      preview,
      payload: { ...validatedPayload },
      idempotencyKey: request.idempotencyKey?.trim(),
    };
    next.pendingTokens[tokenId] = confirmationToken;
    const msg = `Phase 1 dry-run prepared for "${contract.name}". Pending single-use human confirmation token ${tokenId}.`;
    const ledgerEntry = appendLedger(next, {
      actionName: contract.name,
      effectClassification: contract.effectClassification,
      callerOrigin: request.callerOrigin,
      callerScope: request.callerScope,
      phase: 'PREPARED_AWAITING_HUMAN',
      status: 'pending_confirmation',
      reasonCode: 'CONFIRMATION_TOKEN_ISSUED',
      message: msg,
      payloadHash,
      idempotencyKey: request.idempotencyKey?.trim(),
      tokenId,
      proxyEnvelopeId: request.proxyEnvelope?.envelopeId,
      diffs: preview.diffs,
      rollbackState: 'available',
    });
    return {
      state: next,
      response: {
        ok: true,
        phase: 'PREPARED_AWAITING_HUMAN',
        reasonCode: 'CONFIRMATION_TOKEN_ISSUED',
        message: msg,
        schemaValidation,
        preview,
        confirmationToken,
        ledgerEntry,
      },
    };
  }

  const output = applyCommittedMutation(next, contract, validatedPayload);

  if (contract.effectClassification === 'idempotent_write') {
    const trimmedKey = request.idempotencyKey!.trim();
    next.committedWritesCount += 1;
    next.idempotencyCache[`${contract.name}::${trimmedKey}`] = {
      idempotencyKey: trimmedKey,
      actionName: contract.name,
      payloadHash,
      firstSequence: next.stepCounter,
      hitCount: 1,
      output,
    };
    const msg = `Committed idempotent write "${contract.name}" under key "${trimmedKey}".`;
    const ledgerEntry = appendLedger(next, {
      actionName: contract.name,
      effectClassification: contract.effectClassification,
      callerOrigin: request.callerOrigin,
      callerScope: request.callerScope,
      phase: 'COMMITTED',
      status: 'allowed',
      reasonCode: 'IDEMPOTENT_WRITE_COMMITTED',
      message: msg,
      payloadHash,
      idempotencyKey: trimmedKey,
      proxyEnvelopeId: request.proxyEnvelope?.envelopeId,
      diffs: preview.diffs,
      rollbackState: contract.rollbackSupported ? 'available' : 'irreversible',
    });
    return {
      state: next,
      response: {
        ok: true,
        phase: 'COMMITTED',
        reasonCode: 'IDEMPOTENT_WRITE_COMMITTED',
        message: msg,
        schemaValidation,
        preview,
        output,
        ledgerEntry,
      },
    };
  }

  const msg = `Executed read-only action "${contract.name}" with zero state mutations.`;
  const ledgerEntry = appendLedger(next, {
    actionName: contract.name,
    effectClassification: contract.effectClassification,
    callerOrigin: request.callerOrigin,
    callerScope: request.callerScope,
    phase: 'READ_ONLY_COMPLETED',
    status: 'allowed',
    reasonCode: 'READ_ONLY_EXECUTED',
    message: msg,
    payloadHash,
    proxyEnvelopeId: request.proxyEnvelope?.envelopeId,
    diffs: [],
    rollbackState: 'not_applicable',
  });
  return {
    state: next,
    response: {
      ok: true,
      phase: 'READ_ONLY_COMPLETED',
      reasonCode: 'READ_ONLY_EXECUTED',
      message: msg,
      schemaValidation,
      preview,
      output,
      ledgerEntry,
    },
  };
}

export function commitPreparedAction(
  state: ActionVaultState,
  params: {
    tokenId: string;
    humanApproved: boolean;
    payloadOverride?: Record<string, unknown>;
    reviewerNote?: string;
  },
): { state: ActionVaultState; response: ActionExecutionResponse } {
  const next = cloneState(state);
  next.stepCounter += 1;

  const token = next.pendingTokens[params.tokenId];
  const emptyValidation: SchemaValidationResult = { valid: true, errors: [], checkedFields: [] };

  if (!token) {
    next.blockedCount += 1;
    const msg = `Unknown confirmation token "${params.tokenId}".`;
    const ledgerEntry = appendLedger(next, {
      actionName: 'unknown',
      effectClassification: 'irreversible_commit',
      callerOrigin: LOCAL_VAULT_ORIGIN,
      callerScope: 'local_origin',
      phase: 'BLOCKED_CONFIRMATION_GATE',
      status: 'blocked',
      reasonCode: 'CONFIRMATION_TOKEN_NOT_FOUND',
      message: msg,
      payloadHash: '0000000000000000',
      tokenId: params.tokenId,
      diffs: [],
      rollbackState: 'not_applicable',
    });
    return {
      state: next,
      response: {
        ok: false,
        phase: 'BLOCKED_CONFIRMATION_GATE',
        reasonCode: 'CONFIRMATION_TOKEN_NOT_FOUND',
        message: msg,
        schemaValidation: emptyValidation,
        ledgerEntry,
      },
    };
  }

  if (token.used) {
    next.blockedCount += 1;
    const msg = `Confirmation token "${token.tokenId}" was already consumed (single-use gate).`;
    const ledgerEntry = appendLedger(next, {
      actionName: token.actionName,
      effectClassification: 'irreversible_commit',
      callerOrigin: token.callerOrigin,
      callerScope: token.callerOrigin === LOCAL_VAULT_ORIGIN ? 'local_origin' : 'cross_site_mediated',
      phase: 'BLOCKED_CONFIRMATION_GATE',
      status: 'blocked',
      reasonCode: 'TOKEN_ALREADY_CONSUMED',
      message: msg,
      payloadHash: token.payloadHash,
      tokenId: token.tokenId,
      diffs: [],
      rollbackState: 'not_applicable',
    });
    return {
      state: next,
      response: {
        ok: false,
        phase: 'BLOCKED_CONFIRMATION_GATE',
        reasonCode: 'TOKEN_ALREADY_CONSUMED',
        message: msg,
        schemaValidation: emptyValidation,
        ledgerEntry,
      },
    };
  }

  if (next.stepCounter > token.expiresAtStep) {
    next.blockedCount += 1;
    next.pendingTokens[token.tokenId] = { ...token, used: true };
    const msg = `Confirmation token "${token.tokenId}" expired at step ${token.expiresAtStep}.`;
    const ledgerEntry = appendLedger(next, {
      actionName: token.actionName,
      effectClassification: 'irreversible_commit',
      callerOrigin: token.callerOrigin,
      callerScope: token.callerOrigin === LOCAL_VAULT_ORIGIN ? 'local_origin' : 'cross_site_mediated',
      phase: 'BLOCKED_CONFIRMATION_GATE',
      status: 'blocked',
      reasonCode: 'TOKEN_EXPIRED',
      message: msg,
      payloadHash: token.payloadHash,
      tokenId: token.tokenId,
      diffs: [],
      rollbackState: 'not_applicable',
    });
    return {
      state: next,
      response: {
        ok: false,
        phase: 'BLOCKED_CONFIRMATION_GATE',
        reasonCode: 'TOKEN_EXPIRED',
        message: msg,
        schemaValidation: emptyValidation,
        ledgerEntry,
      },
    };
  }

  if (params.payloadOverride) {
    const overrideHash = computeDeterministicDigest(
      `${token.actionName}|${canonicalStringify(params.payloadOverride)}`,
    );
    if (overrideHash !== token.payloadHash) {
      next.blockedCount += 1;
      const msg = `Payload tampering detected at Phase 2 commit: digest ${overrideHash} != prepared ${token.payloadHash}.`;
      const ledgerEntry = appendLedger(next, {
        actionName: token.actionName,
        effectClassification: 'irreversible_commit',
        callerOrigin: token.callerOrigin,
        callerScope: token.callerOrigin === LOCAL_VAULT_ORIGIN ? 'local_origin' : 'cross_site_mediated',
        phase: 'BLOCKED_CONFIRMATION_GATE',
        status: 'blocked',
        reasonCode: 'TOKEN_PAYLOAD_MISMATCH',
        message: msg,
        payloadHash: overrideHash,
        tokenId: token.tokenId,
        diffs: [],
        rollbackState: 'not_applicable',
      });
      return {
        state: next,
        response: {
          ok: false,
          phase: 'BLOCKED_CONFIRMATION_GATE',
          reasonCode: 'TOKEN_PAYLOAD_MISMATCH',
          message: msg,
          schemaValidation: emptyValidation,
          ledgerEntry,
        },
      };
    }
  }

  next.pendingTokens[token.tokenId] = { ...token, used: true };

  if (!params.humanApproved) {
    const msg = `Human operator declined confirmation token "${token.tokenId}". Phase 1 dry-run rolled back cleanly with zero side effects.${
      params.reviewerNote ? ` Note: ${params.reviewerNote}` : ''
    }`;
    const ledgerEntry = appendLedger(next, {
      actionName: token.actionName,
      effectClassification: 'irreversible_commit',
      callerOrigin: token.callerOrigin,
      callerScope: token.callerOrigin === LOCAL_VAULT_ORIGIN ? 'local_origin' : 'cross_site_mediated',
      phase: 'ROLLED_BACK',
      status: 'rolled_back',
      reasonCode: 'HUMAN_APPROVAL_DECLINED',
      message: msg,
      payloadHash: token.payloadHash,
      idempotencyKey: token.idempotencyKey,
      tokenId: token.tokenId,
      diffs: token.preview.diffs,
      rollbackState: 'compensated',
    });
    return {
      state: next,
      response: {
        ok: false,
        phase: 'ROLLED_BACK',
        reasonCode: 'HUMAN_APPROVAL_DECLINED',
        message: msg,
        schemaValidation: emptyValidation,
        preview: token.preview,
        ledgerEntry,
      },
    };
  }

  const contract = getSiteActionContract(token.actionName)!;
  const output = applyCommittedMutation(next, contract, token.payload);
  next.committedWritesCount += 1;

  if (token.idempotencyKey) {
    next.idempotencyCache[`${contract.name}::${token.idempotencyKey}`] = {
      idempotencyKey: token.idempotencyKey,
      actionName: contract.name,
      payloadHash: token.payloadHash,
      firstSequence: next.stepCounter,
      hitCount: 1,
      output,
    };
  }

  const msg = `Phase 2 human-confirmed commit succeeded for "${contract.name}" (token ${token.tokenId}).`;
  const ledgerEntry = appendLedger(next, {
    actionName: contract.name,
    effectClassification: contract.effectClassification,
    callerOrigin: token.callerOrigin,
    callerScope: token.callerOrigin === LOCAL_VAULT_ORIGIN ? 'local_origin' : 'cross_site_mediated',
    phase: 'COMMITTED',
    status: 'allowed',
    reasonCode: 'TWO_PHASE_COMMIT_CONFIRMED',
    message: msg,
    payloadHash: token.payloadHash,
    idempotencyKey: token.idempotencyKey,
    tokenId: token.tokenId,
    diffs: token.preview.diffs,
    rollbackState: 'irreversible',
  });
  return {
    state: next,
    response: {
      ok: true,
      phase: 'COMMITTED',
      reasonCode: 'TWO_PHASE_COMMIT_CONFIRMED',
      message: msg,
      schemaValidation: emptyValidation,
      preview: token.preview,
      output,
      ledgerEntry,
    },
  };
}

export function simulateRollback(
  state: ActionVaultState,
  ledgerEntryId: string,
): { state: ActionVaultState; ok: boolean; reason: string } {
  const next = cloneState(state);
  const target = next.ledger.find((e) => e.entryId === ledgerEntryId);
  if (!target) {
    return { state: next, ok: false, reason: `Ledger entry ${ledgerEntryId} not found.` };
  }

  if (target.phase === 'PREPARED_AWAITING_HUMAN' && target.tokenId) {
    const res = commitPreparedAction(next, {
      tokenId: target.tokenId,
      humanApproved: false,
      reviewerNote: 'Aborted via dry-run rollback trigger',
    });
    return { state: res.state, ok: true, reason: 'Pending Phase 1 dry-run aborted before commit.' };
  }

  if (target.effectClassification === 'irreversible_commit' && target.phase === 'COMMITTED') {
    return {
      state: next,
      ok: false,
      reason: `Cannot roll back ${target.entryId}: ${target.actionName} is an irreversible_commit already finalized on Phase 2.`,
    };
  }

  if (target.effectClassification === 'idempotent_write' && target.phase === 'COMMITTED') {
    next.stepCounter += 1;
    appendLedger(next, {
      actionName: target.actionName,
      effectClassification: target.effectClassification,
      callerOrigin: target.callerOrigin,
      callerScope: target.callerScope,
      phase: 'ROLLED_BACK',
      status: 'rolled_back',
      reasonCode: 'COMPENSATING_ROLLBACK_APPLIED',
      message: `Compensating rollback applied for idempotent write ${target.entryId}.`,
      payloadHash: target.payloadHash,
      idempotencyKey: target.idempotencyKey,
      diffs: target.diffs.map((d) => ({ ...d, before: d.after, after: d.before })),
      rollbackState: 'compensated',
    });
    return { state: next, ok: true, reason: `Compensating rollback recorded for ${target.entryId}.` };
  }

  return { state: next, ok: false, reason: `Entry ${target.entryId} has no reversible mutation.` };
}

export function executeSiteAction(
  state: ActionVaultState,
  request: ActionExecutionRequest,
): { state: ActionVaultState; response: ActionExecutionResponse } {
  const contract = getSiteActionContract(request.actionName);
  if (contract?.effectClassification === 'irreversible_commit' && request.confirmationTokenId) {
    return commitPreparedAction(state, {
      tokenId: request.confirmationTokenId,
      humanApproved: Boolean(request.humanApproved),
      payloadOverride: isPlainObject(request.payload) ? request.payload : undefined,
    });
  }
  return prepareSiteAction(state, request);
}

export function compileActionVaultHocon(
  contracts: readonly SiteActionContract[] = SITE_ACTION_REGISTRY,
): string {
  const actionBlocks = contracts
    .map((contract) => {
      const requiredList = contract.inputSchema.required.map((r) => `"${r}"`).join(', ');
      const propNames = Object.keys(contract.inputSchema.properties)
        .map((p) => `"${p}"`)
        .join(', ');
      return `    {
      name = "${contract.name}"
      purpose = "${contract.purpose}"
      effect_classification = "${contract.effectClassification}"
      origin_scope = "${contract.originScope}"
      requires_human_confirmation = ${String(contract.requiresHumanConfirmation)}
      requires_idempotency_key = ${String(contract.requiresIdempotencyKey)}
      rollback_supported = ${String(contract.rollbackSupported)}
      target_endpoint = "${contract.targetEndpoint}"
      input_schema {
        type = "object"
        additional_properties = ${String(contract.inputSchema.additionalProperties)}
        required = [${requiredList}]
        properties = [${propNames}]
      }
    }`;
    })
    .join('\n');

  return `# ActionVault Studio — Neuro-SAN Open Agentic Web MVP Profile 0.3 Configuration
{
  "profile_version": "0.3",
  "network_name": "actionvault_site_action_network",
  "front_agent": "actionvault_action_router",

  "llm_config": {
    "model_name": "visitor-byok-router",
    "temperature": 0.0,
    "visitor_byok_supported": true
  },

  "execution_boundaries": {
    "strict_json_schema": true,
    "reject_unknown_fields": true,
    "two_phase_commit_for_irreversible": true,
    "idempotency_replay_shield": true,
    "block_unmediated_cross_site_irreversible": true
  },

  "site_actions": [
${actionBlocks}
  ],

  "tools": [
    {
      "name": "actionvault_action_router",
      "instructions": "Validate every site action against its strict JSON Schema, enforce effect_classification gates, require two-phase human confirmation tokens for irreversible_commit, and block cross-site escalation without a verified local proxy envelope.",
      "tools": ["schema_validator_tool", "two_phase_commit_gate", "idempotency_replay_shield", "cross_site_origin_guard"]
    },
    {
      "name": "schema_validator_tool",
      "class": "actionvault.guards.StrictJsonSchemaValidator",
      "instructions": "Enforce type checks, enums, numeric bounds, regex patterns, and additionalProperties=false."
    },
    {
      "name": "two_phase_commit_gate",
      "class": "actionvault.guards.TwoPhaseConfirmationGate",
      "instructions": "Emit deterministic dry-run diff previews and verify single-use payload-bound human confirmation tokens."
    },
    {
      "name": "idempotency_replay_shield",
      "class": "actionvault.guards.IdempotencyReplayShield",
      "instructions": "Return cached receipts for identical Idempotency-Key + payloadHash pairs and raise 409 conflict on payload divergence."
    },
    {
      "name": "cross_site_origin_guard",
      "class": "actionvault.guards.CrossSiteOriginBoundary",
      "instructions": "Reject cross_site_mediated callers attempting irreversible_commit without a user-confirmed local proxy envelope."
    }
  ]
}
`;
}

export function validateActionVaultHocon(
  hocon: string,
  contracts: readonly SiteActionContract[] = SITE_ACTION_REGISTRY,
): HoconValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const checkedKeys: string[] = [];

  if (!hocon.trim()) {
    return { valid: false, errors: ['HOCON document is empty'], warnings, actionCount: 0, checkedKeys };
  }

  // Balanced braces check (ignoring string literals)
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < hocon.length; i += 1) {
    const ch = hocon[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth < 0) {
        errors.push(`Unmatched closing brace at character index ${i}`);
        break;
      }
    }
  }
  if (inString) {
    errors.push('Unterminated string literal in HOCON document');
  }
  if (depth !== 0) {
    errors.push(`Unbalanced braces in HOCON document (remaining depth ${depth})`);
  }

  const requiredDirectives = [
    'profile_version',
    'llm_config',
    'execution_boundaries',
    'site_actions',
    'tools',
    'two_phase_commit_for_irreversible',
    'block_unmediated_cross_site_irreversible',
  ];

  for (const directive of requiredDirectives) {
    checkedKeys.push(directive);
    if (!hocon.includes(directive)) {
      errors.push(`Missing required HOCON directive "${directive}"`);
    }
  }

  let matchedActions = 0;
  for (const contract of contracts) {
    checkedKeys.push(`action:${contract.name}`);
    if (!hocon.includes(`"${contract.name}"`)) {
      errors.push(`Registered site action "${contract.name}" missing from HOCON site_actions block`);
    } else {
      matchedActions += 1;
    }
    if (!hocon.includes(`"${contract.effectClassification}"`)) {
      warnings.push(`Effect classification "${contract.effectClassification}" not found for ${contract.name}`);
    }
  }

  if (/bearer\s+[a-z0-9_-]{16,}/i.test(hocon)) {
    errors.push('Detected inline credential token inside HOCON configuration');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    actionCount: matchedActions,
    checkedKeys,
  };
}
