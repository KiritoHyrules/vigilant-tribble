# BE-016 — Entorno de validación y despliegue (preparación Render)

Rama `feat/be-016-render` desde `c632adc`. Solo infraestructura y configuración
de despliegue; no toca módulos funcionales ni migraciones. No se aprovisionaron
recursos ni se publicaron secretos.

## Specs
- S1: un solo origen HTTPS sirviendo frontend compilado y API.
- S2: mantener el modelo de confianza actual (API en loopback, cookie `Secure`,
  `Origin` exacto + `X-TRASU-CSRF`, prueba de proxy con secreto compartido).
- S3: PostgreSQL 17 administrado con TLS, migraciones controladas, cuentas
  ficticias aprovisionadas de forma explícita, health check y respaldo
  restaurable.
- S4: costo S/0; no contratar servicios ni publicar secretos.

## Tasks
- T1 — S1/S2: imagen multietapa y nginx como único proceso público.
- T2 — S3: TLS de PostgreSQL, migraciones por tarea única, aprovisionamiento de
  cuentas, respaldo/restauración.
- T3 — S4: blueprint de Render sin base paga y documentación de gates.

## Log
- L1: La API escucha solo en `127.0.0.1`; el ingreso público queda en nginx, que
  reenvía a loopback y reemplaza `X-TRASU-Proxy-Proof`/`X-Forwarded-*` del
  cliente. No se agregó `trust proxy` global ni se relajó el guard.
- L2: `POSTGRES_SSL` se validó en `env.validation.ts` y se aplica en
  `database.options.ts`; `require` cifra sin validar cadena y `verify-full`
  valida con la CA del sistema o `POSTGRES_SSL_CA`.
- L3: El entrypoint rechaza `NODE_ENV` distinto de producción, secreto de proxy
  ausente o mal formado, `CORS_ORIGINS` sin HTTPS, `POSTGRES_SSL=disable` y
  `AUTH_ALLOW_LOCAL_HTTP=true`.
- L4: `provision-accounts` exige `NODE_ENV=production` y `TRASU_PROVISION=1`,
  crea el catálogo canónico de roles, rechaza roles desconocidos y logins
  existentes, y nunca imprime contraseñas.
- L5: Verificación local con imagen `trasu-prod:be016`, PostgreSQL 17 desechable
  con TLS propio, migraciones con `POSTGRES_SSL=require` y cuenta ficticia:
  `/health` 200 (`healthy`), `/` y ruta SPA 200, `/api/docs` 404, sesión anónima
  401, origen ajeno 403, sin CSRF 403, contraseña incorrecta 401, login con proof
  falso 204 (nginx lo reemplaza), cookie `HttpOnly; Secure; SameSite=Lax`,
  sesión autenticada 200, lista 200, logout 204 y sesión posterior 401.
- L6: Respaldo verificado con 98 objetos; restauración en base vacía con 16
  tablas. Los scripts exigen cliente PostgreSQL 17 y confirmación explícita.
- L7: Backend: `nest build`, lint y 30 pruebas unitarias en verde. El `tsc
  --noEmit` completo sigue reportando el error preexistente de
  `test/app.e2e-spec.ts` (TS1272), ajeno a esta rama.

## Gates antes del despliegue público
- BE-010 integrado y G2 acreditado sobre ese commit.
- Matriz de autorización ratificada por I2 antes de cuentas operativas.
- Límite de login resuelto en el edge o con IP de confianza.
- Respaldos programados y restauración probada en el entorno real.
- Migraciones de todos los módulos integradas y probadas desde base vacía.
- Origen definitivo en `CORS_ORIGINS`.
