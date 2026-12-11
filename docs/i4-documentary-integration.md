# Integración documental I4 · PR #39 y #42

Decisiones para revisión inmediata: [minuta para I1](i4-aprobacion-i1.md).
Propuesta consolidada para ratificar: [P-02 a P-06](i4-be-009b-decisions.md).

## BE-009a: persistencia y transporte candidato

Se reutiliza `1795930000000-DocumentPersistence`. Alta conjunta proyecto/v1,
lectura exacta expediente–proyecto–versión y edición por contador; PostgreSQL
calcula SHA-256 sobre los bytes originales y protege las versiones sometidas.
El rango I4 desde `1795940000000` queda reservado para el ciclo de BE-009b.
Cualquier DDL nuevo requiere validación de I1.

El controlador candidato usa `@Actor()` y los UUID de la ruta. No está
registrado en NestJS. `DocumentAccessGate` exige autorización sobre el recurso
exacto y evidencia transaccional antes de devolver una respuesta; falta el
adaptador productivo de identidad/atribución y BE-008. Para escrituras, autor
derivado del actor, cookie de sesión y CSRF de BE-007a.

| Bajo `/api/v1/cases/:caseId/document-projects` | Contrato candidato |
|---|---|
| `POST /` | Multipart `pdf` → `201` con proyecto y metadatos de `v1`. |
| `GET /:projectId/versions/:versionId` | `200` con metadatos y `pdfBase64`; nunca sustituye por otra versión. |
| `PUT /:projectId/versions/:versionId/content` | Multipart `pdf` + `expectedRevision` → `200` con metadatos actualizados; `409` si no procede el cambio. |

PDF: el puerto `DocumentPdfValidator` es obligatorio en ambas escrituras. El
adaptador candidato usa `qpdf --suppress-recovery --check`, rechaza avisos y no
repara el archivo. También limita el tiempo y limpia el temporal. I1 ratificó
qpdf condicionado a Docker; la [propuesta operativa](i4-qpdf-production-proposal.md)
fija el tratamiento de cifrado y los límites para su revisión. Sin qpdf instalado, la suite usa un
doble explícito del validador; no acredita el parser real. Ver [prueba optativa
del binario](../backend/test/be-009a-document-persistence.md#bloqueos-y-responsables).

## BE-009b: reglas y puertas de integración

`document-review.rules.ts` calcula el sometimiento solo con una ruta acreditada,
registra decisiones para la tarea/versión exacta y separa habilitación, remisión
y conformidad interna del Vocal. Si se observa, conserva el retorno al Analista.
`document-subsanation.rules.ts` verifica el linaje y produce el mismo mapa en
ambas direcciones, con los aspectos no cubiertos aún pendientes. Una sucesora
no hereda una decisión ni queda automáticamente remitida.

| Pendiente | Coordinación | Entrega y decisión que falta |
|---|---|---|
| P-02 · Anclas y cambios | I4/I1, contraste I3 | Puertos `DocumentAnchorEvidence` y `DocumentChangeEvidence`, ligados a ID, revisión y SHA-256 exactos. Ratificar ancla granular, unidad de cambio y evidencia por aspecto. |
| P-03 · Identidad y concurrencia BE-009b | I1/I4 con I3 | Las guardas rechazan decisiones sobre un preestado ya resuelto. Faltan ronda, sucesoras múltiples, edición de una subsanada con traza, almacenamiento y concurrencia real del ciclo; la regla pura no arbitra dos transacciones. P-03 de BE-009a ya está ratificada. |
| P-04 · Ruta y resultados | I3/I4 con I2/I5 | Consumir hechos acreditados de BE-011, sin inferir una ruta directa por falta de datos. Ratificar remisión, reatribución, retorno operativo, reenvío de una subsanada parcial y suficiencia para salida. |
| P-05 · Acceso y errores | I2/I3/I4 | Ratificar atribución y visibilidad por actuación y recurso, política de ocultación y contrato HTTP. No hay grants documentales. |
| P-06 · Evidencia | I5/I1 con I2 | Registrar vocabulario y evidencia mínima en BE-008 y acordar lecturas/denegaciones auditables. No almacenar PDF ni fundamento íntegro de observaciones en la bitácora. |

### Incremento durable de PR #42

El [esquema candidato `1795940000000`](../backend/src/database/proposals/1795940000000-DocumentReviewCore.sql)
modela sometimiento, tarea y aprobación previa (T05), con FKs restrictivas,
historial append-only y una decisión por tarea. La FK del sometimiento amarra
ID, revisión, hash y marca de sometimiento del registro inmutable de BE-009a.
La decisión comprueba etapa y autor atribuido mediante la FK a su tarea. La
aprobación registra el antecedente habilitante sin crear otra tarea ni conformidad.

`DocumentReviewService` bloquea expediente antes de autorizar, bloquea la tarea
exacta y relee la decisión bajo `READ COMMITTED`. La escritura y la evidencia
usan el mismo gestor y el mismo instante de PostgreSQL. El marcado interno de
sometimiento exige una transacción y compara revisión y hash. No se usa aún para
ejecutar T03/T04. El planificador de subsanación valida en la transacción la
instantánea de origen y la candidata, sin persistir evidencias no ratificadas.
Los puertos P-05/P-06 y BE-011 no tienen adaptador productivo ni registro en Nest.

No hay DDL nuevo en la secuencia TypeORM. El SQL del núcleo se carga únicamente
como esquema de prueba en la base desechable. Las propuestas separadas son
[P-02 anclas y cambios](../backend/src/database/proposals/1795941000000-P02-observations-and-changes.md),
[P-03 rondas y linaje](../backend/src/database/proposals/1795942000000-P03-rounds-and-lineage.md) y
[P-04 ruta y conformidad](../backend/src/database/proposals/1795943000000-P04-route-and-conformity.md).

## Frontend

`DocumentWorkspace` acepta `apiSelection` con `caseId`, `projectId` y `versionId`
de un contexto real para abrir el inspector exacto. El inspector usa el cliente
documental con `fetch`, muestra errores y descarga los bytes de la respuesta;
no usa datos demo como respaldo. El cliente también prepara alta/edición.
`ReviewWorkspace` y `SubsanationView` admiten un contexto futuro de solo
lectura que exige versión sometida, contador y SHA-256 coincidentes. Una
consulta denegada no cae al prototipo ni muestra controles de escritura.
La ruta real publicada solo ofrece expedientes. Quedan pendientes el montaje
autorizado y los formularios de escritura; no se modificó `App.tsx`.

## Verificación local

Para el incremento de PR #42, usar un contenedor PostgreSQL 17 nuevo, sin
volúmenes compartidos y publicado solo en loopback. Crear la base
`trasu_i4_be009b_test` para `trasu_i4_test` y marcarla desde `psql` con
`COMMENT ON DATABASE trasu_i4_be009b_test IS 'trasu:disposable-be009b';`.
Pasar `TRASU_TEST_DOCUMENT_REVIEW_PORT` y `TRASU_TEST_DOCUMENT_REVIEW_PASSWORD`
solo al proceso de prueba. El arnés comprueba la marca antes de escribir y
requiere una base fresca para cada ejecución.

```sh
# backend/
npm test -- --runInBand document-review.rules.spec.ts
npm run test:e2e -- document-review-core.e2e-spec.ts
npm run build
npm run lint
# frontend/
npm run typecheck
npm run build
npm run test:e2e -- tests/document-workflow.spec.ts tests/workflows.spec.ts --grep 'una consulta exacta|documentos:' --workers=1 --reporter=line
git diff --check
```

El arnés fuerza solapamiento visible en PostgreSQL: dos aprobaciones
concurrentes y edición frente a sometimiento en ambos órdenes. Verifica
rollback de decisión y evidencia, vínculos exactos y un plan de cobertura
parcial. La carrera entre aprobación y observación queda pendiente de P-02.

Resultado local: PostgreSQL 17.12, seis migraciones existentes y cinco pruebas
de integración del núcleo; seis pruebas de reglas y seis casos Playwright
(escritorio y móvil). Build, lint de backend, typecheck de frontend y
`git diff --check` correctos. El frontend no tiene script de lint.

### Evidencia anterior (PR #39)

- PostgreSQL 17 desechable: seis migraciones desde cero y 55 pruebas Jest e2e.
- Backend: 43 pruebas unitarias (`npm test -- --runInBand`).
- Frontend: `npm ci`, typecheck y build correctos. El Playwright general llegó
  al tramo final móvil antes del límite del ejecutor; los 11 casos de ese tramo
  pasaron en una ejecución focalizada. No se ejecutó el arnés opcional G2 real.
