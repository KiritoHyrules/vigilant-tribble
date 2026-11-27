# BE-014 — Operational maintenance
Branch `feat/be-014-operations`; separate PR; Jest on isolated PostgreSQL 17.

## Specs
- S1: “Distingue el estado de una intervención técnica del modo operacional del sistema.”
- S2: “No declares recuperación sin evidencia suficiente.” “No inventes indisponibilidad cuando una intervención no la produce.”
- S3: “Las mutaciones que requieran evidencia deben confirmar sus cambios y auditoría dentro de la misma transacción.”
- S4: “Respeta la política de autorización existente y la denegación por defecto.”
- S5: “Utiliza PostgreSQL 17 aislado y datos ficticios.”

## Tasks
- T1 — S1–S5, inline: persistent intervention, bounded consistency checks, exact resource policy and transactional audit; partial. Risk items 1 (rollback/history), 2 (authorization and mandatory audit), 3 (shared audit vocabulary), 4 (serialized closure).

## Log
- L1: User mission “IMPLEMENTACIÓN DE BE-014: MANTENIMIENTO OPERACIONAL”; Issue #17, UC-13, RF-022A/RF-024 and ratified BE-005/008 contracts govern the increment.
- L2: Base `d1994b7`; temporary I1 ownership recorded on Issue #17. No published BE-014 work found. No HTTP grants or UI integration inferred.
- L3: RED: both maintenance tables absent after the base migrations. GREEN: lint, build, incremental migration `1795910400000`, 13 focused PostgreSQL operations/audit tests, and `git diff --check` passed. Independent verification pending. These checks do not certify recovery or validate production HTTP.
- L4: Independent read-only verification found no code blocker. Parent reran the 13 affected tests with concurrent closure, populated rollback and exact-resource denial probes added. All passed. No production HTTP/UI integration, observed mode refresh or authoritative recovery evidence is available; no PR or card closure.
