# Engineering readiness rollout
This branch implements the seven-category WordPressParser improvement program. The acceptance evidence must be collected on the final PR head, not inherited from an earlier commit.

| Area | Implementation | Remaining acceptance work |
|---|---|---|
| Codebase shape | Extracted HTTP/idempotency modules, canonical storage and CLI, runtime contracts, initial TypeScript types | Incremental full-project typing and legacy cleanup |
| Static analysis | Syntax, typed boundary and unused-local checks, AST dependency and protected-route checks, AST codemod, Prettier commands | Full-repository formatting gate and comprehensive unused-export/dependency baseline |
| Testing | Node regressions, real HTTP integration, browser E2E, seeded properties, targeted mutation checks, adversarial mock AI evals | Broader mutation/fuzzing and live provider acceptance |
| Formal methods | Bounded TLA+ model of revision publication, rollback and keyed mutation safety | Model-to-implementation refinement, unbounded proof and liveness are not established |
| Runtime | Owner authorization, request correlation, redacted structured logs, quotas, exact signed previews, coherent revisions, conditional writes and fail-closed idempotency | Production metrics, provider fault drills and operational reconciliation |
| Feedback loop | Required-quality aggregate job, npm audit, pinned dependencies and Actions, test artifacts | Repository ruleset must require this check; formatting advisory |
| Agent judgment | AGENTS.md and explicit review/acceptance rules | Human approval for production changes |

## Operational decisions
Persistent writes require ADMIN_API_KEY. Read-only generation remains available. Use a strong owner key, private Blob storage and isolated test fixtures. A pending idempotency record after interruption is not proof of failure: reconcile the effect before deciding what to do. Do not automatically expire uncertain records. Legacy snapshots without a full corpus cannot be silently restored as complete revisions.

## Formal scope
ProfileProtocol is a finite abstraction (three revisions and two keys). It checks coherent visibility and at-most-once abstract effects. It does not prove the JavaScript, filesystem durability, distributed provider semantics, crash recovery or liveness. Run the formal workflow and retain results.

## Commands
npm ci; npm run verify; npm run check:unused; npm run format:check; npm run test:mutation; npm run test:e2e; npm audit --audit-level=high.
The mutation check exercises selected safety guards rather than claiming a full mutation score. Type checking is currently scoped to domain contracts. The formatting report is advisory until the existing code is normalized. No live WordPress publication or deployment is part of this PR.
