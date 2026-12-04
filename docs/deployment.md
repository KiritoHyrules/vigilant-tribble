# Despliegue de TRASU (BE-016)

Estado: **preparado y verificado localmente, no desplegado**. Este documento describe el ingreso de producción, la imagen, las variables, las migraciones controladas, el aprovisionamiento de cuentas ficticias, el health check y el respaldo/restauración. No se aprovisionó ningún recurso ni se publicó ningún secreto.

## 1. Arquitectura del ingreso

Un solo servicio, un solo origen HTTPS:

```text
navegador
  │ HTTPS (certificado del proveedor)
  ▼
edge del proveedor (Render)  ── HTTP interno ──▶  contenedor
                                                   │
                                       nginx :PORT │ sirve /app/frontend/dist
                                                   │ y reenvía /api/ y /health
                                                   ▼
                                        127.0.0.1:3000  API NestJS
```

- La API sigue escuchando **solo en loopback** (`main.ts` no se modificó).
- nginx es el único proceso público y reescribe las cabeceras del cliente:
  `X-Forwarded-Proto: https`, `X-Forwarded-For: $remote_addr` y
  `X-TRASU-Proxy-Proof: <secreto>`.
- El backend solo emite cookie `Secure` si el par es loopback **y** el proof
  coincide en tiempo constante. Un cliente no puede falsificarlo: nginx
  reemplaza cualquier `X-TRASU-Proxy-Proof` entrante (verificado).
- El modelo de confianza no se relajó: no se agregó `trust proxy` global, no se
  aceptan cabeceras reenviadas arbitrarias y `AUTH_ALLOW_LOCAL_HTTP` sigue
  prohibido en producción.
- Cadena de confianza explícita: nginx confía en que el tráfico que llega a su
  puerto proviene del edge del proveedor; el backend confía solo en el nginx
  local. El salto edge → contenedor es HTTP dentro de la red del proveedor; el
  salto navegador → edge es TLS.

Frontend y API comparten origen, por lo que no se usa CORS entre sitios. Aun
así `CORS_ORIGINS` debe contener el origen público exacto porque el guard CSRF
compara `Origin` contra esa lista en toda escritura.

## 2. Imagen

`Dockerfile` en la raíz, dos etapas:

1. `build`: `npm ci` de backend y frontend, `npm run build` de ambos y
   `npm prune --omit=dev` para el backend.
2. `runtime`: `node:24-bookworm-slim` + `nginx-light`; copia `backend/dist`,
   dependencias de producción, `frontend/dist` y `deploy/`.

Decisión: **una sola imagen y un solo origen**. Se descartó separar frontend y
API en dos servicios porque las cookies de sesión `SameSite=Lax` y el guard de
`Origin` exigen el mismo origen.

El contenedor corre como usuario `node`, nginx escucha en `$PORT` (Render lo
inyecta) y la API en `TRASU_API_PORT` (3000 por defecto).

```sh
docker build -t trasu:prod .
```

## 3. Variables de entorno

Nombres en `deploy/env.production.example`; nunca se versionan valores.

| Variable | Obligatoria | Nota |
|---|---|---|
| `NODE_ENV` | Sí | `production`. |
| `POSTGRES_HOST` / `POSTGRES_PORT` | Sí | PostgreSQL 17 administrado. |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | Sí | Secreto. |
| `POSTGRES_SSL` | Sí | `require` o `verify-full`; `disable` se rechaza al arrancar. |
| `POSTGRES_SSL_CA` | No | PEM para `verify-full`; acepta `\n` literal. |
| `CORS_ORIGINS` | Sí | Origen HTTPS exacto, sin barra final. |
| `AUTH_LOOPBACK_PROXY_SECRET` | Sí | 43 caracteres base64url, uno por entorno. |
| `AUTH_ALLOW_LOCAL_HTTP` | No | Debe ser `false`. |
| `OPERATIONS_OPERATOR_IDS` / `AUDIT_READER_IDS` | No | Vacías hasta ratificar la matriz. |
| `PORT` | Inyectada | Puerto público de nginx. |
| `TRASU_API_PORT` | No | Puerto loopback de la API (3000). |
| `TRASU_RUN_MIGRATIONS_ON_START` | No | `0` por defecto; ver §5. |

Generar el secreto del proxy:

```sh
openssl rand -base64 32 | tr '+/' '-_' | tr -d '='
```

`backend/src/config/env.validation.ts` valida `POSTGRES_SSL`/`POSTGRES_SSL_CA`
y `backend/src/database/database.options.ts` aplica TLS al cliente `pg`.

## 4. Render (ruta de costo S/0)

`render.yaml` declara **solo** el servicio web Docker, sin base de datos de
Render (su PostgreSQL administrado es un recurso pago). La ruta sin costo usa
un PostgreSQL 17 administrado externo con plan gratuito (por ejemplo Neon) y
las variables `POSTGRES_*` como secretos.

Pasos:

1. Crear el PostgreSQL 17 externo y copiar host, puerto, base, usuario,
   contraseña y modo TLS.
2. Crear el Blueprint desde `render.yaml` (`autoDeploy: false`).
3. Cargar los secretos en el panel; `CORS_ORIGINS` debe ser exactamente el
   origen público final, por ejemplo `https://trasu.onrender.com`.
4. Ejecutar las migraciones como tarea única (§5).
5. Aprovisionar cuentas ficticias (§6).
6. Verificar `/health` y el recorrido de acceso real.
7. Activar despliegues solo después de los gates de §10.

Advertencias del plan gratuito: el servicio se suspende por inactividad (el
primer acceso tarda en reactivarse), tiene poca memoria y no ofrece
despliegues sin caída. La base externa gratuita puede tener límites de
conexiones y de almacenamiento. Si se contrata Render PostgreSQL, hay que
declararlo explícitamente y el objetivo S/0 deja de cumplirse.

## 5. Migraciones controladas

La imagen no migra sola. `synchronize` y `migrationsRun` siguen en `false`.

```sh
# tarea única dentro del servicio (Render Shell o job con la misma imagen)
/app/deploy/migrate.sh show
/app/deploy/migrate.sh run
```

Reglas:

- Una sola instancia o tarea ejecuta migraciones; nunca en paralelo con el
  arranque de otra instancia.
- `TRASU_RUN_MIGRATIONS_ON_START=1` existe para entornos de un solo proceso,
  pero no es el camino recomendado en producción.
- No se editan migraciones ya integradas. BE-009a conserva `1795930000000`; las
  reservas de BE-014, casos e I3 se resuelven antes de integrar (ver
  `docs/engineering-plan.md`).
- Toda integración se prueba desde una base vacía con las migraciones de
  `main` en orden.

## 6. Cuentas ficticias

```sh
node /app/backend/dist/database/seeds/provision-accounts.js /ruta/accounts.json
```

Formato del archivo (nunca se versiona, contiene contraseñas):

```json
{
  "accounts": [
    {
      "login": "analista.ficticio",
      "displayName": "Analista ficticio",
      "password": "una-contraseña-de-al-menos-15-caracteres",
      "role": "analyst"
    }
  ]
}
```

- Exige `NODE_ENV=production` y `TRASU_PROVISION=1` de forma explícita.
- Crea el catálogo canónico de roles (`roleLabels`) y rechaza roles fuera de
  ese catálogo.
- Aborta sin cambios si un login ya existe; no hay `ON CONFLICT` silencioso.
- Nunca imprime contraseñas ni hashes.
- La asignación de roles sigue sujeta a la matriz de autorización: I2 debe
  ratificarla antes de crear cuentas reales. Este script no inventa permisos.

## 7. Health check

`GET /health` responde `200 {"status":"ok","database":"up"}` con PostgreSQL
disponible y `503` si la API perdió la conexión. nginx lo reenvía al backend;
Render lo usa como `healthCheckPath`. La imagen además define un `HEALTHCHECK`
interno contra `127.0.0.1:$TRASU_API_PORT`.

## 8. Respaldo y restauración

Los scripts `deploy/backup.sh` y `deploy/restore.sh` requieren `pg_dump` y
`pg_restore` **17 o superior** en el host operador (la imagen no incluye el
cliente para no arrastrar una versión menor a la del servidor).

```sh
POSTGRES_HOST=... POSTGRES_PORT=... POSTGRES_DB=... \
POSTGRES_USER=... POSTGRES_PASSWORD=... PGSSLMODE=require \
  ./deploy/backup.sh /ruta/respaldos

TRASU_RESTORE_CONFIRM=restore-into-scratch POSTGRES_HOST=... ... \
  ./deploy/restore.sh /ruta/respaldos/trasu-<fecha>.dump trasu_scratch
```

El respaldo escribe un archivo custom, su listado y su SHA-256. La restauración
se niega a correr contra `POSTGRES_DB`, exige una confirmación explícita y
verifica que la base destino tenga al menos 14 tablas.

Drill verificado localmente: respaldo con 98 objetos y restauración en una base
vacía con 16 tablas.

Pendiente operativo: programar respaldos (Render Cron Job o el planificador del
proveedor de base) y probar una restauración al menos una vez por incremento.
Hoy no hay respaldos automáticos ni retención definidos.

## 9. Evidencia local (2026-12-04)

Imagen `trasu-prod:be016` construida desde la raíz. PostgreSQL 17 desechable con
TLS propio en loopback, migraciones aplicadas con `POSTGRES_SSL=require`,
cuenta ficticia aprovisionada y contenedor con `NODE_ENV=production`.

| Comprobación | Resultado |
|---|---|
| `/health` a través de nginx | `200 {"status":"ok","database":"up"}`, contenedor `healthy` |
| `/` y ruta SPA | `200 text/html` |
| `/api/docs` | `404` (OpenAPI desactivado) |
| Sesión anónima | `401` |
| Login con origen ajeno | `403` |
| Login sin `X-TRASU-CSRF` | `403` |
| Login con contraseña incorrecta | `401` |
| Login con proof falso del cliente | `204` (nginx reemplaza la cabecera) |
| Cookie | `HttpOnly; Secure; SameSite=Lax; Max-Age=28800` |
| Sesión autenticada | `200 {"id":...,"roles":["analyst"]}` |
| Lista de expedientes | `200 {"data":[],"total":0,...}` |
| Logout | `204` y la sesión pasa a `401` |
| Arranque sin secreto / origen HTTP / SSL desactivado / HTTP local | rechazado con mensaje y sin imprimir secretos |
| Respaldo y restauración | 98 objetos; 16 tablas restauradas |

Pruebas de backend en la rama: 30 unitarias en verde, `nest build` y lint sin
errores.

## 10. Gates antes del despliegue público

1. **BE-010 integrado**: la ruta real `/?access=real` debe estar en `main` y G2
   acreditado sobre ese commit.
2. **Matriz de autorización ratificada** (I2): sin ella no se crean cuentas con
   roles operativos ni se habilitan escrituras.
3. **Límite de intentos**: detrás del proxy, `LoginAdmission` agrupa por socket
   loopback y todos los clientes comparten el mismo cupo. Antes de abrir al
   público hace falta limitar en el edge o resolver la IP de confianza en el
   backend. Es un riesgo aceptado solo para pruebas cerradas.
4. **Respaldos programados y restauración probada** en el entorno real.
5. **Origen definitivo** cargado en `CORS_ORIGINS` y en `render.yaml`; sin él
   toda escritura devuelve `403`.
6. **Migraciones integradas** de todos los módulos y probadas desde base vacía.
7. **Secretos** cargados en el panel, nunca en Git; rotación documentada.

## 11. Rollback

- La imagen es inmutable: volver a la imagen anterior desde el panel.
- Las migraciones no se revierten a ciegas; usar `migrate.sh revert` solo si la
  migración lo soporta y hay respaldo verificado.
- Si cambia el origen público, actualizar `CORS_ORIGINS` antes de reiniciar.

## 12. Fuera de alcance

Este cambio no provisiona recursos, no publica secretos, no modifica módulos
funcionales ni migraciones, no define la matriz de permisos y no reemplaza la
revisión de seguridad. Tampoco agrega almacenamiento de objetos: los documentos
de BE-009a viven en PostgreSQL y quedan cubiertos por el respaldo lógico.
