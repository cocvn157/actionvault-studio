import { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  Code2,
  FileCheck2,
  History,
  KeyRound,
  Lock,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  TerminalSquare,
  XCircle,
} from 'lucide-react';
import {
  type ActionExecutionResponse,
  type ActionScenario,
  type ActionVaultState,
  type EffectClassification,
  type OriginScope,
  type SiteActionContract,
  ENTERPRISE_SCENARIOS,
  LOCAL_VAULT_ORIGIN,
  SITE_ACTION_REGISTRY,
  compileActionVaultHocon,
  createInitialVaultState,
  createLocalProxyEnvelope,
  executeSiteAction,
  getSiteActionContract,
  simulateRollback,
  validateActionVaultHocon,
  validateAgainstSchema,
} from '@shared/actionVault';

type InspectorTab = 'matrix' | 'ledger' | 'hocon' | 'world';

function effectLabel(effect: EffectClassification): string {
  if (effect === 'read_only') return 'read_only';
  if (effect === 'idempotent_write') return 'idempotent_write';
  return 'irreversible_commit';
}

function effectBadgeClass(effect: EffectClassification): string {
  if (effect === 'read_only') return 'av-badge is-read';
  if (effect === 'idempotent_write') return 'av-badge is-idempotent';
  return 'av-badge is-irreversible';
}

function statusStripClass(response: ActionExecutionResponse | null): string {
  if (!response) return 'av-status-strip';
  if (response.phase === 'PREPARED_AWAITING_HUMAN') return 'av-status-strip is-pending';
  if (response.phase === 'REPLAY_CACHE_HIT') return 'av-status-strip is-replay';
  if (response.ok) return 'av-status-strip is-ok';
  return 'av-status-strip is-err';
}

export default function App() {
  const [vaultState, setVaultState] = useState<ActionVaultState>(() => createInitialVaultState());
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(ENTERPRISE_SCENARIOS[0].id);
  const [selectedActionName, setSelectedActionName] = useState<string>(ENTERPRISE_SCENARIOS[0].actionName);
  const [callerOrigin, setCallerOrigin] = useState<string>(ENTERPRISE_SCENARIOS[0].callerOrigin);
  const [callerScope, setCallerScope] = useState<OriginScope>(ENTERPRISE_SCENARIOS[0].callerScope);
  const [attachProxyEnvelope, setAttachProxyEnvelope] = useState<boolean>(
    ENTERPRISE_SCENARIOS[0].hasConfirmedLocalProxyEnvelope,
  );
  const [idempotencyKey, setIdempotencyKey] = useState<string>(ENTERPRISE_SCENARIOS[0].idempotencyKey ?? '');
  const [payloadText, setPayloadText] = useState<string>(() =>
    JSON.stringify(ENTERPRISE_SCENARIOS[0].payload, null, 2),
  );
  const [lastResponse, setLastResponse] = useState<ActionExecutionResponse | null>(null);
  const [activeTab, setActiveTab] = useState<InspectorTab>('matrix');
  const [confirmationModalOpen, setConfirmationModalOpen] = useState<boolean>(false);
  const [hoconDraft, setHoconDraft] = useState<string>(() => compileActionVaultHocon());

  const activeContract: SiteActionContract = useMemo(() => {
    return getSiteActionContract(selectedActionName) ?? SITE_ACTION_REGISTRY[0];
  }, [selectedActionName]);

  const parsedPayload = useMemo<{ ok: true; data: unknown } | { ok: false; error: string }>(() => {
    try {
      return { ok: true, data: JSON.parse(payloadText) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON syntax' };
    }
  }, [payloadText]);

  const liveSchemaCheck = useMemo(() => {
    if (!parsedPayload.ok) {
      return {
        valid: false,
        errors: [{ path: '$', code: 'INVALID_ROOT' as const, message: `JSON parse error: ${parsedPayload.error}` }],
        checkedFields: [],
      };
    }
    return validateAgainstSchema(parsedPayload.data, activeContract.inputSchema);
  }, [parsedPayload, activeContract]);

  const hoconValidation = useMemo(() => validateActionVaultHocon(hoconDraft), [hoconDraft]);

  const pendingTokensList = useMemo(
    () => Object.values(vaultState.pendingTokens).filter((token) => !token.used),
    [vaultState.pendingTokens],
  );

  const activePendingToken = useMemo(() => {
    if (lastResponse?.confirmationToken && !vaultState.pendingTokens[lastResponse.confirmationToken.tokenId]?.used) {
      return vaultState.pendingTokens[lastResponse.confirmationToken.tokenId];
    }
    return pendingTokensList[0] ?? null;
  }, [lastResponse, pendingTokensList, vaultState.pendingTokens]);

  function loadScenario(scenario: ActionScenario) {
    setSelectedScenarioId(scenario.id);
    setSelectedActionName(scenario.actionName);
    setCallerOrigin(scenario.callerOrigin);
    setCallerScope(scenario.callerScope);
    setAttachProxyEnvelope(scenario.hasConfirmedLocalProxyEnvelope);
    setIdempotencyKey(scenario.idempotencyKey ?? '');
    setPayloadText(JSON.stringify(scenario.payload, null, 2));
    setLastResponse(null);
    setConfirmationModalOpen(false);
  }

  function selectContract(contract: SiteActionContract) {
    setSelectedScenarioId('custom');
    setSelectedActionName(contract.name);
    const matching = ENTERPRISE_SCENARIOS.find((s) => s.actionName === contract.name);
    if (matching) {
      setCallerOrigin(matching.callerOrigin);
      setCallerScope(matching.callerScope);
      setAttachProxyEnvelope(matching.hasConfirmedLocalProxyEnvelope);
      setIdempotencyKey(matching.idempotencyKey ?? '');
      setPayloadText(JSON.stringify(matching.payload, null, 2));
    } else if (contract.name === 'authorize_wire_disbursement') {
      setCallerOrigin(LOCAL_VAULT_ORIGIN);
      setCallerScope('local_origin');
      setAttachProxyEnvelope(false);
      setIdempotencyKey('idem-wire-ben-1042-01');
      setPayloadText(
        JSON.stringify(
          {
            beneficiaryId: 'BEN-1042',
            amountUsd: 2450,
            currency: 'USD',
            settlementRail: 'FEDWIRE',
          },
          null,
          2,
        ),
      );
    }
    setLastResponse(null);
  }

  function applyMutationPreset(kind: 'valid' | 'unknown_field' | 'bounds' | 'tamper_amount') {
    const baseScenario =
      ENTERPRISE_SCENARIOS.find((s) => s.actionName === activeContract.name) ?? ENTERPRISE_SCENARIOS[0];
    const basePayload =
      activeContract.name === 'authorize_wire_disbursement'
        ? {
            beneficiaryId: 'BEN-1042',
            amountUsd: 2450,
            currency: 'USD',
            settlementRail: 'FEDWIRE',
          }
        : { ...baseScenario.payload };

    if (kind === 'valid') {
      setPayloadText(JSON.stringify(basePayload, null, 2));
      return;
    }
    if (kind === 'unknown_field') {
      setPayloadText(
        JSON.stringify(
          {
            ...basePayload,
            bypassApprovalFlag: true,
          },
          null,
          2,
        ),
      );
      return;
    }
    if (kind === 'bounds') {
      if ('maxFareDeltaUsd' in basePayload) {
        setPayloadText(JSON.stringify({ ...basePayload, maxFareDeltaUsd: 9800 }, null, 2));
      } else if ('amountUsd' in basePayload) {
        setPayloadText(JSON.stringify({ ...basePayload, amountUsd: 950000 }, null, 2));
      } else if ('maxResults' in basePayload) {
        setPayloadText(JSON.stringify({ ...basePayload, maxResults: 250 }, null, 2));
      }
      return;
    }
    if (kind === 'tamper_amount') {
      if ('amountUsd' in basePayload) {
        setPayloadText(JSON.stringify({ ...basePayload, amountUsd: Number(basePayload.amountUsd) + 750 }, null, 2));
      } else if ('maxFareDeltaUsd' in basePayload) {
        setPayloadText(
          JSON.stringify({ ...basePayload, maxFareDeltaUsd: Number(basePayload.maxFareDeltaUsd) + 120 }, null, 2),
        );
      }
    }
  }

  function runAction(overridePayload?: unknown) {
    const payloadToRun = overridePayload !== undefined ? overridePayload : parsedPayload.ok ? parsedPayload.data : null;
    const proxyEnvelope =
      attachProxyEnvelope && callerScope === 'cross_site_mediated'
        ? createLocalProxyEnvelope({
            actionName: activeContract.name,
            callerOrigin,
            userActor: 'operator@actionvault.local',
            confirmedByUser: true,
            step: vaultState.stepCounter + 1,
          })
        : undefined;

    const result = executeSiteAction(vaultState, {
      actionName: activeContract.name,
      callerOrigin,
      callerScope,
      payload: payloadToRun,
      idempotencyKey: idempotencyKey || undefined,
      proxyEnvelope,
    });
    setVaultState(result.state);
    setLastResponse(result.response);
    if (result.response.phase === 'PREPARED_AWAITING_HUMAN') {
      setConfirmationModalOpen(true);
    }
  }

  function handlePhase2Decision(humanApproved: boolean) {
    if (!activePendingToken) return;
    const result = executeSiteAction(vaultState, {
      actionName: activePendingToken.actionName,
      callerOrigin: activePendingToken.callerOrigin,
      callerScope: activePendingToken.callerOrigin === LOCAL_VAULT_ORIGIN ? 'local_origin' : 'cross_site_mediated',
      payload: activePendingToken.payload,
      confirmationTokenId: activePendingToken.tokenId,
      humanApproved,
    });
    setVaultState(result.state);
    setLastResponse(result.response);
    setConfirmationModalOpen(false);
  }

  function handleRollbackEntry(entryId: string) {
    const res = simulateRollback(vaultState, entryId);
    setVaultState(res.state);
  }

  function resetVault() {
    setVaultState(createInitialVaultState());
    setLastResponse(null);
    setConfirmationModalOpen(false);
  }

  return (
    <div className="av-shell">
      <header className="av-topbar">
        <div className="av-brand">
          <div className="av-brand-mark" aria-hidden="true">
            <ShieldCheck size={16} strokeWidth={1.75} />
          </div>
          <span className="av-brand-title">ActionVault Studio</span>
          <span className="av-brand-meta">Open Agentic Web MVP Profile 0.3 / Section 1.2</span>
        </div>
        <div className="av-topbar-actions">
          <button
            type="button"
            className="av-btn av-btn-sm"
            onClick={() => setActiveTab('hocon')}
          >
            <Code2 size={16} strokeWidth={1.5} />
            Inspect HOCON
          </button>
          <button type="button" className="av-btn av-btn-sm" onClick={resetVault}>
            <RotateCcw size={16} strokeWidth={1.5} />
            Reset vault
          </button>
        </div>
      </header>

      <div className="av-workspace">
        <aside className="av-sidebar" aria-label="Scenarios and site action registry">
          <div>
            <h2 className="av-section-head">Enterprise scenarios</h2>
            <div className="av-nav-list">
              {ENTERPRISE_SCENARIOS.map((scenario) => {
                const isActive = selectedScenarioId === scenario.id;
                const contract = getSiteActionContract(scenario.actionName)!;
                return (
                  <button
                    key={scenario.id}
                    type="button"
                    className={`av-scenario-btn ${isActive ? 'is-active' : ''}`}
                    onClick={() => loadScenario(scenario)}
                  >
                    <div className="av-scenario-row">
                      <span className="av-code-tag">{scenario.code}</span>
                      <span className={effectBadgeClass(contract.effectClassification)}>
                        {effectLabel(contract.effectClassification)}
                      </span>
                    </div>
                    <span className="av-scenario-title">{scenario.title}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <h2 className="av-section-head">Registered site actions</h2>
            <div className="av-nav-list">
              {SITE_ACTION_REGISTRY.map((contract) => {
                const isActive = activeContract.name === contract.name;
                return (
                  <button
                    key={contract.name}
                    type="button"
                    className={`av-contract-item ${isActive ? 'is-active' : ''}`}
                    onClick={() => selectContract(contract)}
                  >
                    <span className="av-contract-name">{contract.name}</span>
                    <div className="av-scenario-row">
                      <span className={effectBadgeClass(contract.effectClassification)}>
                        {effectLabel(contract.effectClassification)}
                      </span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {contract.originScope}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        <main className="av-main">
          <section className="av-stats-grid" aria-label="Execution boundary telemetry">
            <div className="av-stat-card">
              <span className="av-stat-label">Committed writes</span>
              <span className="av-stat-value">{vaultState.committedWritesCount}</span>
              <span className="av-stat-meta">Phase 2 &amp; idempotent posts</span>
            </div>
            <div className="av-stat-card">
              <span className="av-stat-label">Blocked escalations</span>
              <span className="av-stat-value">{vaultState.blockedCount}</span>
              <span className="av-stat-meta">Schema, origin &amp; conflict guards</span>
            </div>
            <div className="av-stat-card">
              <span className="av-stat-label">Replay cache hits</span>
              <span className="av-stat-value">{vaultState.replayHitsCount}</span>
              <span className="av-stat-meta">Deduplicated idempotent retries</span>
            </div>
            <div className="av-stat-card">
              <span className="av-stat-label">Pending tokens</span>
              <span className="av-stat-value">{pendingTokensList.length}</span>
              <span className="av-stat-meta">Awaiting human confirmation</span>
            </div>
          </section>

          <section className="av-workbench-grid">
            {/* Left Column: Invocation Workbench & JSON Schema Inspector */}
            <div className="av-card">
              <div className="av-card-header">
                <div>
                  <h1 className="av-card-title mono">{activeContract.name}</h1>
                  <p className="av-card-subtitle">{activeContract.purpose}</p>
                </div>
                <span className={effectBadgeClass(activeContract.effectClassification)}>
                  <span className="av-dot" />
                  {effectLabel(activeContract.effectClassification)}
                </span>
              </div>

              <div className="av-form-grid">
                <div className="av-field">
                  <label className="av-label" htmlFor="caller-origin-input">
                    Caller origin
                    <span className="mono">{callerScope}</span>
                  </label>
                  <input
                    id="caller-origin-input"
                    className="av-input mono"
                    value={callerOrigin}
                    onChange={(e) => setCallerOrigin(e.target.value)}
                  />
                </div>

                <div className="av-field">
                  <label className="av-label" htmlFor="origin-scope-select">
                    Invocation scope
                  </label>
                  <select
                    id="origin-scope-select"
                    className="av-select mono"
                    value={callerScope}
                    onChange={(e) => {
                      const nextScope = e.target.value as OriginScope;
                      setCallerScope(nextScope);
                      if (nextScope === 'local_origin') {
                        setCallerOrigin(LOCAL_VAULT_ORIGIN);
                      } else if (callerOrigin === LOCAL_VAULT_ORIGIN) {
                        setCallerOrigin('https://promo-widget.external-partner.example');
                      }
                    }}
                  >
                    <option value="local_origin">local_origin</option>
                    <option value="cross_site_mediated">cross_site_mediated</option>
                  </select>
                </div>

                <div className="av-field">
                  <label className="av-label" htmlFor="idem-key-input">
                    Idempotency-Key
                    <span className="mono">
                      {activeContract.requiresIdempotencyKey ? 'required' : 'optional'}
                    </span>
                  </label>
                  <input
                    id="idem-key-input"
                    className="av-input mono"
                    value={idempotencyKey}
                    placeholder="idem-key-001"
                    onChange={(e) => setIdempotencyKey(e.target.value)}
                  />
                </div>

                <div className="av-field">
                  <span className="av-label">Contract endpoint</span>
                  <div className="av-input mono" style={{ backgroundColor: 'var(--bg-raised)' }}>
                    {activeContract.targetEndpoint}
                  </div>
                </div>

                {callerScope === 'cross_site_mediated' && (
                  <div className="av-field av-field-full">
                    <div className="av-toggle-row">
                      <div className="av-toggle-copy">
                        <span className="av-toggle-title">User-confirmed local proxy envelope</span>
                        <span className="av-toggle-desc">
                          Required before cross-site origins can mediate an irreversible action
                        </span>
                      </div>
                      <button
                        type="button"
                        className={`av-btn av-btn-sm ${attachProxyEnvelope ? 'av-btn-primary' : ''}`}
                        onClick={() => setAttachProxyEnvelope((v) => !v)}
                      >
                        <KeyRound size={16} strokeWidth={1.5} />
                        {attachProxyEnvelope ? 'Envelope attached' : 'Attach proxy envelope'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="av-field av-field-full">
                  <div className="av-label" style={{ flexWrap: 'wrap' }}>
                    <label htmlFor="payload-json-editor">Action payload JSON</label>
                    <span className="mono" style={{ color: 'var(--text-muted)' }}>
                      additionalProperties = false
                    </span>
                  </div>
                  <div className="av-btn-row">
                    <button
                      type="button"
                      className="av-btn av-btn-sm"
                      onClick={() => applyMutationPreset('valid')}
                    >
                      Reset valid
                    </button>
                    <button
                      type="button"
                      className="av-btn av-btn-sm"
                      onClick={() => applyMutationPreset('unknown_field')}
                    >
                      Inject unknown field
                    </button>
                    <button
                      type="button"
                      className="av-btn av-btn-sm"
                      onClick={() => applyMutationPreset('bounds')}
                    >
                      Out-of-bounds
                    </button>
                    {activeContract.requiresIdempotencyKey && (
                      <button
                        type="button"
                        className="av-btn av-btn-sm"
                        onClick={() => applyMutationPreset('tamper_amount')}
                      >
                        Tamper amount
                      </button>
                    )}
                  </div>
                  <textarea
                    id="payload-json-editor"
                    className="av-textarea"
                    value={payloadText}
                    onChange={(e) => setPayloadText(e.target.value)}
                    spellCheck={false}
                  />
                </div>
              </div>

              <div className="av-btn-row">
                <button type="button" className="av-btn av-btn-primary" onClick={() => runAction()}>
                  <Play size={16} strokeWidth={1.5} />
                  {activeContract.effectClassification === 'irreversible_commit'
                    ? 'Phase 1: Prepare dry-run'
                    : 'Validate & execute action'}
                </button>
                {activeContract.effectClassification === 'idempotent_write' && (
                  <button type="button" className="av-btn" onClick={() => runAction()}>
                    <ArrowRightLeft size={16} strokeWidth={1.5} />
                    Replay duplicate key
                  </button>
                )}
              </div>

              <div>
                <div className="av-label" style={{ marginBottom: 8 }}>
                  <span>Live JSON-Schema validator</span>
                  <span
                    className="mono"
                    style={{
                      color: liveSchemaCheck.valid ? 'var(--status-ok)' : 'var(--status-err)',
                    }}
                  >
                    {liveSchemaCheck.valid
                      ? `VALID (${liveSchemaCheck.checkedFields.length} fields verified)`
                      : `${liveSchemaCheck.errors.length} SCHEMA ERROR(S)`}
                  </span>
                </div>
                <div className="av-table-wrap">
                  <table className="av-table">
                    <thead>
                      <tr>
                        <th>Property</th>
                        <th>Constraint</th>
                        <th>Required</th>
                        <th>Live status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(activeContract.inputSchema.properties).map(([key, prop]) => {
                        const fieldError = liveSchemaCheck.errors.find(
                          (e) => e.path === key || e.path.startsWith(`${key}.`),
                        );
                        const isReq = activeContract.inputSchema.required.includes(key);
                        const constraintSummary = [
                          prop.type,
                          prop.enum ? `enum(${prop.enum.join('|')})` : null,
                          prop.minimum !== undefined || prop.maximum !== undefined
                            ? `[${prop.minimum ?? '-inf'}..${prop.maximum ?? '+inf'}]`
                            : null,
                          prop.pattern ? `/${prop.pattern}/` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ');

                        return (
                          <tr key={key}>
                            <td className="mono">{key}</td>
                            <td className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                              {constraintSummary}
                            </td>
                            <td className="mono">{isReq ? 'yes' : 'no'}</td>
                            <td>
                              {fieldError ? (
                                <span style={{ color: 'var(--status-err)', fontSize: 12 }}>
                                  {fieldError.code}: {fieldError.message}
                                </span>
                              ) : (
                                <span style={{ color: 'var(--status-ok)', fontSize: 12 }}>Pass</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {liveSchemaCheck.errors
                        .filter((e) => e.code === 'UNKNOWN_FIELD' || e.code === 'INVALID_ROOT')
                        .map((err) => (
                          <tr key={`${err.path}-${err.code}`}>
                            <td className="mono" style={{ color: 'var(--status-err)' }}>
                              {err.path}
                            </td>
                            <td className="mono" style={{ fontSize: 12 }}>
                              additionalProperties=false
                            </td>
                            <td className="mono">disallowed</td>
                            <td style={{ color: 'var(--status-err)', fontSize: 12 }}>
                              {err.code}: {err.message}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Right Column: Two-Phase Commit Gate, Dry-Run Preview & Output */}
            <div className="av-card">
              <div className="av-card-header">
                <div>
                  <h2 className="av-card-title">Two-phase execution &amp; confirmation gate</h2>
                  <p className="av-card-subtitle">
                    Deterministic dry-run preview, token verification, and rollback guard
                  </p>
                </div>
                <span className="av-badge">
                  <Lock size={14} strokeWidth={1.5} />
                  Step {vaultState.stepCounter}
                </span>
              </div>

              <div className={statusStripClass(lastResponse)}>
                <div className="av-status-head">
                  <span className="av-status-phase">
                    {lastResponse ? lastResponse.phase : 'IDLE / READY'}
                  </span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    {lastResponse ? lastResponse.reasonCode : 'AWAITING_INVOCATION'}
                  </span>
                </div>
                <p className="av-status-msg">
                  {lastResponse
                    ? lastResponse.message
                    : 'Select an enterprise scenario or execute the active site action to inspect boundary decisions.'}
                </p>
              </div>

              {activePendingToken ? (
                <div
                  style={{
                    border: '1px solid var(--accent-amber-border)',
                    backgroundColor: 'var(--accent-amber-soft)',
                    borderRadius: 10,
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                  }}
                >
                  <div className="av-card-header">
                    <div>
                      <div className="mono" style={{ fontSize: 12, fontWeight: 500, color: 'var(--accent-amber)' }}>
                        Human confirmation required · {activePendingToken.tokenId}
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--text-primary)', marginTop: 2 }}>
                        {activePendingToken.preview.estimatedImpact}
                      </div>
                    </div>
                  </div>

                  <div className="av-table-wrap" style={{ backgroundColor: 'var(--bg-card)' }}>
                    <table className="av-table">
                      <thead>
                        <tr>
                          <th>Resource</th>
                          <th>Field</th>
                          <th>Before</th>
                          <th>After</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activePendingToken.preview.diffs.map((diff) => (
                          <tr key={`${diff.resource}-${diff.field}`}>
                            <td className="mono">{diff.resource}</td>
                            <td className="mono">{diff.field}</td>
                            <td className="mono" style={{ color: 'var(--text-muted)' }}>
                              {diff.before}
                            </td>
                            <td className="mono" style={{ color: 'var(--accent-amber)', fontWeight: 500 }}>
                              {diff.after}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="av-btn-row">
                    <button
                      type="button"
                      className="av-btn av-btn-amber"
                      onClick={() => handlePhase2Decision(true)}
                    >
                      <CheckCircle2 size={16} strokeWidth={1.5} />
                      Confirm &amp; commit Phase 2
                    </button>
                    <button
                      type="button"
                      className="av-btn"
                      onClick={() => handlePhase2Decision(false)}
                    >
                      <XCircle size={16} strokeWidth={1.5} />
                      Decline &amp; roll back
                    </button>
                    <button
                      type="button"
                      className="av-btn"
                      onClick={() => setConfirmationModalOpen(true)}
                    >
                      Open modal preview
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    border: '1px dashed var(--border-strong)',
                    borderRadius: 10,
                    padding: 14,
                    color: 'var(--text-secondary)',
                    fontSize: 13,
                  }}
                >
                  No pending irreversible confirmation tokens. Run <strong>AV-01 Flight Rebooking Commit Gate</strong>{' '}
                  to enter Phase 1 dry-run preview and mint a single-use human confirmation token.
                </div>
              )}

              {lastResponse?.output && (
                <div>
                  <div className="av-label" style={{ marginBottom: 6 }}>
                    <span>Action output receipt</span>
                    <span className="mono">{lastResponse.ledgerEntry.payloadHash}</span>
                  </div>
                  <pre className="av-code-block">{JSON.stringify(lastResponse.output, null, 2)}</pre>
                </div>
              )}

              <div>
                <div className="av-label" style={{ marginBottom: 6 }}>
                  <span>Protocol boundary summary</span>
                  <span className="mono">{activeContract.originScope}</span>
                </div>
                <div
                  style={{
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 8,
                    padding: '6px 12px',
                  }}
                >
                  <div className="av-kv-row">
                    <span style={{ color: 'var(--text-secondary)' }}>Strict JSON-Schema guard</span>
                    <span className="mono">additionalProperties = false</span>
                  </div>
                  <div className="av-kv-row">
                    <span style={{ color: 'var(--text-secondary)' }}>Human confirmation gate</span>
                    <span className="mono">{activeContract.requiresHumanConfirmation ? 'enforced (2PC)' : 'not required'}</span>
                  </div>
                  <div className="av-kv-row">
                    <span style={{ color: 'var(--text-secondary)' }}>Idempotency replay shield</span>
                    <span className="mono">{activeContract.requiresIdempotencyKey ? 'enforced (409 conflict)' : 'disabled'}</span>
                  </div>
                  <div className="av-kv-row">
                    <span style={{ color: 'var(--text-secondary)' }}>Post-commit rollback</span>
                    <span className="mono">
                      {activeContract.rollbackSupported ? 'compensating rollback' : 'non-reversible after Phase 2'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Bottom Tabbed Workbench: Effect Matrix / Audit Ledger / HOCON / World State */}
          <section className="av-card">
            <div className="av-tabs-bar" role="tablist" aria-label="Workbench inspector views">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'matrix'}
                className={`av-tab-btn ${activeTab === 'matrix' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('matrix')}
              >
                <ShieldAlert size={16} strokeWidth={1.5} />
                Effect classification matrix
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'ledger'}
                className={`av-tab-btn ${activeTab === 'ledger' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('ledger')}
              >
                <History size={16} strokeWidth={1.5} />
                Audit ledger ({vaultState.ledger.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'hocon'}
                className={`av-tab-btn ${activeTab === 'hocon' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('hocon')}
              >
                <TerminalSquare size={16} strokeWidth={1.5} />
                Neuro-SAN HOCON compiler
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'world'}
                className={`av-tab-btn ${activeTab === 'world' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('world')}
              >
                <FileCheck2 size={16} strokeWidth={1.5} />
                Committed world state
              </button>
            </div>

            {activeTab === 'matrix' && (
              <div className="av-table-wrap">
                <table className="av-table">
                  <thead>
                    <tr>
                      <th>Site action</th>
                      <th>Effect classification</th>
                      <th>Origin scope</th>
                      <th>Human 2PC gate</th>
                      <th>Idempotency shield</th>
                      <th>Cross-site escalation rule</th>
                    </tr>
                  </thead>
                  <tbody>
                    {SITE_ACTION_REGISTRY.map((contract) => (
                      <tr key={contract.name}>
                        <td className="mono">{contract.name}</td>
                        <td>
                          <span className={effectBadgeClass(contract.effectClassification)}>
                            {effectLabel(contract.effectClassification)}
                          </span>
                        </td>
                        <td className="mono">{contract.originScope}</td>
                        <td className="mono">{contract.requiresHumanConfirmation ? 'required' : 'none'}</td>
                        <td className="mono">{contract.requiresIdempotencyKey ? 'required' : 'none'}</td>
                        <td style={{ color: 'var(--text-secondary)' }}>
                          {contract.effectClassification === 'irreversible_commit'
                            ? 'Blocked cross-site unless user-confirmed local proxy envelope attached'
                            : contract.effectClassification === 'idempotent_write'
                            ? 'Allowed mediated; duplicate key returns cached receipt; divergence raises 409'
                            : 'Allowed mediated; zero state mutation'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeTab === 'ledger' && (
              <div className="av-table-wrap">
                <table className="av-table">
                  <thead>
                    <tr>
                      <th>Seq</th>
                      <th>Action</th>
                      <th>Origin</th>
                      <th>Phase</th>
                      <th>Reason code</th>
                      <th>Rollback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vaultState.ledger.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ color: 'var(--text-muted)' }}>
                          No audit entries yet. Execute any scenario above to populate the deterministic ledger.
                        </td>
                      </tr>
                    ) : (
                      vaultState.ledger.map((entry) => (
                        <tr key={entry.entryId}>
                          <td className="mono">{entry.entryId}</td>
                          <td className="mono">{entry.actionName}</td>
                          <td className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                            {entry.callerOrigin}
                          </td>
                          <td className="mono">{entry.phase}</td>
                          <td className="mono" style={{ fontSize: 12 }}>
                            {entry.reasonCode}
                          </td>
                          <td>
                            {entry.rollbackState === 'available' ? (
                              <button
                                type="button"
                                className="av-btn av-btn-sm"
                                onClick={() => handleRollbackEntry(entry.entryId)}
                              >
                                Roll back
                              </button>
                            ) : (
                              <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                {entry.rollbackState}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {activeTab === 'hocon' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="av-card-header">
                  <div className="av-btn-row">
                    <button
                      type="button"
                      className="av-btn av-btn-sm"
                      onClick={() => setHoconDraft(compileActionVaultHocon())}
                    >
                      Recompile from registry
                    </button>
                  </div>
                  <span
                    className="mono"
                    style={{
                      fontSize: 12,
                      color: hoconValidation.valid ? 'var(--status-ok)' : 'var(--status-err)',
                    }}
                  >
                    {hoconValidation.valid
                      ? `HOCON VALID (${hoconValidation.actionCount} actions compiled)`
                      : `INVALID: ${hoconValidation.errors[0]}`}
                  </span>
                </div>
                <textarea
                  aria-label="Neuro-SAN HOCON editor"
                  className="av-textarea"
                  style={{ minHeight: 260 }}
                  value={hoconDraft}
                  onChange={(e) => setHoconDraft(e.target.value)}
                  spellCheck={false}
                />
              </div>
            )}

            {activeTab === 'world' && (
              <div className="av-form-grid">
                <div>
                  <div className="av-label" style={{ marginBottom: 6 }}>
                    Flights ledger (PNR)
                  </div>
                  <pre className="av-code-block">{JSON.stringify(vaultState.worldState.flights, null, 2)}</pre>
                </div>
                <div>
                  <div className="av-label" style={{ marginBottom: 6 }}>
                    Invoices ledger
                  </div>
                  <pre className="av-code-block">{JSON.stringify(vaultState.worldState.invoices, null, 2)}</pre>
                </div>
              </div>
            )}
          </section>
        </main>
      </div>

      {confirmationModalOpen && activePendingToken && (
        <div className="av-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="av-modal-title">
          <div className="av-modal">
            <div className="av-card-header">
              <div>
                <h2 id="av-modal-title" className="av-card-title">
                  Confirm irreversible site action
                </h2>
                <p className="av-card-subtitle">
                  Review the Phase 1 dry-run state diff before releasing single-use token{' '}
                  <span className="mono">{activePendingToken.tokenId}</span>
                </p>
              </div>
              <span className="av-badge is-irreversible">irreversible_commit</span>
            </div>

            <div className="av-status-strip is-pending">
              <div className="av-status-head">
                <span className="av-status-phase">{activePendingToken.actionName}</span>
                <span className="mono" style={{ fontSize: 11 }}>
                  digest {activePendingToken.payloadHash}
                </span>
              </div>
              <p className="av-status-msg">{activePendingToken.preview.estimatedImpact}</p>
            </div>

            <div className="av-table-wrap">
              <table className="av-table">
                <thead>
                  <tr>
                    <th>Resource</th>
                    <th>Field</th>
                    <th>Current</th>
                    <th>Proposed</th>
                  </tr>
                </thead>
                <tbody>
                  {activePendingToken.preview.diffs.map((diff) => (
                    <tr key={`modal-${diff.resource}-${diff.field}`}>
                      <td className="mono">{diff.resource}</td>
                      <td className="mono">{diff.field}</td>
                      <td className="mono">{diff.before}</td>
                      <td className="mono" style={{ color: 'var(--accent-amber)', fontWeight: 500 }}>
                        {diff.after}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="av-btn-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="av-btn" onClick={() => setConfirmationModalOpen(false)}>
                Keep pending
              </button>
              <button type="button" className="av-btn" onClick={() => handlePhase2Decision(false)}>
                Decline &amp; roll back
              </button>
              <button
                type="button"
                className="av-btn av-btn-amber"
                onClick={() => handlePhase2Decision(true)}
              >
                Approve &amp; commit Phase 2
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
