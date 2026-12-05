# Validación preliminar abierta de G2

**No es el MVP ni el despliegue definitivo.** Usar la rama
`feat/g2-render-preview` y el SHA exacto aprobado de esa rama, no `main` ni el
HEAD completo del PR #31. Reutiliza su Dockerfile, imagen de un solo origen
y cinco migraciones de la línea base G2. No incluye migraciones de expedientes
pendientes, documentos ni mantenimiento.

**Candidato protegido (etapa 1).** Este SHA conserva la ventana HTTP Basic y el
Secret File `g2.htpasswd`: la raíz ya sirve el login real de TRASU, pero detrás
de esa ventana. La ventana se retira en un incremento posterior, solo después de
verificar el límite de login por cliente desde dos redes reales. `/health` es la
única ruta sin autenticación. El resto de la API exige sesión, autorización por
recurso y CSRF, y el API solo escucha en loopback. El límite de intentos de login
es por cliente: nginx toma `CF-Connecting-IP`, la única dirección que Cloudflare
escribe en el borde público y que rechaza si el cliente intenta imponerla (error
1000), la escribe en `X-TRASU-Client-IP` y la firma con `X-TRASU-Proxy-Proof`. No
usa `X-Forwarded-For`: Cloudflare le agrega direcciones a una cadena que el
cliente puede preparar, así que su primera entrada es falsificable. Si
`CF-Connecting-IP` falta o no es una sola dirección, el API falla cerrado a un
cupo compartido. El tráfico por la red privada de Render no pasa por Cloudflare
y podría imponer esa cabecera; este servicio no recibe tráfico de otros
servicios del workspace. La demostración simulada queda en `?access=demo` y
está rotulada como tal. No habilitar auto-deploy.

## 1. Destino aislado y secretos (después de autorización)

1. En el proyecto Neon Free **existente**, crear una base vacía llamada
   `trasu_g2_validation`. No usar `trasu`; no crear otro proyecto ni copiar
   datos de otra base. Crear y seleccionar ese destino solo tras autorización.
2. Guardar en la carpeta privada una copia `neon-g2.env`, con el host y rol
   **Direct** de ese destino, `POSTGRES_DB=trasu_g2_validation`,
   `POSTGRES_PORT=5432`, `POSTGRES_SSL=verify-full` y `NODE_ENV=production`.
   Escribir solo la contraseña aislada, sin parámetros URL. Crear
   `g2-accounts.json` en UTF-8 sin BOM con el
   [formato del aprovisionador](deployment.md#6-cuentas-ficticias): una cuenta
   `g2-preview-analyst`, rol `analyst`, nombre ficticio y contraseña privada nueva.
3. Mantener el Secret File `g2.htpasswd` de la etapa protegida: este SHA lo
   exige al arrancar y nginx lo usa para la ventana Basic. Mantener el secreto
   de proxy en `AUTH_LOOPBACK_PROXY_SECRET` y la contraseña ficticia solo en la
   cuenta aprovisionada. El Secret File se elimina en el incremento que retira
   Basic Auth, después de verificar el borde (ver §3).

## 2. Migraciones y fixtures (no ejecutar sin autorización)

En PowerShell 5.1, desde el checkout limpio y aprobado de esta rama,
preparar el cliente local y comprobar el archivo de G2. Este bloque no se
conecta a Neon:

```powershell
$private = Join-Path $env:USERPROFILE 'TRASU-secrets'
$g2Env = Join-Path $private 'neon-g2.env'
$accounts = Join-Path $private 'g2-accounts.json'
if ($env:DOCKER_HOST -or $env:DOCKER_CONTEXT) { throw 'Remove Docker endpoint overrides' }
$pipe = @(docker context inspect (docker context show) --format '{{.Endpoints.docker.Host}}')
if ($LASTEXITCODE -or $pipe.Count -ne 1 -or $pipe[0] -notmatch '^npipe:/{4}\./pipe/[A-Za-z0-9._-]+$') {
  throw 'Expected local Docker Desktop'
}
$dockerLocal = @('--host', $pipe[0])
docker @dockerLocal image inspect postgres:17 --format '{{.Id}}'
if ($LASTEXITCODE) { throw 'Prepare the local postgres:17 client image before continuing' }
$privateValues = @{}
foreach ($line in Get-Content -LiteralPath $g2Env -Encoding UTF8) {
  if ($line -match '^\s*(#|$)') { continue }
  if ($line -notmatch '^([A-Z_]+)=(.*)$' -or $privateValues.ContainsKey($Matches[1])) { throw 'Invalid G2 env file' }
  $privateValues[$Matches[1]] = $Matches[2]
}
if ($privateValues.POSTGRES_HOST -notmatch '^ep-(?![^.]*-pooler\.)[a-z0-9-]+(?:\.c-\d+)?\.us-east-1\.aws\.neon\.tech$' -or
    $privateValues.NODE_ENV -cne 'production' -or $privateValues.POSTGRES_PORT -cne '5432' -or
    $privateValues.POSTGRES_DB -cne 'trasu_g2_validation' -or $privateValues.POSTGRES_SSL -cne 'verify-full' -or
    !$privateValues.POSTGRES_USER -or !$privateValues.POSTGRES_PASSWORD -or
    $privateValues.POSTGRES_PASSWORD -match '\?(sslmode|channel_binding)=') {
  throw 'Expected the isolated direct Neon database with verified TLS'
}
$caFile = Join-Path $private ('g2-trusted-roots-' + [Guid]::NewGuid().ToString('N') + '.pem')
$roots = @(Get-ChildItem Cert:\LocalMachine\Root)
if (!$roots.Count) { throw 'Windows trust store empty' }
$pem = foreach ($root in $roots) {
  '-----BEGIN CERTIFICATE-----'
  [Convert]::ToBase64String($root.RawData, [Base64FormattingOptions]::InsertLineBreaks)
  '-----END CERTIFICATE-----'
}
[IO.File]::WriteAllLines($caFile, [string[]]$pem, [Text.Encoding]::ASCII)
```

Confirmar en Neon que el host corresponde a la rama y base de validación.
Solo tras autorización, desde el mismo checkout limpio:

```powershell
if (git status --porcelain) { throw 'Expected a clean checkout' }
$sha = git rev-parse --short HEAD
$image = "trasu:g2-$sha"
docker @dockerLocal build --tag $image .
if ($LASTEXITCODE) { throw 'Build failed' }
docker @dockerLocal run --rm --env-file $g2Env --entrypoint /app/deploy/migrate.sh $image show
if ($LASTEXITCODE) { throw 'Migration inventory failed' }
```

El inventario esperado contiene solo `DataFoundation1795770000000`,
`AuditEvidence1795824000000`, `LocalAuthentication1795827600000`,
`CasesIntakeAndIncidences1795880000000` y `CaseIncidenceIntegrity1795881000000`.
Si hay diferencias o datos previos, detenerse. Una vez aprobado el inventario:

```powershell
docker @dockerLocal run --rm --env-file $g2Env --entrypoint /app/deploy/migrate.sh $image run
if ($LASTEXITCODE) { throw 'Migration failed; do not provision' }
docker @dockerLocal run --rm --env-file $g2Env --entrypoint /app/deploy/migrate.sh $image show
if ($LASTEXITCODE) { throw 'Cannot verify applied migration inventory' }
```

Confirmar que las cinco quedaron aplicadas. Aprovisionar una sola vez y luego
crear los dos expedientes ficticios con SQL transaccional de este checkout:

```powershell
docker @dockerLocal run --rm --env-file $g2Env -e TRASU_PROVISION=1 `
  --mount "type=bind,src=$accounts,dst=/run/trasu/accounts.json,readonly" `
  --entrypoint node $image /app/backend/dist/database/seeds/provision-accounts.js /run/trasu/accounts.json
if ($LASTEXITCODE) { throw 'Account provisioning failed' }
$oldPassword = $env:PGPASSWORD
try {
  $env:PGPASSWORD = $privateValues.POSTGRES_PASSWORD
  Get-Content -LiteralPath .\deploy\seed-g2-preview.sql -Raw -Encoding UTF8 |
    docker @dockerLocal run --pull never --rm -i --entrypoint psql `
      --mount "type=bind,src=$caFile,dst=/run/trasu-roots.pem,readonly" `
      -e PGPASSWORD -e PGSSLMODE=verify-full -e PGCHANNELBINDING=require `
      -e PGSSLROOTCERT=/run/trasu-roots.pem -e PGCONNECT_TIMEOUT=15 `
      postgres:17 -X -w -v ON_ERROR_STOP=1 -h $privateValues.POSTGRES_HOST `
      -p 5432 -U $privateValues.POSTGRES_USER -d trasu_g2_validation
  if ($LASTEXITCODE) { throw 'Fixture seed failed; do not repeat automatically' }
} finally { $env:PGPASSWORD = $oldPassword }
```

## 3. Render (configurar y lanzar solo tras autorización)

1. **New → Web Service**, conectar `KiritoHyrules/vigilant-tribble`. Configurar
   `vigilant-tribble`, rama `feat/g2-render-preview`, Virginia, Docker, **Free**,
   root del repo, `./Dockerfile`, contexto `.`, health `/health` y **Auto-Deploy Off**.
   Si crear el servicio dispara el primer deploy, esperar autorización antes
   de confirmar la creación. No aplicar el Blueprint de `main` para esta prueba.
2. En Environment configurar `NODE_ENV=production`, los cinco campos
   `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER`,
   `POSTGRES_PASSWORD` de G2 y `POSTGRES_SSL=verify-full`. Configurar
   `AUTH_LOOPBACK_PROXY_SECRET` con un secreto base64url de 32 bytes (43
   caracteres), `CORS_ORIGINS` con el origen HTTPS exacto asignado y
   `AUTH_ALLOW_LOCAL_HTTP=false`. Mantener `TRASU_RUN_MIGRATIONS_ON_START=0`;
   no subir `TRASU_PROVISION`, el JSON de cuentas ni otros permisos. Mantener el
   Secret File `g2.htpasswd` de la etapa protegida; no crear otros Secret Files.
   No elegir opciones que disparen un deploy al guardar si aún no está
   autorizado.
3. Con autorización, desplegar manualmente el SHA protegido aprobado. Confirmar
   en el dashboard el SHA activo y que Auto-Deploy siga desactivado. `/health`
   debe dar `200` sin credenciales; `/` debe dar `401` sin credenciales y `200`
   con las credenciales Basic, mostrando el login real de TRASU. `/api/v1/cases`
   y `/api/v1/auth/session` deben dar `401` sin cookie. Con la cuenta ficticia:
   iniciar sesión, buscar, abrir `G2-PREVIEW-VISIBLE`, comprobar que
   `G2-PREVIEW-HIDDEN` responde `404`, revisar la auditoría y cerrar sesión.
   `?access=demo` debe seguir mostrando la demostración simulada. Si una ruta de
   datos queda abierta sin sesión, suspender la exposición.
   Antes de retirar Basic Auth, comprobar el borde desde dos redes reales: una
   petición con `CF-Connecting-IP` impuesta por el cliente debe dar `403` (error
   1000 de Cloudflare) y una con `X-Forwarded-For` falsa no debe cambiar el
   cupo. Doce intentos fallidos desde una red deben terminar en `429`; la otra
   red debe conservar un `401` independiente en su primer intento. Sin
   `CF-Connecting-IP`, o con una lista separada por comas, el cupo debe ser
   compartido y restrictivo. Si ambas redes comparten el `429`, el borde no está
   entregando `CF-Connecting-IP` y no se retira Basic Auth.
   Solo después de esa verificación, desplegar el SHA que retira Basic Auth y su
   guard del entrypoint, y eliminar el Secret File `g2.htpasswd`. No migrar ni
   revertir Neon como parte del rollback del servicio.

**Disponible:** G2 firmado por sesión y atribución: login, listado/búsqueda,
detalle autorizado, ocultación y logout, con auditoría de lectura.
**No disponible como funcionalidad real:** incorporación y asignaciones,
ciclo documental, despacho, mantenimiento, seguimiento integral y otras
pantallas del prototipo. No copiar las filas ficticias a `trasu`.
