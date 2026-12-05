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
- T4 — S1–S4, inline: configuración definitiva de Virginia y operación sin
  Shell ni jobs pagados, verificada estructuralmente; nube no verificada.
- T5 — S3/S4, inline: procedimiento PowerShell para el Neon existente, inventario y respaldo local; ejecución en Neon no autorizada.
- T6 — S1–S4, inline: vista previa G2 cerrada en `feat/g2-render-preview`, cinco migraciones, identidad y expedientes ficticios en base independiente. Riesgo 2 (exposición y acceso).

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
- L8: “Nombre del servicio: vigilant-tribble.” “Región: Virginia (US East).”
  “Auto-Deploy: desactivado inicialmente.” El esquema oficial de Render
  aceptó el Blueprint; la validación es estructural, sin invocar Render.
  Se eligió Neon Free en Virginia por la persistencia más allá del límite
  fijo de 30 días de Render Postgres Free. El operador usa la imagen desde
  su equipo y TLS verificado, no Shell, pre-deploy o jobs de Render.
- L9: La verificación independiente detectó gates circulares y dos ejemplos
  de backup/restore que no exigían TLS verificado. Se corrigieron ambos; la
  repetición focalizada pasó 2/2. G2 ya está acreditado en `8146861`.
  Falta validar arranque, memoria y tiempos bajo 0.1 CPU/512 MB, TLS
  de extremo a extremo, limitación de login y la operación real autorizada.
- L10: Conciliado con `main` (`af7c8e0`) en `01e4791`. El build de ambas
  aplicaciones pasó en la imagen. Con 0.1 CPU y 512 MiB, el contenedor aplicó
  las cinco migraciones compiladas con TLS verificado a una base desechable;
  `/health` dio 200 en 11.2 s, `/?access=real` dio 200 y Docker observó
  54.97 MiB sin OOM. Es un smoke de arranque, no un pico bajo carga.

- L11: El operador confirmó que ya existe su proyecto Neon Free en N. Virginia.
  Se añadió `docs/deployment-windows.md` con verificación de PostgreSQL 17 y
  TLS, inventario, migración, cuentas ficticias y respaldo verificable desde
  Windows, con variables privadas fuera del repositorio. El parser de
  PowerShell aceptó los cinco bloques. No se usaron credenciales ni se ejecutó
  ningún comando contra Neon. Sigue pendiente confirmar la versión allí.
- L12: Prueba local en la imagen `sha256:e10665cede9e0b2792420c75421f22adca8be4ceca357f76e980f50b6d5969de`
  con 0.1 CPU/512 MiB. PostgreSQL 17 desechable: cinco migraciones con
  `verify-full`. Health 200 en 10.7 s, origen ajeno y CSRF ausente 403,
  12 login inválidos 401 y el siguiente 429 en 25.2 s. Pico cgroup
  115785728 bytes, muestra posterior 58.27 MiB, sin OOM. La cuota por
  cliente detrás de Render y las pruebas sostenidas siguen pendientes.
- L13: El operador confirmó `vigilant-tribble` / `production` / `trasu`
  (PostgreSQL 17.12); el proyecto previo PostgreSQL 18 queda excluido.
  Windows PowerShell 5.1.26100.9818: cinco bloques pasan el parser; con
  Docker simulado, acepta conexión directa PG17, rechaza pooled y PG18, y
  restaura la variable temporal de contraseña incluso al fallar. Sin acceso
  a Neon. Se documentaron calendario y retención sin borrado automatizado.
  No se encontró garantía de origen y sobrescritura de IP en Render Free;
  no se implementó una identidad de red a partir de cabeceras no confiables.
- L14: La misma imagen local soportó 78 ciclos health+SPA en 65.8 s; health
  máximo 370 ms, pico cgroup 116088832 bytes, sin OOM. Las cuatro cabeceras
  sintéticas no cambiaron el 429 tras agotar la cuota. `pg_dump`, inventario
  y restauración en otra base desechable conservaron el ledger de cinco
  entradas. No se probó tráfico concurrente sostenido de autenticación,
  el edge de Render ni restauración de datos del proyecto definitivo.
- L15: En la verificación cloud de solo lectura autorizada, el cliente
  Docker PostgreSQL 17.12 no tenía un bundle de CA. Al montar las raíces
  confiables de Windows en modo de solo lectura y mantener `verify-full`,
  el intento alcanzó autenticación, pero el servidor rechazó las credenciales.
  No se ejecutó SQL ni se confirmó la versión remotamente en esta sesión.
  Se actualizó la guía para no depender del bundle de la imagen y para
  ejecutar la comprobación dentro de una transacción explícita de solo lectura.
- L16: Corregido por el operador el valor privado con parámetros de URL
  anexados, una única verificación directa pasó con TLS `verify-full` y
  channel binding requerido. `server_version_num=170012`, base `trasu`,
  `session_user=current_user=trasu_owner`, `SELECT 1` exitoso y
  `transaction_read_only=on`; se cerró la transacción con `ROLLBACK`.
  Ninguna escritura, migración ni cuenta en Neon.
- L17: Ensayo adicional solo de restauración en PostgreSQL 17 desechable.
  `pg_dump`, inventario, SHA-256 y `pg_restore --single-transaction` pasaron.
  Se compararon el ledger de cinco entradas y las cuatro filas completas
  vinculadas de participante, cuenta, expediente y referencia ficticios;
  coincidieron exactamente y el origen conservó el mismo estado.
  No se repitió la prueba de carga ni se usó Neon para el ensayo.

- L18: “Prepara el camino mínimo seguro para este despliegue incremental:” y
  “No ejecutes migraciones cloud ni publiques el servicio sin mi autorización.”
  La vista previa parte de `6eeefff` más `main` (`e582c8c`, solo contrato y Kanban).
  No se incorpora la rama activa de expedientes ni el ciclo documental.
  El contenedor falla cerrado si falta el secret file de nginx, si el destino
  no es `trasu_g2_validation`, si TLS no es `verify-full` o si se pidió
  migrar al arrancar. `/health` es la única excepción de acceso.
- L19: Verificación local de la vista previa cerrada con la imagen
  `sha256:5d82cdda8d53` construida desde este árbol y PostgreSQL 17.12
  desechable con TLS `verify-full` y CA propia. Las cinco migraciones se
  aplicaron desde una base vacía, se aprovisionó `g2-preview-analyst` y el SQL
  ficticio creó los dos expedientes. Sin credencial de nginx, `/health` dio 200
  y `/`, un asset y `/api/v1/cases` dieron 401; con la credencial correcta `/`
  dio 200, un asset inexistente 404 y la API sin sesión 401; una contraseña
  incorrecta dio 401. El login devolvió 204 con cookie `HttpOnly; Secure;
  SameSite=Lax`, la sesión `analyst` 200, el listado `total=1` solo con
  `G2-PREVIEW-VISIBLE`, su detalle 200, el expediente oculto 404, sin sesión
  401 y el logout 204 seguido de 401. El entrypoint falló cerrado en los cinco
  casos negativos (archivo ausente, archivo inválido, base distinta, migración
  al arrancar y TLS sin verificar) y `nginx -t` aceptó la configuración
  renderizada. No se usó Neon, Render ni datos reales; contenedores e imagen
  desechable se eliminaron. No se probó el edge de Render ni carga sostenida.
- L20: Incremento de exposición abierta autorizado. Se retiró la autenticación
  Basic de nginx y la dependencia del Secret File `g2.htpasswd`; la raíz sirve
  el login real y la demostración simulada queda en `?access=demo`. Se fusionó
  el commit `132b0e0` de Delia (PR #41) sin reescribirlo: el límite de login usa
  `X-TRASU-Client-IP` solo con la prueba `X-TRASU-Proxy-Proof`. Nginx toma la
  primera IP de `X-Forwarded-For` (Render fija allí el cliente real) y la firma;
  sin cabecera cae al par de socket y el API falla cerrado. Verificación local
  contra `trasu_g2_validation` en Neon con la imagen
  `sha256:9e8a562731c5c06b5e70de6b5d58729fc099912a07ee70626a5edaa76c53ab66`:
  `/health` 200, `/` 200 con login, `/api/v1/cases` y `/api/v1/auth/session`
  401 sin cookie; login 204, sesión `analyst`, listado `total=1` solo con
  `G2-PREVIEW-VISIBLE`, detalle visible 200, oculto 404, logout 204 y 401
  después; la corrida agregó 4 eventos de auditoría. Con `X-Forwarded-For`
  distinto por cliente, 12 intentos fallidos dieron 429 y otro cliente obtuvo
  401 independiente, lo que prueba la clave por cliente. Los siete guards del
  entrypoint (base, migración al arrancar, TLS, secreto de proxy, longitud,
  CORS y HTTP local) fallan cerrado y `nginx -t` acepta la configuración.
  Backend: lint, build, 42 unitarias y 48 e2e en PostgreSQL 17 desechable;
  frontend: typecheck y build. No se desplegó en Render ni se migró Neon en
  este incremento.
- L21: Corrección de la fuente de identidad del cliente; reemplaza la premisa de
  L20. La documentación de Render advierte que Cloudflare agrega direcciones a
  un `X-Forwarded-For` que el cliente puede preparar, así que su primera
  entrada es falsificable. Se cambió `deploy/nginx.conf.template` para tomar
  `CF-Connecting-IP`: una sola dirección que Cloudflare escribe en el borde y
  rechaza si el cliente intenta imponerla. El `map` acepta solo una dirección;
  si falta o trae una lista, envía vacío y el API falla cerrado al cupo
  compartido. La implementación de Delia (`loginPeer`) no se modificó: ya valida
  `isIP` y falla cerrado. Comprobación en el servicio operativo: una petición
  con `CF-Connecting-IP: 203.0.113.99` devolvió `403` (error 1000 de
  Cloudflare) y una con `X-Forwarded-For: 198.51.100.77` devolvió `200`, lo que
  confirma que el borde rechaza la cabecera de identidad impuesta y deja pasar
  la cadena falsificable. Imagen local
  `sha256:a85e12468b676cc012333b93926ba2d090e4a504f931372a4bcbe576a85bfac5`
  con `nginx -t` correcto: smoke funcional igual a L20 (`/health` 200, `/` 200,
  `?access=demo` 200, `/api/v1/cases` 401 sin cookie, login 204, `total=1`,
  visible 200, oculto 404, logout 204 y 401 después) y pruebas anti-suplantación:
  (A) 12 intentos fallidos con el mismo `CF-Connecting-IP` y 12
  `X-Forwarded-For` distintos dieron `429` en el intento 13, y otro
  `CF-Connecting-IP` obtuvo `401` independiente; (B) sin `CF-Connecting-IP` y
  con `X-Forwarded-For` variable, el intento 13 dio `429` (cupo compartido);
  (C) un `CF-Connecting-IP` con lista separada por comas cayó en el mismo cupo
  compartido. El tráfico por la red privada de Render no pasa por Cloudflare y
  podría imponer la cabecera; este servicio no recibe llamadas de otros
  servicios del workspace. Basic Auth sigue activo en el servicio operativo y
  no se desplegó este candidato.
- L22: Corrección de la secuencia de despliegue; reemplaza la premisa de L20/L21
  de retirar Basic Auth antes de verificar el borde. El candidato con la raíz
  abierta se conserva como etapa 2, no se despliega todavía. Se restauraron en
  `deploy/nginx.conf.template` la ventana `auth_basic` con
  `/etc/secrets/g2.htpasswd` y `auth_basic off` solo en `/health`; se restauró en
  `deploy/entrypoint.sh` el guard que exige un Secret File SHA-512 crypt válido.
  La identificación por `CF-Connecting-IP` de L21 no se modificó. Imagen local
  `sha256:08a84b39b2c3046db719b6a12090f3b945c3b340cc99d120f248c3ba4f9c9925`;
  `nginx -c /tmp/nginx/nginx.conf -t` correcto. Guards: sin Secret File y con un
  archivo inválido, el contenedor falla cerrado con el mensaje esperado. Smoke
  contra `trasu_g2_validation`: `/health` 200 sin credenciales; `/` 401 sin
  Basic y 200 con Basic; `?access=demo` 200 con Basic; `/api/v1/cases` 401 sin
  cookie; login 204; sesión con rol `analyst`; listado `total=1`; detalle visible
  200; oculto 404; logout 204 y 401 después. Anti-suplantación: el mismo
  `CF-Connecting-IP` con 12 `X-Forwarded-For` distintos dio `429` en el intento
  13 y otro `CF-Connecting-IP` obtuvo `401`; sin `CF-Connecting-IP` y con
  `X-Forwarded-For` variable, el cupo compartido dio `429`; una lista de
  `CF-Connecting-IP` cayó en el cupo compartido; un `X-TRASU-Client-IP`
  falsificado por el cliente se descartó (el cupo siguió al `CF-Connecting-IP`
  nuevo). Falta la verificación del borde desde dos redes reales; hasta entonces
  Basic Auth y el Secret File se conservan.

## Gates antes del despliegue público
- BE-010 integrado y G2 acreditado sobre `8146861`: cumplido.
- Matriz de autorización ratificada por I2 antes de cuentas operativas.
- Límite de login resuelto en el edge o con IP de confianza.
- Respaldos programados y restauración probada en el entorno real.
- Migraciones de todos los módulos integradas y probadas desde base vacía.
- Origen definitivo en `CORS_ORIGINS`.
