# Matriz de autorización y atribución por recurso (BORRADOR)

**I2 · borrador para coordinación con I3, I4 e I5 y ratificación de I2/I1.** Este documento **no concede permisos** ni ratifica reglas de negocio. Separa lo que ya está implementado, lo que proponen los contratos de cada módulo y lo que falta decidir. Mientras una fila no esté ratificada, la política **deniega** (`AccessPolicy` falla cerrado).

Fuentes: `backend/src/common/security/resource-access.policy.ts` (main), `contracts/data-foundation-v1.md` (AJ-04), `contracts/audit-exchange-operations-v1.md`, `contracts/documentary-cycle-v1.md` (§8, P-05/P-06) y el contrato candidato de I3 ([PR #35](https://github.com/KiritoHyrules/vigilant-tribble/pull/35)). Roles ratificados: `analyst`, `supervisor`, `reviewer`, `vocal`, `exchange`, `support`, `auditor`. Un rol es membresía del servidor, **no** otorga alcance sobre un expediente.

## 1. Reglas vigentes en `main` (implementadas y probadas)

| Acción / recurso | Quién lo obtiene hoy | Fuente |
|---|---|---|
| `case:list` / `case` (sin ID) | Cuenta activa con rol `analyst` o `vocal`. Cada fila exige además atribución vigente | DEC-CASE-005 |
| `case:read` / `case` (ID) | Titular **vigente** de una responsabilidad del expediente, con el rol del ámbito (`analyst` o `vocal`) y cuenta activa. Ningún otro rol, tampoco `supervisor` | DEC-DATA-002 |
| `audit:read` / `audit_event` (ID exacto) | Rol `auditor`, cuenta activa **y** participante incluido en `AUDIT_READER_IDS`. Evento existente | contrato de auditoría |
| `operations:open` / `operations` | Rol `support`, cuenta activa **y** participante incluido en `OPERATIONS_OPERATOR_IDS` | BE-014 |
| `operations:verify`, `:close`, `:read` | Lo anterior, y haber abierto esa intervención (`opened_by`). Requiere la tabla de I5 | BE-014 |
| Cualquier otra acción o recurso desconocido | **Denegado** | AJ-04 |

La prueba `backend/test/authorization-matrix.e2e-spec.ts` fija este comportamiento por rol (89 pruebas e2e en total pasan sobre PostgreSQL).

## 2. Propuestas de los módulos (no ratificadas)

| Acción / recurso | Propuesta | Condición pendiente | Dueño |
|---|---|---|---|
| `case:incorporate` / `intake` | `supervisor` o autor de la propia incorporación | Fuente de atribución operativa (ver D1) | I3 |
| `case:assign` / `case` | `supervisor` | Alcance del supervisor (D2) | I3 |
| `reassignment:request` / `reassignment_request` | Titular vigente del par (expediente, ámbito) | D3 | I3 |
| `reassignment:decide` / `reassignment_request` | `supervisor` | D2, D3 | I3 |
| `reassignment:treat` / `reassignment_request` | `supervisor` (acción candidata, sin vocabulario de auditoría aún) | D3, P-06 | I3 + I5 |
| Alta de proyecto y versión documental | `analyst` «con atribución por validar» | D4 | I4 |
| Someter, revisar, observar, subsanar, conformar | `analyst`, `reviewer`, `vocal` según la ruta | D4 | I4 |
| Lectura de evidencia (RF-023) con filtro antes de paginar | `auditor` | D5 | I5 |
| Despacho y reintento de intercambios | rol `exchange` | D6 | I5 |

## 3. Decisiones que necesito de ustedes

Mientras no haya respuesta, cada punto queda **denegado** y no se escribe código que lo habilite.

| ID | Pregunta | Con | Quién decide | Opciones a considerar |
|---|---|---|---|---|
| D1 | ¿Quién puede incorporar un expediente y cómo se atribuye la incorporación (rol, persona, ámbito)? | I3 | I3 + I2, ratifica I1 | A. Solo `supervisor`. B. `supervisor` y `analyst` para sus propias incorporaciones |
| D2 | ¿Un `supervisor` actúa sobre **todos** los expedientes o solo sobre un ámbito? ¿Necesita lectura del expediente para asignar o decidir? | I3 | I2 + I3 | A. Global para `case:assign` y `reassignment:decide` sin leer el detalle. B. Limitado a una asignación de supervisión que hoy no existe en el modelo |
| D3 | Reasignación: ¿solo el titular vigente la solicita? ¿Qué pasa si cambió el titular entre la solicitud y la decisión (`requires_treatment`)? | I3 | I3 | Conservar la propuesta del contrato |
| D4 | Ciclo documental (P-05): ¿quién da de alta el proyecto? ¿Cómo se atribuye al `reviewer` y al `vocal` una versión concreta? ¿Qué ve cada uno según su actuación y qué ocurre si se reatribuye durante una revisión? | I4, I3 | I2 + I3 + I4 | Atribución por tarea/versión, no solo por rol (E-09: tener el rol no otorga alcance) |
| D5 | Evidencia (P-06/RF-023): ¿qué lecturas, denegaciones y fallos exigen auditoría? ¿Cómo se obtiene el ámbito visible para filtrar **antes** de paginar? | I5, I1 | I5 + I1, con I2 para lecturas | Hoy solo hay lectura por ID exacto; falta definir el listado |
| D6 | Intercambios: ¿qué participantes con rol `exchange` despachan? ¿Quién autoriza un reintento tras un resultado ambiguo? | I5 | I5 + I2 | Atribución explícita por participante, como `OPERATIONS_OPERATOR_IDS` |
| D7 | Mantenimiento: ¿se conserva la lista explícita de operadores (variable de entorno) además del rol `support`? | I5, I1 | I2 + I5 | Conservarla mientras no exista tabla de atribución; en Render la variable está vacía, así que nadie opera hasta configurarla |
| D8 | Cuentas ficticias: ¿cuántas por rol y con qué titularidades iniciales para las pruebas integradas? | I1 | I1 | Una cuenta por rol y contraseñas generadas localmente |

## 4. Orden de implementación una vez ratificado

1. Cada decisión ratificada se registra aquí con fecha y responsable.
2. Se añade la regla a `ResourceAccessPolicy` con su prueba permitida **y** denegada por rol, sin tocar el resto.
3. El módulo dueño invoca `policy.assertAllowed({ actor, action, resource })` con el recurso concreto y mapea ocultación (`404`) o denegación (`403`) según su contrato.

## 5. Cuentas ficticias

El script `backend/src/database/seeds/provision-accounts.ts` (PR #31) crea participante, rol y cuenta, rechaza roles desconocidos y no imprime contraseñas. Requiere `NODE_ENV=production` y `TRASU_PROVISION=1`. No se versionan cuentas ni contraseñas: el archivo de cuentas se prepara localmente y las contraseñas (15 caracteres o más) las genera quien despliega. Las titularidades (responsabilidades vigentes) no las crea el script y dependen de D1/D2.
