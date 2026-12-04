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
# If you already have a restricted operator directory, set $private to that path instead.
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
if ($db.POSTGRES_PASSWORD -match '\?(sslmode|channel_binding)=') {
  throw 'POSTGRES_PASSWORD must not include connection URL parameters'
}
# The PostgreSQL client image may not contain a CA bundle. Use roots already
# trusted by the operator's Windows machine, not a certificate from the server.
$roots = @(Get-ChildItem Cert:\LocalMachine\Root)
if (!$roots.Count) { throw 'Windows trusted root store is empty' }
if (!(Test-Path -LiteralPath $private -PathType Container)) { throw 'Missing restricted operator directory' }
$caFile = Join-Path $private ('windows-trusted-roots-' + [Guid]::NewGuid().ToString('N') + '.pem')
$pem = foreach ($root in $roots) {
  '-----BEGIN CERTIFICATE-----'
  [Convert]::ToBase64String($root.RawData, [Base64FormattingOptions]::InsertLineBreaks)
  '-----END CERTIFICATE-----'
}
[IO.File]::WriteAllLines($caFile, [string[]]$pem, [Text.Encoding]::ASCII)
$pg = @('--mount', "type=bind,src=$caFile,dst=/run/trasu-roots.pem,readonly",
        '-e', "PGHOST=$($db.POSTGRES_HOST)", '-e', "PGPORT=$($db.POSTGRES_PORT)",
        '-e', "PGDATABASE=$($db.POSTGRES_DB)", '-e', "PGUSER=$($db.POSTGRES_USER)",
        '-e', 'PGPASSWORD', '-e', 'PGSSLMODE=verify-full', '-e', 'PGSSLROOTCERT=/run/trasu-roots.pem',
        '-e', 'PGCHANNELBINDING=require',
        '-e', 'PGCONNECT_TIMEOUT=10')
$oldPassword = $env:PGPASSWORD
$oldErrorPreference = $ErrorActionPreference
try {
  $env:PGPASSWORD = $db.POSTGRES_PASSWORD
  $sql = "BEGIN READ ONLY; SELECT current_setting('server_version_num'),current_database(),session_user,current_user,1,current_setting('transaction_read_only'); ROLLBACK;"
  $ErrorActionPreference = 'Continue'
  $result = @(docker run --rm @pg --entrypoint psql postgres:17 -X -w -qAt -v ON_ERROR_STOP=1 -c $sql 2>&1)
  $exitCode = $LASTEXITCODE
  $ErrorActionPreference = $oldErrorPreference
  if ($exitCode) { throw 'Connection failed. Check credentials and TLS locally without sharing diagnostics.' }
  $expected = "170012|trasu|$($db.POSTGRES_USER)|$($db.POSTGRES_USER)|1|on"
  if ($result.Count -ne 1 -or $result[0] -cne $expected) { throw 'Expected PostgreSQL 17.12, trasu, configured role and successful read-only transaction' }
  'PostgreSQL 17.12 / trasu / verify-full: expected role and read-only query confirmed'
} finally {
  $ErrorActionPreference = $oldErrorPreference
  $env:PGPASSWORD = $oldPassword
}
```

Confirmar en el panel que el host del archivo es exactamente el de la
conexión directa de `production`/`trasu`. Si falla la confianza TLS, corregir las CA de confianza del cliente
(ver [parámetros libpq 17](https://www.postgresql.org/docs/17/libpq-connect.html)),
no bajar el modo de verificación. La conexión puede despertar el cómputo de Neon.
El PEM generado contiene certificados públicos de confianza, no credenciales;
eliminarlo al cerrar la sesión de operación si no se necesita para el respaldo.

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

Desde la raíz del checkout, preparar primero el plan y la definición
deshabilitada. Ninguno de estos comandos lee secretos, contacta Neon ni
registra una tarea. Usar el directorio privado que ya contiene `neon.env`.

```powershell
$private = Join-Path $env:LOCALAPPDATA 'TRASU\private'
# If using a different restricted directory in step 2, use that same path here.
& .\deploy\backup-windows.ps1 -PrivateDirectory $private
$task = & .\deploy\backup-windows-task.ps1 -PrivateDirectory $private
$task.Settings | Select-Object Enabled, MultipleInstances, ExecutionTimeLimit
```

La definición propone domingo a las 19:00 local; se puede cambiar con `-Day`
y `-At`. Corre como el operador interactivo sin elevación: Windows debe estar
encendido, con la sesión del operador iniciada y Docker Desktop disponible.
Ignora ejecuciones duplicadas y tiene un límite de 20 minutos. Un bloqueo de
archivo también evita solapamientos con un respaldo manual. Usar una copia
revisada del script en una ruta estable. Mantener la política de ejecución
del equipo; si no permite scripts locales, resolverlo con el operador.

**Solo después de migrar y recibir autorización operativa:** registrar
`Register-ScheduledTask -TaskName 'TRASU-Neon-Weekly' -InputObject $task`
(queda deshabilitada); verificar la definición y habilitarla por separado
con `Enable-ScheduledTask -TaskName 'TRASU-Neon-Weekly'`. Para un respaldo
manual previo a migración, ejecutar `.\deploy\backup-windows.ps1
-PrivateDirectory $private -Kind PreMigration -Execute` en una sola línea.
El script comprueba que exista el historial de migraciones antes de iniciar
el dump y exige `verify-full` y channel binding. La conexión no se ha activado
para respaldos.

**Control semanal:** consultar `Get-ScheduledTaskInfo -TaskName 'TRASU-Neon-Weekly'`
y comprobar que `LastTaskResult` sea `0` y exista una copia nueva verificada.
Un resultado distinto de cero, una semana sin copia o una carpeta `.partial`
exige revisión por I1; no hay reintento automático. El script publica la carpeta
definitiva solo después de validar el inventario y guardar el SHA-256. No
borra copias anteriores. Para la retención mensual, excluir de los cuatro
respaldos semanales las carpetas `.partial` y las copias con hash inválido.
