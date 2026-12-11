# Para I1 · decisiones de integración documental

**Se solicita aprobar tres puntos independientes.** P-05 y BE-011 siguen
pendientes; ninguna aprobación de este documento activa rutas.

## 1. BE-009b · migración `1795940000000-DocumentReviewCore`

| Tabla | Atributos (`NOT NULL`) | Claves y restricciones |
|---|---|---|
| `document_review_submission` | `id uuid DEFAULT gen_random_uuid()`, `version_id uuid`, `edit_revision int`, `content_sha256 bytea`, `submitted_at timestamptz`, `submitted_by uuid` | PK `id`; FK `(version_id, edit_revision, content_sha256, submitted_at)` → instantánea de `document_version`; FK `submitted_by` → `participant(id)`; índice `version_id`. |
| `document_review` | `id uuid DEFAULT gen_random_uuid()`, `submission_id uuid`, `stage text`, `assigned_to uuid`, `opened_at timestamptz`, `opened_by uuid` | PK `id`; FK `submission_id` → sometimiento; FK `assigned_to` y `opened_by` → `participant(id)`; `stage IN ('reviewer','vocal')`; UNIQUE `(id, stage, assigned_to, opened_at)`; índice `submission_id`. |
| `document_review_decision` | `review_id uuid`, `stage text`, `actor_id uuid`, `opened_at timestamptz`, `decided_at timestamptz`, `kind text` | PK `review_id` (máx. una decisión por tarea); FK `(review_id, stage, actor_id, opened_at)` → la clave compuesta de `document_review`; `decided_at >= opened_at`; solo `kind = 'approve-prior' AND stage = 'reviewer'`. |

Todas las FKs son `ON UPDATE RESTRICT ON DELETE RESTRICT`. Las tres tablas
rechazan `UPDATE`, `DELETE` y `TRUNCATE`. `document_version` recibe solo UNIQUE
`(id, edit_revision, content_sha256, submitted_at)` para la FK; el sello no nulo
exige que la versión ya sea inmutable por BE-009a. No se duplican bytes, no hay
backfill y la unicidad por tarea no decide las rondas ni la ruta.

**Aprobar:** promover [up probado](../backend/src/database/proposals/1795940000000-DocumentReviewCore.sql)
y [down propuesto](../backend/src/database/proposals/1795940000000-DocumentReviewCore.down.sql)
a una migración transaccional TypeORM después de `1795930000000`, en ventana de
DDL. El `down` toma bloqueo, se niega si hay historial y, solo en vacío, quita
tablas en orden inverso, función y UNIQUE. El SQL sigue fuera de la secuencia
activa. P-02, identidad de ronda/linaje de P-03 y ruta/conformidad de P-04 no
se promueven con esta migración.

## 2. P-06 · evidencia documental

**Aprobar con I5:** los [ocho códigos, emisor y esquema cerrado de referencias](i4-p06-documentary-audit.md)
en BE-008. Actor, expediente, recurso exacto, correlación, instante y resultado
son obligatorios. Mutaciones y evidencia en la misma transacción; en lectura
protegida, devolver bytes después del commit. Fallo: `503`, rollback y ningún
contenido liberado. Reutilizar los servicios existentes y aceptar únicamente
referencias tipadas, sin PDF, credenciales ni fundamentos. Se deja preparado
el adaptador T05; BE-008 no lo admite aún y no está registrado.

## 3. qpdf · PR #39 y coordinación BE-016

**Aprobar:** [qpdf 12.4.2 y hashes fijados](i4-qpdf-production-proposal.md),
bytes originales/SHA-256/10 MiB, rechazo de cifrado incluso con contraseña
vacía y de archivos recuperables, un PDF activo sin cola, 5 s acumulados y
128 MiB de espacio virtual por proceso Linux. Autorizar la integración Docker
con el responsable de BE-016 y exigir la prueba de 512 MB antes de activar el
proveedor. No se mezcla implementación BE-009a en PR #42.
