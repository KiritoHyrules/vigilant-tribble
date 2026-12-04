# BE-014 — Operational maintenance
Branch `feat/be-014-operations`; separate PR; Jest on isolated PostgreSQL 17.

## Specs
- S1: “Distingue el estado de una intervención técnica del modo operacional del sistema.”
- S2: “No declares recuperación sin evidencia suficiente.” “No inventes indisponibilidad cuando una intervención no la produce.”
- S3: “Las mutaciones que requieran evidencia deben confirmar sus cambios y auditoría dentro de la misma transacción.”
- S4: “Respeta la política de autorización existente y la denegación por defecto.”
- S5: “Utiliza PostgreSQL 17 aislado y datos ficticios.”
- S6: “Finalizar controladores HTTP, autorización, estado operacional observable y conexión con las interfaces correspondientes.”

## Tasks
- T1 — S1–S5, inline: persistent intervention, bounded consistency checks, exact resource policy and transactional audit; partial. Risk items 1 (rollback/history), 2 (authorization and mandatory audit), 3 (shared audit vocabulary), 4 (serialized closure).
- T2 — S1–S6, inline: exposed open, verify, close and read using the existing policy and audit service; local verification passed, publication and independent check pending. Risk item 2 (authenticated maintenance boundary).
- T3 — S6, inline: connect the existing frontend flow after the HTTP boundary is verified; pending T2.

## Log
- L1: User mission “IMPLEMENTACIÓN DE BE-014: MANTENIMIENTO OPERACIONAL”; Issue #17, UC-13, RF-022A/RF-024 and ratified BE-005/008 contracts govern the increment.
- L2: Base `d1994b7`; temporary I1 ownership recorded on Issue #17. No published BE-014 work found. No HTTP grants or UI integration inferred.
- L3: RED: both maintenance tables absent after the base migrations. GREEN: lint, build, incremental migration `1795910400000`, 13 focused PostgreSQL operations/audit tests, and `git diff --check` passed. Independent verification pending. These checks do not certify recovery or validate production HTTP.
- L4: Independent read-only verification found no code blocker. Parent reran the 13 affected tests with concurrent closure, populated rollback and exact-resource denial probes added. All passed. No production HTTP/UI integration, observed mode refresh or authoritative recovery evidence is available; no PR or card closure.
- L5: Continuation `27f9c78` preserves the original work and both maintenance and authentication audit vocabularies. Bound the read regression to the real support allowlist and owner policy. Authorize before taking the audit transaction, to avoid a second pool checkout. Initial integrated run applied four migrations and passed 14 focused PostgreSQL tests; lint and build passed after line-ending normalization. A focused verifier found no code blocker; its additional denial and audit-failure assertions are pending execution. No recovery or operational-mode claim.
- L6: The focused PostgreSQL suites passed again (14/14) with the additional assertions: denial never opens mandatory audit, and failed audit returns 503 without persisting a read event. Lint and diff check passed. Authoritative mode and recovery observations remain unavailable; intervention closure is not recovery.
- L7: Resumed BE-014 on `feat/be-014-http` from `981c8ed`. The single merge conflict with `a0f00f4` was in `AppModule`; keep both CasesModule and OperationsModule. Leave the production authorization policy unchanged.
- L8: RED on PostgreSQL 17: both new HTTP scenarios got `404` for the missing endpoint. Added a thin controller, validated opening input, and projected state, declared mode and check history separately. GREEN: full backend HTTP/integration suite 54/54 on six migrations, with the maintenance migration reverted and reapplied in the disposable database. Real-session tests exercise the exact resource, active support allowlist, ownership, CSRF, and the four persisted audit events. No global status, recovery claim or UI connection added.
- L9: Adjusted the new test's JSON response typing after lint reported unsafe destructuring. Backend build, lint and 30 unit tests passed; the two focused HTTP tests passed again in a fresh disposable PostgreSQL 17. The full-suite production code is unchanged. Risk: item 2 (authenticated maintenance HTTP). Existing G2 sources and production resource policy are unchanged relative to `main`.
- L10: Independent verification found that verify and close ignored supplied body fields. The added PostgreSQL HTTP test reproduced `201` instead of `400`. Bound the body on both routes and reject nonempty fields before calling the service. GREEN: build and 3 focused HTTP tests passed, with intervention, checks and audit rows unchanged on rejection. The controller exposes the declared mode only; the UI and authoritative recovery remain pending.
