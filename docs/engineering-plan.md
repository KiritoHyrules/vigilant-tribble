# TRASU — Plan operativo de construcción del backend y base de datos

> Estado operativo: consultar el [Kanban versionado](#kanban-operativo). Los Issues enlazados conservan el alcance, el historial y las evidencias de ejecución.

**Equipo:** cinco integrantes, 3–4 h/día por persona, conocimientos equivalentes como supuesto y agentes de IA disponibles. **Objetivo:** MVP académico con prácticas de ingeniería cercanas a producción, frontend vigente preservado. **Alcance inmediato:** primer incremento real, no promesa de terminar el MVP en una fecha no confirmada.

## Kanban operativo

Estado: **8 Done, 9 In progress, 1 Ready, 0 Backlog**. Este es el único tablero operativo en Markdown. La matriz distingue **local**, **PR probado**, **integrado en `main`** y **desplegado y verificado**. Un CI verde no acredita integración ni despliegue. «—» significa que no se acredita un avance adicional en ese nivel; «No aplica» corresponde a entregables de contrato sin ejecución propia.

| Tarjeta | Responsable / estado | Local | PR probado o evidencia publicada | `main` | Despliegue verificado | Dependencia / siguiente acción |
|---|---|---|---|---|---|---|
| [BE-001](https://github.com/KiritoHyrules/vigilant-tribble/issues/2) | I1 · Done | — | #22 | [Contrato base](../contracts/data-foundation-v1.md) | No aplica | Mantener como referencia de esquema. |
| [BE-002](https://github.com/KiritoHyrules/vigilant-tribble/issues/3) | I2 · Done | G1 en PostgreSQL 17 aislado | #20 | Nest y CI, `2466758` | API G2 responde en Render | Mantener CI como requisito de integración. |
| [BE-003](https://github.com/KiritoHyrules/vigilant-tribble/issues/4) | I3 · Ready | — | #27: conflicto y CI backend fallido | Contrato recuperado por #35 | No aplica | Conciliar #27/#33; ratificar atribuciones pendientes sin deducir permisos del contrato. |
| [BE-004](https://github.com/KiritoHyrules/vigilant-tribble/issues/5) | I4 · Done | — | #26 | [Contrato documental](../contracts/documentary-cycle-v1.md), `2a40c18` | No aplica | Resolver reglas abiertas antes de exponer operaciones. |
| [BE-005](https://github.com/KiritoHyrules/vigilant-tribble/issues/6) | I1 · Done | — | #24 | [Contrato de auditoría, intercambios y mantenimiento](../contracts/audit-exchange-operations-v1.md) | No aplica | No confundir contrato base con P-06 ratificado. |
| [BE-006](https://github.com/KiritoHyrules/vigilant-tribble/issues/7) | I1 con I2/I3 · Done | Migración y semilla ficticia probadas | Issue #7 cerrado | Esquema base y pruebas | G2 consulta filas ficticias | Mantener separada la base definitiva. |
| [BE-007a](https://github.com/KiritoHyrules/vigilant-tribble/issues/8) | I2 · Done | — | #28 y #41, CI verde | Identidad/sesión `d4191d4`; cuotas de login `459c810` | Login real G2; aislamiento entre dos redes pendiente | Verificar el borde con Basic activo. |
| [BE-007b](https://github.com/KiritoHyrules/vigilant-tribble/issues/9) | I3 · In progress | — | #29; #49 prueba política vigente, no otorga permisos | Lectura acotada, `404` y auditoría en `c632adc` | Lectura G2 | Ratificar incorporación por recurso; mantener denegadas escrituras sin atribución. |
| [BE-008](https://github.com/KiritoHyrules/vigilant-tribble/issues/10) | I1 · Done | Cinco lecturas persistidas en G2 aislado | Issue #10 cerrado | Migración y servicio de auditoría | Sin inspección cloud adicional en este corte | P-06 y consulta exacta #46 son incrementos distintos. |
| [BE-009a](https://github.com/KiritoHyrules/vigilant-tribble/issues/11) | I4 · In progress | Upgrade previo con filas y ledger preservados; qpdf real excede 5 s con PDF válido de 10 MiB | #39 `26a2630`, CI verde | No integrado | — | Resolver presupuesto de qpdf con imagen completa; revisar cardinalidad y acreditar migración vacía y poblada. P-05/P-06 condicionan rutas protegidas. |
| [BE-010](https://github.com/KiritoHyrules/vigilant-tribble/issues/12) | I1 · Done | G2 PostgreSQL 17 y Chrome | #30 | Lectura de casos `8146861` | Consulta, responsables e historial G2 confirmados en Render | Preservar la regresión real al integrar #50. |
| [BE-011](https://github.com/KiritoHyrules/vigilant-tribble/issues/13) | I3 con I1 · In progress | Reasignación por titular y ámbito exactos verificada localmente | #33 `9fa9754`, borrador con CI verde; rama base con endpoints | Sin escrituras generales acreditadas | — | Conciliar el trabajo local con #33; I2/I3/I4: resolver P-05. |
| [BE-009b](https://github.com/KiritoHyrules/vigilant-tribble/issues/14) | I4 · In progress | — | #42 `322e227`, CI verde; reglas, puertos y UI en preparación | No integrado | — | Depende de #39 y BE-011; P-02/P-03/P-06 pendientes. No habilitar ciclo protegido. |
| [BE-012](https://github.com/KiritoHyrules/vigilant-tribble/issues/15) | I5 · In progress | Simulador anterior y pruebas de persistencia en PostgreSQL 17 reportadas por I5 | #45: migración `1795950000000`, intentos e idempotencia; #47: UI | No integrado | — | Revisar #45 manteniendo denegadas las operaciones no autorizadas; #47 depende de #44/#45/#46 y el flujo real de elegibilidad documental. |
| [BE-013](https://github.com/KiritoHyrules/vigilant-tribble/issues/16) | I1 · In progress | Bandeja por atribución con filtro, detalle y última actualización en Lima; Playwright escritorio y móvil | [#52](https://github.com/KiritoHyrules/vigilant-tribble/pull/52) `67efded`; typecheck, build, 80 pruebas de frontend, dos G2 omitidas en esa ejecución | #29 aporta lectura acotada; la bandeja no está integrada | — | Revisar #52. BE-011 condiciona estados de asignación; BE-009b condiciona pendientes documentales. Calcular plazos y emitir alertas solo con régimen, calendario y hechos ratificados. |
| [BE-014](https://github.com/KiritoHyrules/vigilant-tribble/issues/17) | I5 · In progress | #37 acreditó rechazo de campos extra sin cambiar estado ni auditoría; I5 reporta 86 pruebas UI y recorrido local | #44 conecta apertura, verificación y cierre; #37 es antecedente | No integrado | — | Revisar #44 y comparar equivalencia antes de cerrar #37; visibilidad global y recuperación siguen pendientes. |
| [BE-015](https://github.com/KiritoHyrules/vigilant-tribble/issues/18) | I1–I5 · In progress | Chrome escritorio/móvil con API y PostgreSQL 17; demo aislada | [#50](https://github.com/KiritoHyrules/vigilant-tribble/pull/50) `d09ef5f`, ambos CI verdes | G2 base de #30; no incluye #50 | Solo G2 anterior, sin recuperación visual acreditada | Revisión cruzada, integración solo en preview y SHA para despliegue manual; extraer luego la interfaz a `main` sin configuración G2. |
| [BE-016](https://github.com/KiritoHyrules/vigilant-tribble/issues/19) | I1 e I2 · In progress | Correcciones de respaldo Windows; prueba de carga a 0,1 CPU/512 MiB (pico 121,3 MiB); restauración local | #31; #40 `cf10c7c` protege la vista previa | Solo aislamiento de login #41 | G2 protegido; Neon definitiva acreditada solo para lectura TLS, no migrada en este incremento | Revisar respaldo sin activarlo; tras #50, validar dos redes, después verificar nuevo candidato antes de retirar Basic y `g2.htpasswd`. |

**Ruta crítica:** P-05 y P-06 → atribución por recurso y productor de auditoría verificados → operaciones protegidas de expedientes y documentos → conexión al frontend original → integración y despliegue verificado. Pueden avanzar en paralelo la vista previa G2, el laboratorio de qpdf, la revisión de mantenimiento, las pruebas de política vigente y el respaldo sin activar. Esta matriz consolida el progreso de #38 y la evidencia de I5 en #48; no reemplaza los Issues ni declara integrados sus PR.

**G1 acreditado:** scaffold integrado en [PR #20](https://github.com/KiritoHyrules/vigilant-tribble/pull/20), PostgreSQL 17 verificado en una instancia aislada y [contrato de identidad, expediente y auditoría](../contracts/data-foundation-v1.md) ratificado e integrado en [PR #22](https://github.com/KiritoHyrules/vigilant-tribble/pull/22). G1 no sustituye las dependencias específicas de cada tarjeta.

**G2 acreditado en `8146861`:** el arnés `frontend/scripts/test-g2-local.ps1` pasó en Chrome de escritorio (1 prueba, 30.6 s) con Nest y PostgreSQL 17 desechable, cinco migraciones, aislamiento `404`, reinicio, cierre de sesión y cinco eventos `case:read` persistidos. El intento anterior con la secuencia manual alcanzó las migraciones pero agotó el plazo de `/health`; el arnés pasó en puertos de prueba alternativos (`5192`/`3022`), sin cambios de código. El [PR #30](https://github.com/KiritoHyrules/vigilant-tribble/pull/30) usó la excepción temporal autorizada: el mínimo de aprobaciones pasó de 1 a 0 solo durante el squash, con CI intacto; se restauró y verificó la configuración original. BE-016 ([PR #31](https://github.com/KiritoHyrules/vigilant-tribble/pull/31)) no se desplegó.

**Seguimiento de I2:** la auditoría de BE-002 registró 19 alertas moderadas de desarrollo y 0 de producción. No se realizaron actualizaciones adicionales ni se repitieron esas pruebas para consolidar el tablero.

## Redistribución vigente (2026-12-04)

Durante la etapa autónoma, la persona propietaria asume temporalmente la ejecución de todas las tarjetas pendientes. La tabla conserva los responsables de dominio y las referencias para la siguiente transferencia. No se fusiona código incompleto ni se presumen permisos de negocio por la reasignación.

| Responsable | Tarjetas | Rama publicada / referencia | Bloqueo conocido |
|---|---|---|---|
| I1 | BE-010, BE-013, coordinación de BE-015 y BE-016 | `8146861` (BE-010 integrado y acreditado), `feat/be-016-render` (PR #31), `feat/g2-render-preview` (borrador #40, etapa 1 `cf10c7c`) | BE-013 depende de BE-011; BE-016 no se despliega hasta verificar el límite de login por cliente en el borde; Basic Auth se retira solo después. |
| I2 | Provisión de cuentas, autorización transversal, conexión de autenticación | — | Matriz de atribución por recurso sin ratificar; no se ratifica por nombre de rol |
| I3 | BE-003, BE-007b, BE-011 y sus pantallas | `feat/cases-continuation` (`735c9e5`); [borrador #33](https://github.com/KiritoHyrules/vigilant-tribble/pull/33) (`3e7585f`) | Conciliado con `main` (`af7c8e0`), snapshot de `40be75d` preservado. PostgreSQL 17 aislado: siete migraciones TypeORM, rollback y reaplicación de la última; 44 unitarias y 54 e2e verdes. Falta ratificar la fuente de atribución para incorporación y el alcance del supervisor, y acordar las acciones de auditoría pendientes. Sin permisos nuevos ni merge de escrituras. |
| I4 | BE-009a, BE-009b y pantallas documentales | `feat/be-009a-integration` ([borrador #39](https://github.com/KiritoHyrules/vigilant-tribble/pull/39)); I4 publicó la conciliación `a71981e` en `feat/be-009a-continuation` | Ambos candidatos tienen el mismo código backend y la misma prueba e2e de persistencia. Coordinar una única integración, sin repetir implementación; P-05/P-06 siguen pendientes para la exposición HTTP. |
| I5 | BE-012, BE-014, lectura autorizada de evidencia y sus pantallas | [borrador #37](https://github.com/KiritoHyrules/vigilant-tribble/pull/37), `feat/be-012-exchange-simulator` (`e69762d`) | Mantenimiento: verificar e integrar la API y conectar la UI sin inferir un permiso de listado ni confundir cierre con recuperación. Intercambio: intentos durables dependen de BE-009b. RF-023: el [contrato de auditoría](../contracts/audit-exchange-operations-v1.md) exige filtrar antes de paginar pero no asigna visibilidad exacta ni DTO; no publicar un listado global con el permiso existente de lectura por ID. |

### Coordinación de migraciones

- Integradas en `main`: DataFoundation, AuditEvidence, LocalAuthentication, CasesIntakeAndIncidences y CaseIncidenceIntegrity (≤ `1795881000000`).
- Reservas vigentes: BE-014 `1795910400000`; casos `1795920000000` y `1795925000000`; BE-009a `1795930000000`.
- Próximas libres: I4 ≥ `1795940000000`, I5 ≥ `1795950000000`, I1 ≥ `1795960000000`. No se edita una migración ya integrada.
- Aviso a I3: `1795925000000` vuelve a crear `uq_case_intake_id_case` y `fk_case_incidence_intake_case`, que `1795881000000` ya creó; quitarlas antes del merge. Al rebasar, conservar `REPEATABLE READ` + `transaction_timestamp()` de `40be75d`.
- G2 solo depende del recorrido de lectura ya integrado. Las escrituras de casos y los flujos documentales siguen sus propias dependencias de contrato, atribución y auditoría. BE-016 requiere G2 acreditado y sus comprobaciones de despliegue.

### Gates de despliegue (BE-016)

1. BE-010 integrado y G2 repetido sobre `main`: cumplido en `8146861`.
2. Matriz de autorización ratificada por I2 antes de cuentas operativas.
3. Límite de login por cliente resuelto con `CF-Connecting-IP` del borde y verificado desde dos redes; Basic Auth se retira solo después. Si el borde no entrega la cabecera, el cupo compartido se conserva y no se abre.
4. Respaldos programados y restauración probada en el entorno real.
5. Migraciones de todos los módulos integradas y probadas desde base vacía.
6. Origen definitivo cargado en `CORS_ORIGINS`.

## 1. Decisiones de dirección técnica

- Monorepositorio existente: https://github.com/KiritoHyrules/vigilant-tribble. `frontend/` conserva dependencias, diseño y convenciones. `backend/` independiente.
- Backend NestJS/TypeScript, Node.js 24 LTS, npm, PostgreSQL y TypeORM con migraciones versionadas; `synchronize: false`. Fijar versiones compatibles mediante lockfile. API REST `/api/v1`, OpenAPI, class-validator, Jest/Supertest, Playwright, Docker Compose, GitHub Actions. Un monolito modular, no microservicios.
- Desarrollo local con una BD PostgreSQL por persona. Cloud de validación después del primer incremento; proveedor y presupuesto no confirmados. No bloquear construcción por ello. Datos exclusivamente ficticios.
- Identidad local del MVP, credenciales de prueba distintas de las cuentas demo públicas, contraseñas con hash seguro, sesiones autenticadas revocables y expirables (cookie HttpOnly, SameSite, Secure bajo HTTPS; protección CSRF de escrituras y orígenes explícitos). No simular permisos en la API. SSO institucional pendiente y fuera del incremento.
- Reglas de negocio RN-D-001…022 y RN-P-001…010: preservar como baseline del proyecto por decisión del responsable; no revalidación normativa en esta etapa. No afirmar certificación legal. RF conservar intención y granularidad exigida; ambigüedades se registran y resuelven antes de implementar el fragmento afectado. RNF: reformular criterios técnicos no medibles sin eliminar las necesidades. Usar especificaciones UC-01…13 del capítulo 12 como referencia inicial, no la numeración discordante del diagrama global. No usar el modelo de datos ni las interfaces antiguas como baseline. No automatizar decisiones jurídicas, firma, notificación ni archivo.
- Validación estructural de documentos: qpdf ratificado como herramienta, condicionado a versión reproducible y fijada, compatibilidad Linux, pruebas con PDF ficticios y límites de recursos/concurrencia. El paquete de la distribución no se asume equivalente a la versión objetivo; la integración del binario en la imagen se coordina con I4 (BE-009b).
- Fuentes: informe académico compartido privadamente por el equipo, §§5, 11.1, 11.2 y 12; repositorio README, CONTRIBUTING y frontend/PRODUCT.md. No se han ejecutado las pruebas ni inspeccionado todos los archivos fuente; cada responsable extrae el contrato real de su área desde el clon local.

## 2. Responsables (no cargos permanentes)

| Persona | Dominio | Propiedad temporal | RF / UC |
|---|---|---|---|
| I1 (coordinador) | Datos compartidos, integración y luego seguimiento | compose, configuración de persistencia, migraciones y coordinación de contratos | RF-014, 015A, 027 / UC-08 |
| I2 | Fundamentos NestJS, identidad y autorización | bootstrap, auth, users, access | RF-020, 026; transversal |
| I3 | Expedientes y responsabilidades | cases, assignments, reassignments | RF-001–007, 025 / UC-01–04 |
| I4 | Ciclo documental | documents, versions, reviews, observations | RF-008–013 / UC-05–07 |
| I5 | Auditoría, intercambios y operación | audit, exchanges, operations | RF-016–019, 021–024 / UC-09–13 |

I1 aprueba cambios del esquema y de interfaces compartidas, no monopoliza su implementación. Cada dueño propone entidades/migraciones de su módulo y entrega tests. I2 no concentra toda la seguridad: cada operación de negocio invoca la política común con el recurso concreto. El coordinador también programa; los revisores se rotan y nadie aprueba su propio PR.

## 3. Reglas operativas desde el primer minuto

1. Clonar el repositorio (`git clone git@github.com:KiritoHyrules/vigilant-tribble.git` si SSH está configurado), `git switch main`, `git pull --ff-only`. Verificar `git status` limpio y anotar `git rev-parse HEAD`. Todos comienzan con el mismo commit. No borrar cambios ajenos.
2. En `frontend/`: `npm ci`, `npm run typecheck`, `npm run build`; ejecutar `npm run test:e2e -- --workers=1 --reporter=line` según README y requisitos de Chrome. Registrar fallos preexistentes sin arreglarlos fuera de la tarea. I1 registra baseline; los demás pueden inspeccionar sus vistas sin esperar toda la suite.
3. Kanban versionado: Backlog, Ready, In progress, Review y Done; los bloqueos se registran en el Issue con causa y responsable de desbloqueo. Una tarea activa por integrante, hasta cinco en ejecución. Revisión tiene prioridad sobre comenzar otro Issue. Crear rama desde main actualizado: `git switch -c feat/BE-xxx-descripcion`. Solo I2 inicializa NestJS. No usar `git push --force` ni modificar main directamente. PR pequeño, enlazado al Issue; aprobación ajena, CI y revisión de migraciones/contratos cuando aplique. Si alguna regla de protección no está disponible, aplicar manualmente.
4. Los cinco agentes reciben este documento, el informe local (no subir material privado al repo público), las instrucciones del repo y solo la tarjeta asignada. No cambian otros módulos, dependencias, reglas, diseño visual o datos comunes sin aprobación; no inventan campos/permisos. No ejecutar comandos destructivos ni exponer secretos. Cada agente entrega diff, comandos y resultados, supuestos y bloqueos. No declarar pruebas que no ejecutó.
5. Convenciones: timestamps de eventos en UTC y fechas civiles de plazos en America/Lima; IDs internos UUID (propuesta técnica), referencias externas distintas del PK; errores consistentes 400/401/403 o 404 según política de ocultación/409/500 sin filtración de datos; paginación explícita; DTOs separados de entidades; estado de negocio mediante operaciones explícitas, no PATCH genérico; decisiones y evidencia de cambios en una misma transacción local. No alterar historial para corregirlo.
6. Fuente única de migraciones: `backend/src/database/migrations/` (ruta propuesta, fijar en bootstrap). I1 serializa el orden y revisa colisiones. Un archivo de migración por cambio lógico, no editar migración aplicada. Sin tablas creadas manualmente en cloud; seed idempotente y solo demo; credenciales mediante env local no versionado. No usar SQLite para sustituir pruebas PostgreSQL.
7. Contrato API: cada operación se documenta con método, ruta, actor/atribución, payload, respuesta y errores; publicar OpenAPI desde código y comprobar compatibilidad. Antes de programar una interfaz compartida, acordar su tipo con consumidor. Nombres y endpoints siguientes son candidatos hasta contraste con el frontend.
8. Definition of Done (todas las tarjetas): criterio funcional probado, casos negativos cuando apliquen, build/typecheck/test exitosos, migración desde BD vacía y actualización cuando corresponda, documentación mínima actualizada, diff acotado, PR aprobado e integrado. No se considera Done por tener código generado.

## 4. Primera sesión (3 horas/persona): cinco tareas ejecutables inmediatamente

Las fichas de esta sección describen el alcance original; el estado vigente se consulta en el [Kanban operativo](#kanban-operativo).

Objetivo: acordar un contrato mínimo, tener NestJS arrancable y preparar pruebas/implementación sin colisiones. Estimaciones orientativas; 15 horas-persona brutas, no comprometer más de lo que pase los gates.

### BE-001 — I1 — Datos compartidos v0 (2–3 h; revisor I3)
**Done.** El [contrato ratificado](../contracts/data-foundation-v1.md) documenta el esquema, las restricciones compartidas y la evidencia de PostgreSQL aislado. Las dependencias de implementación restantes aparecen en la sección 5.

### BE-002 — I2 — Inicializar backend y CI (2–3 h; revisor I1)
**Done.** Integrado en [PR #20](https://github.com/KiritoHyrules/vigilant-tribble/pull/20) con CI verde; Issue cerrado. La ficha describe el alcance original: único responsable del scaffold. Crear NestJS dentro de `backend/`, sin inicializar Git anidado. Configurar TypeScript, scripts build/test/lint, `ConfigModule` con validación de variables, prefijo API, `/health`, OpenAPI y TypeORM con conexión por env; deshabilitar sincronización automática. Crear test de health, README y workflow de CI backend con PostgreSQL de prueba cuando corresponda. Definir `CurrentActor` (id y roles) y firma inicial de política de autorización con I3/I4/I5. Usar placeholders que fallen cerrados, nunca autenticación ficticia en endpoints protegidos. PR temprano del esqueleto para desbloquear a otros. **Aceptación:** `npm ci`, `npm run build`, tests y health ejecutados; backend separado; config documentada. **Desbloquea:** BE-006–011. Si falta tiempo, entregar scaffold/health primero y abrir tarjeta para CI/config restante.

### BE-003 — I3 — Contrato de expedientes/asignación (2–3 h; revisor I1)
**Ready.** Inspeccionar vistas, datos demo, tipos y handlers de expedientes y gestión de responsables del frontend vigente. Mapear operación a UC-01/02 y RF-001–005/025, después UC-03/04 y RF-006/007. Especificar campos requeridos, duplicidad, clasificación, incidencias, responsables por ámbito y acciones de asignación/reasignación. Definir contrato para incorporar, listar/consultar y asignar; enviar a I1 esquema y constraints; a I2 permisos y a I5 eventos. Preparar casos de prueba: duplicidad, clasificación ausente, asignación no autorizada, segundo intento de asignación. No crear otro scaffold ni tablas aisladas. **Aceptación:** contratos y pruebas especificadas con referencias a archivos reales y RF/RN; listo para implementar BE-007.

### BE-004 — I4 — Contrato ciclo documental (2–3 h; revisor I3)
**Ready.** Inspeccionar editor/documentos y revisiones del frontend, formatos y estructura de observaciones. Mapear UC-05/06/07 y RF-008–013. Especificar identidad de versión, concurrencia, contenido/almacenamiento, anclaje a sección/párrafo, ruta revisor→vocal o directa cuando aplique, observaciones y subsanación parcial; conservar hash y trazabilidad requerida por RF-012. Proponer entidades y restricciones al I1, permisos al I2 y eventos al I5. Preparar tests de versión inmutable, ruta obligatoria, no herencia y observación parcial. **Aceptación:** contrato y transiciones documentados sin modificar UI; incertidumbres de anclaje o formato identificadas; BE-009 desbloqueado cuando contratos comunes estén integrados.

### BE-005 — I1 (temporal) — Contrato auditoría y adaptadores (2–3 h; revisor I2)
**Done.** El [contrato integrado](../contracts/audit-exchange-operations-v1.md) define auditoría, el esquema aprobado y los límites del simulador y de mantenimiento. No incorpora una API institucional.

**Gate G1:** scaffold único integrado en main, BD local arrancable, contrato mínimo de identidad/expediente/auditoría aprobado y tareas específicas con archivos reales identificados. No hace falta que el modelo completo esté finalizado. Si no se supera, nadie genera una arquitectura alternativa: se resuelve el bloqueo concreto y los demás avanzan con tests, DTO y lógica pura de su dominio.

## 5. Segunda ola: primer incremento real

Cada tarjeta se subdivide si supera una sesión. Estimaciones de esfuerzo no son fechas de entrega. Los cinco comienzan por la tarjeta habilitada en su frente; no esperar a completar el modelo global.

| ID | Dueño | Depende de | Trabajo y criterio verificable |
|---|---|---|---|
| BE-006 | I1 + I2/I3 autores de entidades | G1 | Primera migración: usuarios/roles, expedientes y responsabilidad vigente e historial según contrato. Seed ficticio, FK, unicidad y pruebas de restricciones. BD vacía migra y arranca. |
| BE-007a | I2 | G1, BE-006 identidad | Login/logout/identidad actual; protección por defecto; hash de contraseña, sesión expirable y revocable, secretos en env, denegar 401/403. Tests de sesión válida, inválida, revocada y rol incorrecto. |
| BE-007b | I3 | G1, BE-006, política I2 | Incorporación y consulta autorizada de expediente, duplicidad e incidencia. Implementar servicio, DTO, controller, persistencia y tests de alcance por recurso. |
| BE-008 | I1 (temporal) | G1, esquema audit | Persistir eventos de negocio append-only mediante servicio común; misma transacción para mutación y evento de éxito. Test de rollback y lectura autorizada; consultas de auditoría registradas según RF-023. La cadena SHA-256/job diario queda como decisión RNF posterior, no como seguridad demostrada. |
| BE-009a | I4 | G1, IDs y FK aprobados | Crear proyecto y versión identificada, persistencia real, autor/fecha, control de concurrencia y contenido exacto. Tests de inmutabilidad tras envío y conflicto de edición. Puede desarrollar tests/lógica antes de integrar BD. |
| BE-010 | I1, apoyo I3/I2 | BE-007a/b, BE-008 | Walking skeleton: conectar acceso y consulta de un expediente del frontend a la API real, preservar UI, sustituir mock solo en ese recorrido, manejar carga/error. Test end-to-end y persistencia tras reinicio. |
| BE-011 | I3 | BE-007b, BE-008 | Asignación inicial, solicitud motivada y decisión transaccional. Tests: rechazo no cambia titular, aprobación conserva historial, doble decisión concurrente no cambia dos veces, actor no autorizado no muta. |
| BE-009b | I4 + apoyo liberado | BE-009a, BE-011, BE-008 | Someter versión, ruta revisor/vocal, aprobar/observar, nueva versión subsanada y trazabilidad granular. Cada acción con tests y conexión a pantalla correspondiente. |
| BE-012 | I5 | BE-008, BE-009b para salida ordinaria | Adaptador simulado y registro salida/intentos/idempotencia, derivación especial sin automatizar procedimiento. Fallo, ambigüedad, éxito confirmado y reintento con misma clave probados. |
| BE-013 | I1 + apoyo liberado | BE-007b, BE-011; BE-009b para pendientes documentales | Bandejas según alcance, filtros, fechas, cálculo temporal solo cuando datos/régimen suficientes, alertas sustentadas. Pruebas con calendario hábil, suspensiones/prórrogas y datos incompletos según RN; no inventar feriados/reglas. |
| BE-014 | I5 | BE-008 | Mantenimiento: iniciar/cerrar intervención, estado operativo visible, comprobación automatizada explícita de integridad/recuperación; no prometer certificación absoluta. |
| BE-015 | Todos | Flujos implementados | Integración frontend restante por módulo; pruebas positivas/negativas y regresión; documentar cobertura RF y operaciones todavía demo. |
| BE-016 | I1 + I2, todos revisan | G2 | Entorno cloud de validación cuando presupuesto/proveedor definidos; HTTPS, DB persistente privada, secretos, migraciones, seed demo, smoke test, backup/restauración verificada. No publicar datos reales. |

**Gate G2 (objetivo recomendado para el próximo avance):** autenticación y consulta de expediente reales, PostgreSQL con migraciones/seed, autorización positiva y negativa, evidencia de auditoría, y frontend conectado al menos en un recorrido. Mostrar qué módulos adicionales están listos; no presentar mocks como completados. Si el plazo es mayor, continuar BE-011/009b/012/013/014 según dependencias. No se conoce la fecha exacta ni el criterio oficial del avance: G2 es una propuesta de entrega, no una obligación confirmada.

## 6. Diseño de datos por incrementos: responsabilidad I1

El [contrato de fundamentos de datos v1](../contracts/data-foundation-v1.md) define las siete tablas aprobadas para BE-006. Las tablas de cuentas, incorporación, decisiones y auditoría pertenecen a sus respectivas tarjetas.

No diseñar a ciegas todo el ERD. Base candidata de conceptos (no tablas aprobadas): identidad/rol/sesión; expediente/referencia/clasificación/incidencia; asignación por ámbito/solicitud/decisión; proyecto/versiones/revisiones/observaciones/atenciones; eventos de plazos y calendario; intercambio/intento/derivación; eventos auditables y mantenimiento. Cada responsable aporta evidencia del frontend y RF/RN, I1 concilia y aprueba el esquema de cada incremento. La BD garantiza lo que puede garantizar declarativamente (PK, FK, UNIQUE, CHECK); el servicio verifica atribuciones, invariantes que cruzan relaciones y transiciones dentro de transacciones. Evitar duplicar estado derivable sin justificación. No usar cascadas de borrado sobre historial. Para responsabilidad vigente por ámbito evaluar restricción única parcial; para duplicidad de expediente, definir equivalencia institucional antes de imponer unicidad; para decisiones concurrentes, transacción y bloqueo o versión optimista. No imponer cardinalidad o campos sin evidencia.

Proceso por cambio: propuesta de entidad/relación → revisar consumidores y reglas → aprobar → autor del módulo genera migración → I1 revisa orden y compatibilidad → CI con PostgreSQL real → PR. Cada desarrollador aplica localmente migraciones aprobadas; staging se actualiza exclusivamente desde main. Los diagramas conceptual/lógico/físico son resultado del diseño acordado, no requisito para comenzar todos los módulos.

## 7. Coordinación y revisión diaria

Primeros 10 min: cada uno dice qué entregó, qué issue ejecutará y bloqueo específico. Al final de cada sesión: PR o evidencia verificable, estado y dependencia desbloqueada. Priorizar revisiones y dependencias comunes. Si I4 está sobrecargado, I2 o I3 toma una tarjeta de pruebas/versiones claramente separada una vez termine su dependencia; si I1 está bloqueado, otra persona revisa propuestas y él resuelve exclusivamente el contrato crítico. No crear tareas de documentación desconectadas del código. Reserva 20–25% de capacidad para revisión, integración y fallos como supuesto de planificación, no medición. Las horas adicionales del coordinador no son requisito del plan.

## 8. Instrucción común para el agente (pegar junto a la tarjeta)

> Actúa como desarrollador de TRASU. Lee este plan, CONTRIBUTING.md, README y los archivos reales del dominio asignado; usa el informe solo para RF, RN y UC detallados. No uses modelos de datos ni interfaces antiguas como baseline. Ejecuta exclusivamente la tarjeta que te entrego. Primero identifica archivos y dependencias, confirma el contrato compartido y muestra cambios previstos. Si existe bloqueo, registra el dato que falta y realiza la parte no bloqueada sin inventar reglas ni interfaces. No modifiques diseño visual, módulos ajenos, dependencias o migraciones ajenas sin aprobación. Usa el stack acordado, agrega pruebas positivas y negativas, ejecuta comprobaciones, inspecciona diff y reporta resultados reales, archivos, supuestos y pendientes. No hagas push a main ni publiques secretos. No marques tarea Done hasta cumplir sus criterios y revisión humana.

## 9. Evidencia para demostración

Desde clon limpio: arrancar PostgreSQL local, instalar dependencias, migrar/seed, arrancar backend/frontend, ejecutar pruebas. Mostrar acceso válido, inválido y consulta autorizada; intentar acceder fuera de ámbito y demostrar que se deniega; verificar datos tras reiniciar servidor; mostrar trazabilidad persistente. Si se completó asignación, demostrar solicitud, decisión e historial; si se completó documental, demostrar revisión y nueva versión sin perder la anterior. Documentar cada flujo no implementado como pendiente y distinguir interfaces institucionales simuladas de lógica real.

**Limitaciones y decisiones delegadas:** nombres de módulos/endpoints/entidades son propuestas de dirección técnica sujetas al contraste con el código real; la línea base del bootstrap está en [arquitectura](architecture.md). El presupuesto cloud y la fecha no están confirmados. Este documento ordena la construcción, no certifica que el sistema esté construido.
