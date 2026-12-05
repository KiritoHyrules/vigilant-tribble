# P-06 · Vocabulario candidato para BE-008

`AuditService.recordEvent(tx, event)` verifica que el gestor pertenezca a su
`DataSource` y que la transacción siga activa. Hoy rechaza acciones/tipos y
emisores no registrados; `beforeData`/`afterData` solo admiten campos de
asignación/reasignación. `consultedEventIds` se reserva para `audit:read` y no
sirve para referencias documentales. El esquema `audit_event` ya admite estas
referencias como JSONB; la ampliación requiere aprobación de I1/I5, no DDL.

## Eventos y campos exactos

En todas las filas son obligatorios `actorId`, `correlationId`, `caseId`,
`action`, `resourceType`, `resourceId`, `occurredAt`, `kind`, `resultCode`
y `emitterCode: 'document_service'`. Correlación UUID v4 de servidor por
actuación, común a sus eventos. `resultCode: 'success'`; `kind: 'success'`
para mutaciones y `'read'` para contenido protegido. El instante es el del
hecho o de la selección autorizada, en ISO UTC con hasta seis decimales.

| Acción | `resourceType` → `resourceId` | Claves obligatorias en `afterData` |
|---|---|---|
| `document:create` | `document_project` → proyecto creado | `S` (v1) |
| `document:edit` | `document_version` → versión editada | `P, S` (revisión resultante) |
| `document:submit` | `document_review_submission` → sometimiento | `P, S, reviewId` (tarea inicial) |
| `document_review:decide` | `document_review_decision` → PK `review_id` | `P, S, submissionId, decisionKind` |
| `document_observation:record` | `document_observation` → observación | `P, S, submissionId, reviewId` |
| `document:register-subsanation` | `document_version` → sucesora | `P, S` (sucesora), `sourceVersionId, sourceReviewId` |
| `document_review:conform` | `document_review_decision` → PK `review_id` | `P, S, submissionId` |
| `document:read-content` | `document_version` → versión leída | `P, S` (instantánea entregada) |

`P = projectId`; `S = versionId, editRevision, sha256`. IDs UUID; `editRevision`
es una cadena decimal canónica de `0` a `2147483647` (tipo `AuditSnapshot`);
`sha256` son 64 hexadecimales minúsculos. `decisionKind` es exactamente
`approve-prior`, `observe` o `conform-internally`. En observación, un evento de
decisión y uno por observación persistida; en conformidad, evento de decisión y
de conformidad. Comparten instante y correlación y se confirman juntos.

Rechazar claves inesperadas, valores faltantes, combinaciones acción/recurso/
`kind` inválidas y discordancia entre `resourceId` y la referencia equivalente
si ambas se informan. Los productores verifican pertenencia al expediente y
vínculos desde filas reales. Omitir `beforeData`, `scopeKey`, `correctsId`,
`consultedEventIds` y `dataSource*`. No guardar PDF, contraseñas, fundamentos,
anclas, mapa de cambios ni payloads. Denegaciones y fallos no son eventos de
éxito; su eventual auditoría separada requiere una decisión adicional.

## Conexión prevista

- **T05 / PR #42:** `DocumentReviewAuditAdapter` satisface `DocumentReviewAudit`
  y reutiliza `recordEvent(tx, ...)`. La composición futura le entrega la
  correlación de la actuación. Convierte el instante de PostgreSQL sin perder
  microsegundos. El servicio existente traduce el fallo a `503` y revierte.
- **BE-009a / PR #39:** componer `DocumentAccessGate` con autorización P-05
  y un productor BE-008. Pasar hash, revisión e instante desde la misma fila
  escrita/leída o reloj SQL del hecho; no volver a consultar el borrador para
  completar la evidencia. Para lectura usar `recordEvent(tx, kind: 'read')`
  dentro de `DocumentAccessService`, que ya espera el commit antes de devolver
  el contenido. No abrir una transacción anidada con `mandatoryRead`.
- **Actuaciones restantes:** el servicio autorizado llama al productor con
  referencias cargadas del dominio y espera cada evento en su `tx`. Ninguna
  escritura ni contenido se confirma/libera si falla la evidencia (`503`).
  Los nombres de recursos futuros no ratifican tablas, rutas ni permisos.
