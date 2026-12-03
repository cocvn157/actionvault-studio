# ActionVault Studio — Cognizant Open Agentic Web Hackathon Submission

## Project Summary

**ActionVault Studio** is an interactive Site Actions contract registry, JSON-Schema validator, and two-phase execution boundary workbench built for **Open Agentic Web MVP Profile 0.3 (Section 1.2 — Site Actions & Cross-Site Execution Boundaries)**.

- **Repository:** https://github.com/cocvn157/actionvault-studio
- **Live Demo:** https://cocvn157.github.io/actionvault-studio/
- **Agent Manifest:** https://cocvn157.github.io/actionvault-studio/agent-manifest.json
- **Demo Video (MP4):** https://cdn.jsdelivr.net/gh/cocvn157/actionvault-studio@media/actionvault-demo.mp4

## Problem Addressed

As web sites expose structured actions to autonomous agents across origins, unconstrained tool invocation creates three production failure modes:
1. **Unchecked Schema Drift & Field Injection:** Agents passing unvalidated types, out-of-bounds amounts, or unknown control properties.
2. **Irreversible Side Effects & Duplicate Retries:** Retrying non-idempotent mutations or committing irreversible financial/booking actions without deterministic dry-run review.
3. **Cross-Origin Action Escalation:** Third-party origins attempting to invoke high-impact local-origin actions without explicit user mediation.

## How ActionVault Studio Solves It

- **Typed Site-Action Registry & Strict Validator (`shared/actionVault.ts`):** Every action defines `effectClassification` (`read_only`, `idempotent_write`, `irreversible_commit`), `originScope` (`local_origin`, `cross_site_mediated`), and a strict JSON Schema (`additionalProperties: false`) checked before any execution step.
- **Two-Phase Commit Confirmation Gate:** `irreversible_commit` actions first generate a deterministic dry-run diff preview (`before` vs `after`) and mint a single-use, payload-digest-bound `ConfirmationToken` (`cnf-*`) that must be explicitly approved in Phase 2 or rolled back cleanly.
- **Idempotency Replay Shield:** `idempotent_write` invocations cache canonical results keyed by `(actionName, Idempotency-Key)`, serving deduplicated cache hits on retry and blocking tampered payload reuse with `IDEMPOTENCY_CONFLICT`.
- **Cross-Site Origin Escalation Blocker:** Unmediated `cross_site_mediated` callers are blocked from triggering `irreversible_commit` actions (`CROSS_SITE_ESCALATION_BLOCKED`) unless backed by a verified, user-confirmed `LocalProxyEnvelope`.
- **Neuro-SAN HOCON & Conformance Artifacts:** Ships `public/agent-manifest.json`, `public/actionvault.network.json`, and an interactive HOCON compiler and structural validator.

## Verification Highlights

- **61 Vitest unit & conformance tests** covering schema validation, boundary invariants, two-phase confirmation tokens, TOCTOU tampering, idempotency replay/conflict handling, cross-site escalation blocking, rollback semantics, HOCON compilation/validation, and manifest conformance.
- **Zero-error TypeScript & Vite production build** (`tsc --noEmit && vite build`) with bundled `IBM Plex Sans` and `IBM Plex Mono` fonts.
- **Headless Chromium verification** confirming `0` console errors, `0` page errors, and `0` horizontal overflow at `1280x720` desktop and `390x844` mobile viewports.
