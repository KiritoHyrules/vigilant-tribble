# Expedientes y asignaciones — BE-003, BE-007b, BE-011
Branch `feat/cases-continuation`; baseline `d4191d4`; preserves I3's `a7f3cfe`.
Verification: focused Jest/Supertest with isolated PostgreSQL 17; delivery by PR.

## Specs
- S1: “Compatibilidad con main y autenticación.” “Autorización de lectura de colecciones.” “Filtrado por atribución antes de contar y paginar.” “Ausencia de permisos generales injustificados.”
- S2: “Integridad cruzada de expedientes, ingresos y responsabilidades.” “Migraciones y entidades.”
- S3: “Auditoría obligatoria.” “CI del backend.” “Criterios de aceptación de las tres tarjetas.”
- S4: “Reutiliza el PR #27 mediante una rama propia de continuación, conservando la autoría y el historial de las contribuciones.” “No reconstruyas desde cero funcionalidades aprovechables.”

## Tasks
- T1 — S1/S4, inline: synchronize original contribution and establish the read contract; local and focused independent checks passed, risk 2/3. History merges: `688e8ea`, `1d60171`.
- T2 — S2, inline: enforce cross-resource relationships; local and focused independent checks passed, risk 2/3/4.
- T3 — S3, inline: verify authorized outcomes, evidence, CI and publication; write attribution unresolved. Do not grant role-wide access.

## Log
- L1: “Recuperar la implementación de I3”; scope and exact requirements in S1–S4. BE-007a squash `d4191d4` integrated with original main protection restored; Issue #8 closed.
- L2: Original PR #27 and its branch are unchanged. Kept both entries in the contract index and incorporated authenticated identity from main on the continuation branch.
- L3: All five migrations applied from empty PostgreSQL 17 in an isolated container. Audit e2e passed (9 tests). The inherited cases e2e setup timed out and relies on a test-only actor/policy, so it did not establish the behavior of real sessions. Added a focused real-session read test for scoped count/pagination, supervisor denial, identical 404 responses, and mandatory audit failure.
- L4: Real-session tests reproduced 403 for both attributed reads and mandatory-audit scenarios. Added a distinct `case:list` capability and reused a single SQL scope for list/detail and exact policy checks. Cases access and existing attribution suites passed (4 tests). The inherited mutation scenarios now use real persisted test sessions and keep an explicit test-only policy for domain coverage; the production mutation grants and cross-resource constraints remain pending.
- L5: On the read-scope checkpoint, 44 unit tests and 17 focused integration tests passed. The integrity RED reproduced committed cross-case incidence and reassignment links. Added the follow-on `1795925000000-CaseRelationshipIntegrity` migration (no new tables, does not alter previous migration files); its fresh-database validation and affected tests are pending.
- L6: PostgreSQL 17 applied all six migrations from an empty isolated database; lint, build, 19 focused integration tests and diff check passed. The ratified source requires explicit incorporation attribution and applicable supervisor attribution for assignment and decision, but does not identify their operational source or scope. Keep those grants denied pending a ratified binding.
- L7: The independent check found a second pool checkout in mandatory case reads and 11 relationship constraints missing from TypeORM metadata. Moved policy lookups before the audited transaction while retaining the SQL scope inside it. Added the TypeORM constraints, non-borrowing and schema-builder regression probes, and a real PostgreSQL audit rejection for list and detail. The correction batch is awaiting its fresh isolated run.
- L8: Six focused access/integrity tests passed on PostgreSQL 17; migration applied, reverted and reapplied with populated fixtures. TypeORM declares all 11 constraints and re-adds them when legacy schema drift forces reconstruction. Explicit migrations only; do not apply generated schema diffs. Lint then flagged a test-only unnecessary type assertion, corrected to an explicit generic; final lint/build and affected tests were restarted.
- L9: Final lint/build and diff check passed; 44 unit tests and 18 focused integration tests passed. Three independent integrity tests also passed in the preceding run (unmodified since). One limited recheck of the original two verifier findings is pending; no native review was opened.
- L10: The limited recheck confirmed by source inspection that both original blockers are fixed; it did not rerun PostgreSQL. The production write boundary remains deny-by-default until there is a ratified attribution source and scope.
