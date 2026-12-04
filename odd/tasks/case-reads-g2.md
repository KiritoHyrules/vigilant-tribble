# Authorized case reads for G2
Branch `feat/case-reads-g2` from `d4191d4`; preserve I3 history and avoid changes to the original PR.
Delivery: ask-on-risk, forecast 650–800 authored lines including recovered code; Jest and disposable PostgreSQL 17.

## Specs
- S1: “Reutiliza el PR #27 mediante una rama propia de continuación, conservando la autoría y el historial de las contribuciones.” “No reconstruyas desde cero funcionalidades aprovechables.”
- S2: “Autorización de lectura de colecciones.” “Filtrado por atribución antes de contar y paginar.” “Ausencia de permisos generales injustificados.” “Auditoría obligatoria.”
- S3: “CI del backend.” “No inventes reglas de negocio, atribuciones ni plazos institucionales.” Deliver only the two case GET routes as a partial BE-007b increment; incorporation and assignments remain outside this slice.

## Tasks
- T1 — S1–S3, inline: recover BE-007b list/detail, DTOs, schema and real-session regressions; risk items 2/3; RED, GREEN and independent recheck observed; publication and CI pending.

## Log
- L1: “entonces que te orresponde hacer tu que eres un senior hazlo pls”
- L2: New clean worktree from `d4191d4`. The original PR #27 and the document worktree are untouched. The continuation's detail query reads `case_incidence` and `case_institutional_document_ref`; the first has an FK to `case_intake`. Preserve the three tables via the original migration, not placeholder response arrays. Exclude reassignment tables, controllers, and write endpoints. Use the existing `caseReadScope` and `AuditService.mandatoryRead`.
- L3: RED observed on PostgreSQL 17 with the three integrated migrations and Node 24. All three recovered end-to-end probes failed because `/api/v1/cases` returned route-level `404` instead of the expected `401`, `503`, and `200`.
- L4: Recovered the read handlers, service, DTOs, and migration from I3's `a7f3cfe` as continued in `fdca7ec`. The source refs retain the original commits and authorship; the slice does not merge the unrelated write implementation.
- L5: On disposable PostgreSQL 17, all five migrations applied successfully. Lint, build, 30 unit tests, four case HTTP/DB integration tests, and `git diff --check` passed. The probes confirmed scoped pagination, persisted list/detail audit evidence, indistinguishable `404`, fail-closed `503`, no second pool checkout, cross-case incidence refusal, and absent write routes. Full existing e2e suite, upgrade validation and independent checks have not yet run.
- L6: On a separate disposable PostgreSQL 17 database, both case migrations reverted successfully while empty, then reapplied over the three foundation migrations with a synthetic case already present. The case's stored summary was unchanged. The other five backend e2e suites passed all 41 tests; the new four focused tests were not repeated.
- L7: The independent PostgreSQL 17 probe reproduced an inherited future-holder bug: access correctly checked the start time, but the holder filter, assignment completeness, and list/detail fields treated unopened future responsibilities as current. Existing session behavior matched the baseline, and the other independent probes passed. Reused one SQL current-responsibility predicate in access and presentation, preserving future rows in history. Added a focused durable regression for both filters, list/detail, and readiness. Corrected candidate checks and the limited recheck are pending.
- L8: I3's original `a7f3cfe` remains an ancestor of the preserved continuation, not of this selective delivery branch: merging its ancestry into the read slice would make later Git merges treat excluded work as already integrated. The original case migration's Git blob matches `a7f3cfe` exactly; preserve its author on the recovered migration and reference the source commits explicitly.
- L9: The first correction check stopped at ESLint because the test embedded an unsafe Jest matcher value. After replacing it with typed history and plain-object expectations, lint/build passed, all five fresh migrations applied, and all 46 backend e2e plus 30 unit tests passed. The independent recheck is running.
- L10: The independent and permanent future-holder probes each passed on disposable PostgreSQL 17. Activating the same assignment flipped access, holder filters, completeness and readiness. Unchanged earlier evidence remains applicable; hosted CI and G2 browser proof remain pending.
