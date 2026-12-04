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
  `X-Forwarded-Proto: https`, `X-Forwarded-For` y `X-TRASU-Client-IP` con la
  dirección de `CF-Connecting-IP`, y `X-TRASU-Proxy-Proof: <secreto>`.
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

Servicio `vigilant-tribble`, repositorio `KiritoHyrules/vigilant-tribble`,
rama `main`, región Virginia (US East), runtime Docker y plan `free`
(0.1 CPU, 512 MB). Directorio raíz del repositorio (`rootDir` omitido),
Dockerfile `./Dockerfile`, contexto `.`, health check `/health` y despliegues
automáticos desactivados (`autoDeployTrigger: 'off'`). Ver la
[especificación oficial de Blueprint](https://render.com/docs/blueprint-spec).

**Elegimos Neon Free, PostgreSQL 17, AWS N. Virginia (`aws-us-east-1`).**
La base queda fuera del ciclo de vida del contenedor y sin el vencimiento fijo
de 30 días de Render Postgres Free. Esto permite ensayar antes de la
demostración sin depender de una fecha de exposición aún no confirmada.

| Criterio | Render Postgres Free | Neon Free |
|---|---|---|
| PostgreSQL y almacenamiento | 17 seleccionable; 1 GB fijo. | 17 seleccionable; 1 GB por proyecto. |
| Conexiones | Hasta 100 simultáneas; sin pool administrado en Free. | 112 directas a 0.25 CU, 105 disponibles a la aplicación; pool transaccional de hasta 10 000 clientes, no 10 000 conexiones de servidor. Para esta demo usar conexión directa. |
| Persistencia y expiración | Independiente del servicio web; inaccesible al día 30 sin pagar, se elimina 14 días después. | El cómputo se suspende tras 5 minutos inactivo; los datos persisten. El plan no documenta una expiración fija de 30 días. |
| TLS y latencia | En la misma región puede usar red privada; TLS interno con certificado autofirmado. | Conexión externa con TLS y verificación de servidor; misma zona geográfica, no la misma red privada. Medir latencia en frío y en caliente antes de la demo. |
| Backups y costo | Sin backups administrados en Free; exportación lógica propia antes de vencer. S/0 dentro de cuotas. | Restauración instantánea de hasta 6 h, limitada a 1 GB de cambios; mantener dumps propios. S/0 dentro de cuotas Free (100 CU-h y 5 GB de transferencia pública por proyecto/mes). |

Fuentes: [Render Free](https://render.com/docs/free),
[conexiones Render](https://render.com/docs/postgresql-creating-connecting),
[planes Neon](https://neon.com/docs/introduction/plans),
[regiones Neon](https://neon.com/docs/introduction/regions),
[pool Neon](https://neon.com/docs/connect/connection-pooling) y
[TLS Neon](https://neon.com/docs/connect/connect-securely).

Preparar primero en local. La preparación aislada de recursos externos exige
autorización separada; no aplicar el Blueprint público hasta cumplir los gates
de §10 que sean verificables antes del lanzamiento y obtener autorización
expresa. Tras el primer arranque autorizado, ejecutar el smoke de HTTPS,
`/health`, login, lectura y logout antes de la demostración. Render Free
suspende el servicio web tras 15 minutos inactivo y no garantiza despliegues
sin interrupción;
ensayar el primer acceso y vigilar cuotas y transferencia saliente hacia Neon.
Para mantener S/0, usar un espacio Free sin método de pago y aceptar suspensiones
o builds bloqueados al agotar las cuotas, no habilitar sobreconsumo.
Cuando se autorice, cargar los secretos en el panel, mantener
`POSTGRES_SSL=verify-full` y fijar `CORS_ORIGINS` al origen HTTPS real mostrado
por Render (sin barra final). No almacenar dumps ni estado en el disco efímero
del servicio web.

## 5. Migraciones controladas

La imagen no migra sola. `synchronize` y `migrationsRun` siguen en `false`.

Desde Windows, seguir primero el [procedimiento PowerShell para Neon](deployment-windows.md).
Separa la comprobación de solo lectura de las operaciones que requieren autorización.

```sh
# Una ejecución desde el equipo operador, con la imagen del commit a desplegar.
# El archivo de variables queda fuera del repositorio y del contexto Docker.
docker run --rm --env-file "$TRASU_DB_ENV" \
  --entrypoint /app/deploy/migrate.sh trasu:prod show
docker run --rm --env-file "$TRASU_DB_ENV" \
  --entrypoint /app/deploy/migrate.sh trasu:prod run
```

Reglas:

- Usar el endpoint directo de Neon y `POSTGRES_SSL=verify-full`. Una sola
  persona ejecuta las migraciones antes del despliegue manual, sin Render Shell,
  one-off job ni pre-deploy. Revisar primero el respaldo y la compatibilidad con
  la versión que aún esté sirviendo tráfico.
- `TRASU_RUN_MIGRATIONS_ON_START=1` existe para entornos de un solo proceso,
  pero no es el camino recomendado en producción.
- No se editan migraciones ya integradas. BE-009a conserva `1795930000000`; las
  reservas de BE-014, casos e I3 se resuelven antes de integrar (ver
  `docs/engineering-plan.md`).
- Toda integración se prueba desde una base vacía con las migraciones de
  `main` en orden.

## 6. Cuentas ficticias

```sh
docker run --rm --env-file "$TRASU_DB_ENV" -e TRASU_PROVISION=1 \
  --mount "type=bind,src=$TRASU_ACCOUNTS_FILE,dst=/run/trasu/accounts.json,readonly" \
  --entrypoint node trasu:prod \
  /app/backend/dist/database/seeds/provision-accounts.js /run/trasu/accounts.json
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
  El archivo de cuentas debe ser UTF-8 sin BOM, local y fuera del repositorio.
  No configurar `TRASU_PROVISION` ni subir ese archivo al servicio web.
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
POSTGRES_USER=... POSTGRES_PASSWORD=... PGSSLMODE=verify-full PGSSLROOTCERT=... \
  ./deploy/backup.sh /ruta/respaldos

TRASU_RESTORE_CONFIRM=restore-into-scratch PGSSLMODE=verify-full PGSSLROOTCERT=... \
  POSTGRES_HOST=... POSTGRES_PORT=... POSTGRES_DB=... POSTGRES_USER=... POSTGRES_PASSWORD=... \
  ./deploy/restore.sh /ruta/respaldos/trasu-<fecha>.dump trasu_scratch
```

El respaldo escribe un archivo custom, su listado y su SHA-256. La restauración
se niega a correr contra `POSTGRES_DB`, exige una confirmación explícita y
verifica que la base destino tenga al menos 14 tablas.

Drill verificado localmente: respaldo con 98 objetos y restauración en una base
vacía con 16 tablas.

Operación S/0: ejecutar el respaldo desde un equipo operador antes de cada
migración y de la demostración; conservarlo fuera de Git con acceso restringido
y probar la restauración en una base desechable. Para Neon usar conexión
directa y `PGSSLMODE=verify-full`; `PGSSLROOTCERT` apunta al bundle de CA de
confianza en el equipo operador. Repetir la restauración de prueba al menos una
vez por incremento. No se requiere un
Render Cron Job. La política de retención y la automatización siguen pendientes.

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

**Revalidación tras integrar `main` (`01e4791`):** la imagen multietapa
compiló el frontend con la entrada de G2 y el backend. En Docker local,
con `--cpus 0.1 --memory 512m`, aplicó las cinco migraciones compiladas
contra PostgreSQL 17 desechable con `POSTGRES_SSL=verify-full` y una CA de
prueba. `/health` alcanzó `200` en 11.2 s y `/?access=real` respondió `200`.
El muestreo puntual posterior observó **54.97 MiB / 512 MiB**, sin OOM.
No es una medición de pico ni una prueba de carga, login o TLS del edge de Render.

**Prueba acotada de ingreso y memoria, misma imagen:** en Docker local, con
0.1 CPU y 512 MiB y PostgreSQL 17 desechable con TLS verificado, `/health`
respondió en 10.7 s. El endpoint de login devolvió `403` tanto con origen
ajeno como sin CSRF. Con origen y CSRF válidos, 12 intentos ficticios desde
un mismo cliente devolvieron `401`; el siguiente devolvió `429` (25.2 s
para la secuencia). El pico del cgroup fue **115 785 728 bytes (110.4 MiB)**,
la muestra posterior fue **58.27 MiB** y no hubo OOM. Esto no prueba
aislamiento entre clientes, carga concurrente sostenida ni TLS del edge.
No usar `X-Forwarded-For`, `X-Real-IP` ni `Rndr-Id` como clave por cliente:
Cloudflare agrega direcciones a la cadena que envía el cliente, así que su
primera entrada es falsificable. La vista previa usa `CF-Connecting-IP`, que
Cloudflare escribe en el borde y rechaza si el cliente intenta imponerla
(error 1000; comprobado en el servicio operativo).

**Criterio de integración del límite:** confirmar qué cabecera escribe el borde,
qué origen autentica ese salto y si existe una ruta alternativa al servicio que
no pase por ese salto. La vista previa cumple el camino público: `CF-Connecting-IP`
lo escribe Cloudflare y una petición que intente imponerlo recibe `403`; una
`X-Forwarded-For` falsa no cambia la cuota. La red privada de Render no pasa por
Cloudflare y podría imponer la cabecera; este servicio no recibe llamadas de
otros servicios del workspace. Si se agrega otro servicio, reevaluar el límite
o conservar el cupo compartido. No usar una cookie renovable, el nombre de login
ni una cadena de IP declarada por el cliente como sustituto de identidad de red.
El ensayo de aceptación debe saturar la cuota de un cliente y dejar que otro
cliente real inicie sesión, además de demostrar que cambiar cabeceras no cambia
la cuota asignada. Ese ensayo en el edge sigue bloqueando el lanzamiento.

**Ensayo sostenido local, 0.1 CPU / 512 MiB:** 78 ciclos secuenciales de
`/health` y `/?access=real` en 65.8 s, todos `200`; `/health` tardó como
máximo 370 ms. Pico cgroup: **116 088 832 bytes (110.7 MiB)**; muestra al
final 59.73 MiB, sin OOM. Tras agotar la cuota, enviar valores sintéticos
en `X-Forwarded-For`, `X-Real-IP`, `True-Client-IP` y `X-TRASU-Proxy-Proof`
no cambió el `429`. Esta prueba cubre el proxy local y carga funcional
acotada, no autenticación concurrente sostenida ni el salto público de Render.
Un `pg_dump` local se inventarió y se restauró en otra base desechable;
las cinco entradas del ledger coincidieron. Un segundo ensayo local añadió
un participante, una cuenta, un expediente y su referencia ficticios: la
restauración a la base desechable conservó las cuatro filas completas y el
ledger; el checksum del archivo y los datos de origen no cambiaron. No se
ha respaldado Neon ni activado el calendario operativo.

## 10. Gates antes del despliegue público

1. **BE-010 integrado**: la ruta real `/?access=real` debe estar en `main` y G2
   acreditado sobre ese commit.
2. **Matriz de autorización ratificada** (I2): sin ella no se crean cuentas con
   roles operativos ni se habilitan escrituras.
3. **Límite de intentos**: detrás del proxy, `LoginAdmission` agrupa por socket
   loopback y todos los clientes comparten el mismo cupo. Antes de abrir al
   público hace falta limitar en el edge o resolver la IP de confianza en el
   backend. Es un riesgo aceptado solo para pruebas cerradas.
4. **Respaldo periódico operativo y restauración probada.** Programar en un
   equipo operador sin costo, con responsable, retención y verificación de
   fallos documentados. Si se autoriza preparar la base externa, repetir el
   ensayo aislado con el proveedor antes del lanzamiento.
5. **Origen definitivo** cargado en `CORS_ORIGINS` antes de habilitar el acceso; sin él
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
