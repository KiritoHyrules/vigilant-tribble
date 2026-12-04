# Validación preliminar cerrada de G2

**No es el MVP ni el despliegue definitivo.** Usar la rama
`feat/g2-render-preview` y el SHA exacto aprobado de esa rama, no `main` ni el
HEAD completo del PR #31. Reutiliza su Dockerfile, imagen de un solo origen
y cinco migraciones de la línea base G2. No incluye migraciones de expedientes
pendientes, documentos ni mantenimiento.

Solo `/health` queda público. La interfaz, archivos estáticos y API requieren
una credencial de previsualización de nginx, distinta de la cuenta ficticia de
TRASU. El API queda en loopback y no recibe la autorización Basic. Esta
contención no resuelve una cuota de login por IP detrás de Render: conserva la
cuota compartida para el grupo pequeño autorizado; no usarla como despliegue
abierto. No habilitar auto-deploy.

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
3. En PowerShell, generar un hash SHA-512 crypt para un usuario de acceso
   preliminar. Usar una contraseña aleatoria de al menos 32 caracteres,
   distinta de la cuenta de TRASU y del secreto de proxy. Escritura interactiva
   sin poner la contraseña en argv, historial ni Git:

   Después de preparar `$dockerLocal` como indica el paso 2, ejecutar:
   `docker @dockerLocal run --pull never --rm -it --network none --entrypoint openssl postgres:17 passwd -6`.

   En el panel de Render, agregar un **Secret File** `g2.htpasswd` con la
   línea `g2-tester:<hash-completo>` (sin espacios, BOM ni CRLF; una línea por
   probador; no enviar la contraseña de acceso a Render). El contenedor no
   arranca si el archivo no está disponible o no pasa la validación.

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
   no subir `TRASU_PROVISION`, el JSON de cuentas ni otros permisos. Agregar
   el Secret File del paso 1. No elegir opciones que disparen un deploy al
   guardar si aún no está autorizado.
3. Con autorización, desplegar manualmente el SHA aprobado. Confirmar en el
   dashboard el SHA activo y que Auto-Deploy siga desactivado. Sin credencial
   de acceso, `/health` debe dar `200`, y `/?access=real`, un asset y
   `/api/v1/cases` deben dar `401`. Con credencial de acceso, abrir
   `/?access=real`, iniciar sesión como ficticio, comprobar búsqueda/detalle
   de `G2-PREVIEW-VISIBLE`, ocultación de `G2-PREVIEW-HIDDEN`, y logout. Si
   una ruta de datos queda abierta, suspender la exposición y no distribuir
   credenciales. No migrar ni revertir Neon como parte del rollback del servicio.

**Disponible:** G2 firmado por sesión y atribución: login, listado/búsqueda,
detalle autorizado, ocultación y logout, con auditoría de lectura.
**No disponible como funcionalidad real:** incorporación y asignaciones,
ciclo documental, despacho, mantenimiento, seguimiento integral y otras
pantallas del prototipo. No copiar las filas ficticias a `trasu`.
