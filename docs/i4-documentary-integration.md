# Integración documental I4 · PR #39

## BE-009a: persistencia y transporte candidato

Se reutiliza `1795930000000-DocumentPersistence`. Alta conjunta proyecto/v1,
lectura exacta expediente–proyecto–versión y edición por contador; PostgreSQL
calcula SHA-256 sobre los bytes originales y protege las versiones sometidas.
No hay migraciones nuevas; el rango I4 desde `1795940000000` queda reservado,
sin coincidencias para el primer timestamp en las referencias Git locales
consultadas. Cualquier DDL posterior requiere validación de I1.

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
repara el archivo. También limita el tiempo y limpia el temporal. I1 e I4
deben aprobar binario, manejo de archivos recuperables/cifrados y límites de
ejecución concurrente antes del despliegue. Sin qpdf instalado, la suite usa un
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

Para el adaptador durable de BE-009b: respetar el orden de bloqueo de BE-001;
cargar y revalidar alcance, versión y preestado; marcar `submitted_at` con
condición por revisión y huella; persistir cambios de revisión, vínculos y
evidencia en la misma transacción. Probar decisiones simultáneas (solo una
confirma) y fallo de auditoría. El mapa de una subsanación solo es válido para
la revisión y huella de la sucesora que se verificaron. No publicar una
proyección que aplique un mapa histórico al contenido editado.

## Frontend

`DocumentWorkspace` acepta `apiSelection` con `caseId`, `projectId` y `versionId`
de un contexto real para abrir el inspector exacto. El inspector usa el cliente
documental con `fetch`, muestra errores y descarga los bytes de la respuesta;
no usa datos demo como respaldo. El cliente también prepara alta/edición.
La ruta real publicada solo ofrece expedientes, no proyectos ni versiones.
El montaje autorizado, los formularios de escritura y las pantallas de
revisión/subsanación en modo real quedan pendientes de P-02–P-06 y coordinación
con el dueño del punto de entrada. No se modificó `App.tsx`.

## Verificación local

- PostgreSQL 17 desechable: seis migraciones desde cero y 55 pruebas Jest e2e.
- Backend: 43 pruebas unitarias (`npm test -- --runInBand`).
- Frontend: `npm ci`, typecheck y build correctos. El Playwright general llegó
  al tramo final móvil antes del límite del ejecutor; los 11 casos de ese tramo
  pasaron en una ejecución focalizada. No se ejecutó el arnés opcional G2 real.
