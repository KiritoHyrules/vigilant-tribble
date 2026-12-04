# Verificar Neon y preparar TRASU desde PowerShell

Usar el proyecto **Neon Free existente** en AWS US East 1 y su conexión **directa**.
En el panel de Neon seleccionar `vigilant-tribble` (ID `mute-cherry-04807290`),
rama `production`, base `trasu`. El operador confirmó PostgreSQL **17.12**.
No usar `my-first-project` (PostgreSQL 18). Los comandos de esta guía vuelven
a comprobar la versión y TLS desde el equipo que vaya a operar la base.
El destino de despliegue sigue siendo `vigilant-tribble`, Render Free, Virginia,
Docker, presupuesto S/0. Esta guía no activa un deploy ni concede autorización
para ejecutar migraciones o crear cuentas.

## 1. Preparar los archivos privados

Guardar el archivo en **`%LOCALAPPDATA%\TRASU\private\neon.env`** (por ejemplo,
`C:\Users\<usuario>\AppData\Local\TRASU\private\neon.env`). Antes de crearlo,
verificar que solo el operador autorizado tenga acceso a la carpeta. No usar
una carpeta sincronizada ni el repositorio. Crear `neon.env` en UTF-8 sin BOM
desde el editor, no desde la línea de comandos con valores literales. Copiar
los valores
de la conexión **Direct** del panel de Neon por separado (no pegar la URL
completa; usar los valores sin codificación URL, comillas ni `export`).

```dotenv
NODE_ENV=production
POSTGRES_HOST=
POSTGRES_PORT=5432
POSTGRES_DB=trasu
POSTGRES_USER=
POSTGRES_PASSWORD=
POSTGRES_SSL=verify-full
```

No usar el host `-pooler`, un IP, una CA de prueba ni `sslmode=require`.
No exportar los secretos como variables de usuario, imprimir el archivo o
compartir la salida de `docker inspect`. El operador debe confiar en su
motor local de Docker. El archivo de cuentas `accounts.json` va en la misma
carpeta privada; usar el [formato de cuentas ficticias](deployment.md#6-cuentas-ficticias),
contraseñas nuevas y roles autorizados.

## 2. Solo lectura: comprobar el destino, TLS y PostgreSQL 17

Desde la raíz de un checkout limpio del commit aprobado para validar:

```powershell
$private = Join-Path $env:LOCALAPPDATA 'TRASU\private'
$dbEnv = Join-Path $private 'neon.env'
$accounts = Join-Path $private 'accounts.json'
if (!(Test-Path -LiteralPath $dbEnv -PathType Leaf)) { throw 'Missing private neon.env' }
$dockerHost = docker context inspect (docker context show) --format '{{.Endpoints.docker.Host}}'
if ($LASTEXITCODE -or $dockerHost -notlike 'npipe://*') { throw 'Expected local Docker Desktop' }
docker info --format '{{.ServerVersion}}'
if ($LASTEXITCODE) { throw 'Docker engine unavailable' }

$db = @{}
foreach ($line in Get-Content -LiteralPath $dbEnv -Encoding UTF8) {
  if ($line -match '^\s*(#|$)') { continue }
  if ($line -notmatch '^([A-Z_]+)=(.*)$') { throw 'Invalid env file line' }
  if ($db.ContainsKey($Matches[1])) { throw 'Duplicate env file key' }
  $db[$Matches[1]] = $Matches[2]
}
if ($db.POSTGRES_HOST -notmatch '^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$' -or
    $db.POSTGRES_HOST -match '(^|\.)[^.]*-pooler\.' -or
    $db.POSTGRES_PORT -ne '5432' -or $db.POSTGRES_SSL -ne 'verify-full' -or
    $db.NODE_ENV -ne 'production' -or !$db.POSTGRES_PASSWORD -or
    $db.POSTGRES_DB -cne 'trasu' -or !$db.POSTGRES_USER) { throw 'Expected direct Neon production settings' }
$pg = @('-e', "PGHOST=$($db.POSTGRES_HOST)", '-e', "PGPORT=$($db.POSTGRES_PORT)",
        '-e', "PGDATABASE=$($db.POSTGRES_DB)", '-e', "PGUSER=$($db.POSTGRES_USER)",
        '-e', 'PGPASSWORD', '-e', 'PGSSLMODE=verify-full', '-e', 'PGSSLROOTCERT=system',
        '-e', 'PGCONNECT_TIMEOUT=10')
$oldPassword = $env:PGPASSWORD
try {
  $env:PGPASSWORD = $db.POSTGRES_PASSWORD
  $v = docker run --rm @pg --entrypoint psql postgres:17 -X -w -At -v ON_ERROR_STOP=1 -c 'SHOW server_version_num'
  if ($LASTEXITCODE -or "$v" -notmatch '^17[0-9]{4}$') { throw 'PostgreSQL 17 over verified TLS not confirmed' }
  "PostgreSQL 17 confirmed: $v"
  docker run --rm @pg --entrypoint psql postgres:17 -X -w -v ON_ERROR_STOP=1 -c '\conninfo'
  if ($LASTEXITCODE) { throw 'Connection confirmation failed' }
} finally {
  $env:PGPASSWORD = $oldPassword
}
```

Confirmar que el nombre de la base y el host mostrado corresponden al destino
esperado. Si falla la confianza TLS, corregir las CA de confianza del cliente
(ver [parámetros libpq 17](https://www.postgresql.org/docs/17/libpq-connect.html)),
no bajar el modo de verificación. La conexión puede despertar el cómputo de Neon.

## 3. Tras autorización: migrar y aprovisionar desde el commit aprobado

Ejecutar como un solo operador, con inventario revisado y respaldo restaurable
si el destino contiene datos. No variar el commit entre `show` y `run`.
La etiqueta se deriva del checkout; **no ejecutar este bloque todavía**.

```powershell
if (git status --porcelain) { throw 'Expected a clean approved checkout' }
$sha = git rev-parse --short HEAD
if ($LASTEXITCODE) { throw 'Cannot resolve approved commit' }
$image = "trasu:release-$sha"
docker build --tag $image .
if ($LASTEXITCODE) { throw 'Build failed' }
docker run --rm --env-file $dbEnv -e POSTGRES_SSL=verify-full --entrypoint /app/deploy/migrate.sh $image show
if ($LASTEXITCODE) { throw 'Migration inventory failed' }
```

Comparar la lista con el commit elegido y los registros del destino. Solo
después de aprobar el inventario y respaldo:

```powershell
docker run --rm --env-file $dbEnv -e POSTGRES_SSL=verify-full --entrypoint /app/deploy/migrate.sh $image run
if ($LASTEXITCODE) { throw 'Migration failed; do not provision' }
docker run --rm --env-file $dbEnv -e POSTGRES_SSL=verify-full --entrypoint /app/deploy/migrate.sh $image show
if ($LASTEXITCODE) { throw 'Post-migration inventory failed' }
```

Confirmar que no haya migraciones pendientes antes de crear las cuentas ficticias:

```powershell
if (!(Test-Path -LiteralPath $accounts -PathType Leaf)) { throw 'Missing private accounts file' }
docker run --rm --env-file $dbEnv -e POSTGRES_SSL=verify-full -e TRASU_PROVISION=1 `
  --mount "type=bind,src=$accounts,dst=/run/trasu/accounts.json,readonly" `
  --entrypoint node $image /app/backend/dist/database/seeds/provision-accounts.js /run/trasu/accounts.json
if ($LASTEXITCODE) { throw 'Account provisioning failed; inspect before retrying' }
```

No reutilizar cuentas demo públicas. No activar `TRASU_PROVISION` ni
`TRASU_RUN_MIGRATIONS_ON_START` en Render. Un error exige revisar el inventario,
no reintentar automáticamente ni ejecutar un `revert` a ciegas.

## 4. Respaldo periódico sin servicio adicional

Propuesta para I1: programar una tarea semanal y un respaldo antes de cada
migración en un equipo operador existente. Ejecutar la tarea con un usuario
sin privilegios administrativos y con acceso exclusivo a la carpeta privada.
No activar la tarea ni ejecutar contra Neon antes de que I1 confirme el
operador, la ventana con el equipo encendido y el destino cifrado.

La tarea debe usar `pg_dump` 17 sobre el endpoint directo y `verify-full`,
registrar solo salida sanitizada y código de retorno, validar el archivo con
`pg_restore --list` y guardar SHA-256. Tratar un respaldo ausente, un código
distinto de cero o un checksum inválido como fallo; I1 verifica la ejecución
semanal y conserva la copia anterior si falla una nueva. No enviar dumps a
GitHub ni usar almacenamiento público. Antes de declarar el mecanismo
operativo, [restaurar y validar en una base desechable](deployment.md#8-respaldo-y-restauración)
sin apuntar el procedimiento a Neon ni a la base compartida.

**Calendario y retención propuestos:** tarea semanal en el Programador de
tareas de Windows, más un respaldo manual antes de cada migración. Conservar
las cuatro copias semanales verificadas más recientes y la última copia
pre-migración hasta el siguiente ensayo de restauración. No activar borrado
automático: en la revisión semanal, el operador verifica los SHA-256 y retira
solo copias que excedan la política; nunca elimina la última copia buena.
Registrar la fecha, código de salida, checksum y resultado del último ensayo
sin publicar rutas privadas ni contenido. En un ensayo mensual y antes de
un cambio de esquema, restaurar en PostgreSQL 17 desechable, comprobar el
ledger de migraciones y una consulta de datos representativa, y descartar
solo el destino desechable. Si falla, conservar el origen y la última copia
buena y no aprobar el despliegue.

En la misma sesión, con `$db` y `$pg` del paso 2, este bloque es la
operación a programar una vez autorizada. Crea un archivo nuevo; no purga
respaldos. Si falla, la carpeta no se considera una copia verificada.

```powershell
$backupRoot = Join-Path $private 'backups'
$stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '-' + [Guid]::NewGuid().ToString('N')
$target = (New-Item -ItemType Directory -Path (Join-Path $backupRoot $stamp) -Force).FullName
$dump = Join-Path $target 'trasu.dump'
$oldPassword = $env:PGPASSWORD
try {
  $env:PGPASSWORD = $db.POSTGRES_PASSWORD
  docker run --rm @pg --mount "type=bind,src=$target,dst=/backup" --entrypoint pg_dump postgres:17 `
    --no-password --format=custom --no-owner --no-privileges --file=/backup/trasu.dump
  if ($LASTEXITCODE) { throw 'Backup failed; preserve prior backups' }
} finally {
  $env:PGPASSWORD = $oldPassword
}
docker run --rm --mount "type=bind,src=$target,dst=/backup,readonly" --entrypoint pg_restore postgres:17 `
  --list /backup/trasu.dump | Out-Null
if ($LASTEXITCODE) { throw 'Archive list check failed; preserve prior backups' }
(Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash |
  Set-Content -LiteralPath (Join-Path $target 'trasu.dump.sha256') -Encoding ASCII
```
