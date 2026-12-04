# BE-009a — Document persistence
Branch `feat/be-009a-continuation`; preserves I4 commit `0dfdb30`, synchronized with `d4191d4` in `9db6a03`.
Delivery: separate PR; Jest and isolated PostgreSQL 17.

## Specs
- S1: “BE-009a: recuperar los avances publicados de I4 y respetar la reserva 1795930000000.”
- S2: Apply ratified P-01/P-03 from Issue #11: exact PDF bytes, at most 10 MiB, SHA-256, stable identity, restrictive references, atomic initial registration, optimistic revision and irreversible submission.
- S3: “Resuelve las decisiones técnicas pendientes desde las fuentes ratificadas. No inventes reglas de negocio, atribuciones ni plazos institucionales.”

## Tasks
- T1 — S1/S2, inline: central migration and persistence constraints; risk 1/3/4; functional and independent checks passed; `efabdcd`.
- T2 — S2/S3, inline: isolated persistence operations and outcomes; risk 4; functional and independent checks passed; `efabdcd`; P-05/P-06 gate protected routes.

## Log
- L1: “BE-009a: recuperar los avances publicados de I4 y respetar la reserva 1795930000000.” Existing entities and domain rules retained. No document migration is published in the I4 reference.
- L2: RED on isolated PostgreSQL 17: the exact-byte and revision test failed at the missing `document_project` relation after the three integrated migrations. Added reserved `1795930000000-DocumentPersistence`; service-level PDF checks and protected operations are not part of this schema slice.
- L3: The internal service test failed before implementation because the persistence service did not exist. GREEN: four migrations applied on PostgreSQL 17; all 3 focused integration tests, 37 unit tests, lint, build and diff check passed. Authorization and mandatory audit are intentionally not inferred; the service is not exposed. PDF format checks are bounded signature/trailer checks, not general parsing or content safety.
- L4: The focused verifier reproduced a movable project-to-case association and a caller-owned buffer whose contents could change between validation and persistence. A database trigger now keeps project identity and case immutable; both writes validate and use one bounded private copy. Added both regression probes. The first PostgreSQL 17 rerun could not start because the local engine was unavailable; no migration or test executed in that attempt.
- L5: After correcting the TypeORM column decorator overload, lint, build, 37 unit tests, 5 document integration tests, and `git diff --check` passed. On disposable PostgreSQL 17, all four migrations applied; the document migration reverted on empty tables and then reapplied successfully. The focused independent recheck is pending. Issue #11 confirms P-01/P-03 and the reserved migration; P-05/P-06 still gate protected operations.
- L6: On a second disposable PostgreSQL 17 database with one synthetic document, `migration:revert` exited 1 with the expected refusal. A before/after query confirmed that the document identity, bytes, hash, revision, and all four migration entries were unchanged.
- L7: The independent recheck passed three probes on PostgreSQL 17.12 with Node 24.22.3. Reassignment after submission was rejected with SQLSTATE `23514`, leaving both cases unchanged; an update to the same case succeeded. A deliberately delayed transaction/query proved that both initial registration and editing preserve and hash the validated PDF bytes even if the caller mutates the original buffer. Both regressions are covered in `backend/test/document-persistence.e2e-spec.ts`.
- L8: Work-unit commit `efabdcd` holds the 446-line change against `9db6a03`. Native assessment reported `high` / `high_risk` for the executable migration and concurrency (item 4); no review result or publication yet.
- L9: Candidate-specific consent was granted. The three reviewer launches returned `provider_failed`; bound STATUS still reports `reviewing` and reoffers those slots. No reviewer result, approval, or acknowledgement was recorded. The verified committed candidate is unchanged.
- L10: All three tasks later returned raw findings (warnings only), but exact-lineage STATUS still reoffered all three slots. The review has no admitted closure. Follow-ups: PDF structural readability, draft edit rejection and size-limit tests, retained integration fixtures, recovery after writes begin, and ambiguous initial-registration retries. No changes to the reviewed commit or publication were made.
