# ActionVault Studio

**ActionVault Studio** (`actionvault-studio`) is an Open Agentic Web **MVP Profile 0.3 Section 1.2** Site Actions registry, strict JSON-Schema validator, two-phase commit human confirmation workbench, idempotency replay shield, and cross-site effect boundary enforcer.

- **Live Workbench (GitHub Pages):** https://cocvn157.github.io/actionvault-studio/
- **Agent Manifest (`agent-manifest.json`):** https://cocvn157.github.io/actionvault-studio/agent-manifest.json
- **Network Profile (`actionvault.network.json`):** https://cocvn157.github.io/actionvault-studio/actionvault.network.json
- **Demo Video (`1280x720` MP4):** https://cdn.jsdelivr.net/gh/cocvn157/actionvault-studio@media/actionvault-demo.mp4

## Architecture & MVP Profile 0.3 Section 1.2 Conformance

ActionVault Studio implements deterministic runtime boundaries for browser-hosted and cross-site agentic site actions:

1. **Typed Site-Action Registry (`shared/actionVault.ts`)**
   - Every registered action declares `name`, `purpose`, strict `inputSchema` (`additionalProperties: false`), `effectClassification` (`'read_only' | 'idempotent_write' | 'irreversible_commit'`), and `originScope` (`'local_origin' | 'cross_site_mediated'`).
2. **Strict Deterministic JSON-Schema Validator**
   - Enforces object structure, required fields, primitive and `integer` types, `enum` membership, `minimum`/`maximum` numeric bounds, `minLength`/`maxLength`, regex `pattern` checks, array bounds, and strict rejection of unknown properties (`UNKNOWN_FIELD`).
3. **Two-Phase Commit & Human Confirmation Gate (`irreversible_commit`)**
   - **Phase 1 (`prepareSiteAction`):** Validates schema and origin scope, computes a deterministic **Dry-Run Effect Preview** (`before` / `after` resource diffs), and issues a single-use payload-bound `ConfirmationToken`.
   - **Phase 2 (`commitPreparedAction`):** Verifies the single-use token, expiration window, and payload digest (`TOKEN_PAYLOAD_MISMATCH` TOCTOU protection) before committing, or transitions cleanly to `ROLLED_BACK` when declined.
4. **Idempotency-Key Replay Shield (`idempotent_write`)**
   - Deduplicates identical retries by `(actionName, idempotencyKey)` and canonical payload digest (`IDEMPOTENT_REPLAY_HIT`) while rejecting mutated payloads sharing an existing key (`IDEMPOTENCY_CONFLICT`).
5. **Cross-Site Effect Origin Escalation Blocker**
   - Blocks `cross_site_mediated` or external origins from directly triggering `irreversible_commit` actions (`CROSS_SITE_ESCALATION_BLOCKED`) unless accompanied by a verified, user-confirmed `LocalProxyEnvelope`.
6. **Live Neuro-SAN HOCON Compiler & Validator**
   - Compiles the site-action registry and execution boundary directives into Neuro-SAN `.hocon` configuration and validates brace balance, required directives, and secret hygiene.

## Built-in Enterprise Scenarios

| Code | Scenario | Effect Classification | Boundary Demonstrated |
| :--- | :--- | :--- | :--- |
| `AV-01` | **Flight Rebooking Commit Gate** | `irreversible_commit` | Phase 1 dry-run diff preview -> single-use human confirmation modal -> Phase 2 commit or rollback |
| `AV-02` | **Duplicate Invoice Idempotency Shield** | `idempotent_write` | First write commits; identical retry hits replay cache; mutated amount with same key triggers conflict |
| `AV-03` | **Cross-Origin Untrusted Action Escalation** | `irreversible_commit` | External widget origin blocked from triggering irreversible PNR commit without a confirmed local proxy envelope |
| `AV-04` | **Read-Only Inventory Catalog Query** | `read_only` | Cross-site mediated SKU query passes strict JSON-Schema validation with zero state mutation |

## Local Development & Verification

```bash
npm.cmd install
npm.cmd test
npm.cmd run build
npm.cmd run dev
```

## License

MIT License — Copyright (c) 2026 Luu Quoc Trung (`@cocvn157`).
