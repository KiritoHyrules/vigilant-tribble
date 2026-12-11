# I4 — qpdf 12.4.2 en el backend completo experimental

**Resultado para I1:** a **0,1 CPU y 512 MiB**, el PDF válido de **10 MiB**
devolvió `503` con ambos presupuestos probados (**5 s y 12 s**), con y sin
tráfico HTTP. Ampliar el plazo no recuperó el caso válido y empeoró el tiempo
de login. Mantener cerrado el gate de exposición del validador en Render Free.
Esta ejecución acredita una imagen **experimental**, no la imagen productiva
ni la disponibilidad de qpdf en Render.

## Entorno exacto

- Rama `feat/be-009a-integration`, [PR #39](https://github.com/KiritoHyrules/vigilant-tribble/pull/39), base `26a2630f4c0b796e9b78da3286bc13bcfd1d2a1e`. Una muestra por escenario, el 10 de diciembre de 2026 (UTC−05), en Docker Desktop 4.100.1 / Engine 29.9.3, Compose 5.7.1, Linux amd64, WSL2 `6.18.58.1-microsoft-standard-WSL2`, cgroups v2.
- La [receta candidata](../backend/test/qpdf-full/Dockerfile.qpdf-full) deriva del [laboratorio existente](../backend/test/qpdf-lab/Dockerfile.qpdf-lab), sin ejecutar otra vez su matriz. El laboratorio fija Node Bookworm Slim por digest (`sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f`) y compila el tarball oficial de qpdf 12.4.2, SHA-256 `8a58af5b6141319287c1883bec8bd1bd545b7567b7fc5e6ce5d25a1c85f36397`. Base de laboratorio efectiva `sha256:a58aa70cf49e7035bbc2741eb699a0d08290c294cb48eeb7338c6e39e48f0da9`, Node `24.23.0`; binario efectivo SHA-256 `631d34ee82e3935cd5da4292ce9098abfb6a7a46838c8b1d9202d7ac3d29a677`. Se verificó `qpdf version 12.4.2` mediante el mismo lanzador y UID de la prueba. La receta fija versión y fuente, pero una reconstrucción en frío no garantiza identidad de bytes: el laboratorio no fija un snapshot APT ni verifica firma upstream.
- El backend se compiló con el lockfile (`npm ci`); la imagen final usa dependencias de producción y el `AppModule` y `setupApp` reales, `NODE_ENV=production`, HTTP en `127.0.0.1:3000`. La imagen de 5 s usa el validador compilado sin cambios; la de 12 s modifica **solo** la constante de plazo en la copia compilada de la imagen. IDs `:5000` `sha256:3deb6b64009fbd85380213951c061f83e89e5b0779264a5457b2df7f61559e1d` y `:12000` `sha256:06c69f8a10bf5f7e7b95f72f719bb8629a1e213cfef5d502d117fd63e300f906`.
- [Compose experimental](../backend/test/qpdf-full/compose.yaml): contenedor nuevo por escenario, `cpu.max=10000 100000`, `memory.max=536870912` bytes (**512 MiB**), `memory.swap.max=0`, UID 1000, raíz de solo lectura, sin capabilities, `no-new-privileges`, `/tmp` privado del contenedor en tmpfs de 16 MiB. El lanzador hace `exec prlimit --as=134217728:134217728 --core=0:0 -- /opt/qpdf/bin/qpdf` (128 MiB de **espacio virtual por hijo**, no de RSS). El plazo se comparte entre sondeo de cifrado y chequeo sin recuperación; el cupo permanece tomado hasta el cierre del hijo y la limpieza. Se conserva un cupo sin cola, el tope de 10 485 760 bytes y el límite de salida del validador.
- PostgreSQL desechable `17.12` (`postgres:17@sha256:97fb53376be3e4fb1a8a61421daa69dcc3bf2fa39bda3259f5245f9a455af1a9`), puerto **55439** interno, red de Compose sin acceso externo ni puertos publicados, datos en tmpfs de 128 MiB. Solo se aplicaron las cinco migraciones integradas, de `1795770000000` a `1795881000000`, sobre esquema vacío; no se aplicó `1795930000000`. Cuenta, rol de analista, atribución, expediente y sesión ficticios. Los puertos 5432, 5433 y 5434 no se usaron ni se intervinieron.

## Método

El [arnés](../backend/test/qpdf-full/run.mjs) llama al validador desde el mismo
proceso que atiende HTTP; los `200`/`400`/`503` de PDF representan el resultado
interno, **no** una ruta de documentos. El contraste HTTP usa un login real, con
scrypt y auditoría, y tres pares lista/detalle de expedientes autorizados,
programados en 0/2/4 s tras lanzar el login. Las lecturas usan una sesión
ficticia vigente que pasa por la política real. El cliente HTTP local simula
el salto loopback de confianza con prueba efímera, CSRF y origen permitido;
se comprobó que el login devolviera cookie `Secure`. No se simularon la latencia
de red externa, la terminación TLS ni varios clientes de login; un solo peer
loopback tiene cupo de uno en la aplicación.

Tiempo de PDF: desde la copia de la instantánea hasta salida y limpieza, sin
la lectura previa del fixture ni verificación posterior de la huella. El plazo
nominal empieza después de escribir el temporal y no incluye preparación ni
limpieza. Bajo throttling, también puede retrasarse el evento de terminación.
Tiempo HTTP: de enviar la solicitud a consumir respuesta. CPU: delta de
`cpu.stat` durante el escenario, con Nest, qpdf y cliente local incluidos.
Memoria: `memory.peak` del cgroup completo desde el arranque del contenedor,
incluido tmpfs; PostgreSQL corre en otro contenedor. `memory.events` e inspect
comprueban OOM; el arnés verifica `/health` antes y después y libera el temporal.

## Resultados medidos

| Escenario | Plazo qpdf | PDF: tiempo y resultado | Ventana medida | CPU consumida / % de un núcleo | Períodos con throttle / total | Pico MiB |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| Corpus pequeño | 5 s | Válido (351 B): **1,302 s / 200**; cifrado con contraseña vacía (1 077 B): **0,793 s / 400**; `startxref` defectuoso recuperable (342 B): **0,403 s / 400** | 2,499 s | 245 ms / 9,80 % | 25/25 | 54,30 |
| 10 MiB, sin HTTP concurrente | 5 s | **7,292 s / 503**; segundo trabajo **1 ms / 503** | 8,206 s | 823 ms / 10,03 % | 82/82 | 103,46 |
| 10 MiB, sin HTTP concurrente | 12 s | **15,202 s / 503**; segundo trabajo **100 ms / 503** | 16,408 s | 1 636 ms / 9,97 % | 165/165 | 94,17 |
| Costoso, 60 000 páginas (7 178 055 B) | 12 s | **14,695 s / 503** | 15,805 s | 1 566 ms / 9,91 % | 158/158 | 115,28 |
| Baseline HTTP sin PDF | — | — | 10,396 s | 1 038 ms / 9,98 % | 104/104 | 96,49 |
| HTTP + PDF de 10 MiB | 5 s | **9,595 s / 503** | 15,203 s | 1 505 ms / 9,90 % | 152/152 | 138,02 |
| HTTP + PDF de 10 MiB | 12 s | **16,893 s / 503** | 18,803 s | 1 880 ms / 10,00 % | 190/190 | 138,40 |

Los rechazos del corpus distinguieron cifrado y estructura inválida. El fixture
costoso se rechazó de forma operativa (`503` saneado), no se clasificó como
PDF inválido. El ensayo no discrimina la fase del `503` ni el motivo exacto
por hijo; los bloqueos de cuota y los tiempos son evidencia de presión de CPU.
Todos los escenarios terminaron con `oom=0`, `oom_kill=0`, `OOMKilled=false`,
salida 0 del arnés y chequeos de salud correctos. Un segundo trabajo de PDF
recibió `503` sin esperar a que concluyera el primero. El PDF pequeño aceptado
conservó bytes y SHA-256 (`532c033eb7d794c3e8459da71b4ab1c9d186476e0dcbcce867063312eccd87c8`);
el arnés verificó que tampoco se alteró el búfer de los PDFs rechazados. No se
reacreditó aquí la escritura/relectura documental en PostgreSQL.

### Impacto HTTP

| Carga | Login `204` (delta vs. baseline) | Lista `200` (tres muestras, s) | Detalle `200` (tres muestras, s) |
| --- | ---: | --- | --- |
| Sin PDF | 10,395 s | 4,003 / 1,795 / 1,699 | 5,295 / 3,199 / 1,204 |
| PDF, 5 s | 13,898 s (**+3,503 s**, +33,7 %) | 3,393 / 3,797 / 2,304 | 3,307 / 3,996 / 2,301 |
| PDF, 12 s | 17,102 s (**+6,707 s**, +64,5 %) | 3,201 / 3,500 / 2,102 | 3,398 / 4,097 / 2,099 |

Los siete HTTP de cada escenario devolvieron el estado y contenido esperados,
sin errores de transporte. Las seis lecturas y el login iniciaron con el PDF
activo en las dos muestras mixtas. Las lecturas fueron lentas aun sin PDF y
variaron por oleada: el máximo de lectura fue algo menor en las mixtas, pero
la última oleada fue más lenta que en el baseline. Una ejecución por celda no
permite estimar percentiles, concluir mejora ni fijar un SLA.

## Presupuesto y recomendación para I1

- **En 0,1 CPU no adoptar 12 s ni habilitar la validación HTTP.** El [laboratorio aislado](i4-qpdf-local-results.md) ya había medido `503`/timeout nominal a 5 s y 0,1 CPU (dos veces) y éxito en ~0,74 s a 1 CPU para el mismo fixture de 10 MiB. En el backend completo, 12 s aumentó el tiempo de rechazo en ~7–8 s sin recuperar el PDF; el login quedó ~6,7 s por encima del baseline sin PDF. Las configuraciones de laboratorio y del backend no son idénticas ni permiten deducir un factor de escalado de latencia.
- **Conservar provisionalmente 512 MiB por contenedor, `RLIMIT_AS=128 MiB` por hijo y un único trabajo sin cola en la siguiente evaluación.** Pico observado: 138,40 MiB; ninguna presión OOM observada, mientras se agotó la cuota en todos los períodos medidos. No hay evidencia para subir el límite de memoria ni para reducirlo a partir del pico: la prueba no cubre todos los PDFs, más clientes o presión externa. El laboratorio previo sí observó `std::bad_alloc` con el mismo tope para el fixture costoso a 1 CPU.
- **Siguiente candidato: 1 vCPU / 512 MiB, plazo inicial de 5 s, por verificar en la imagen completa.** Es un punto de partida sustentado por el control aislado, no capacidad validada. I1 debe fijar el objetivo de latencia de login/lectura y repetir un contraste acotado con PDFs sintéticos representativos (incluidos streams e imágenes de hasta 10 MiB), carga de autenticación/lectura, verificación de fallos cerrados y medición del camino HTTP de ingesta completo cuando se ratifique. No cambiar ni el límite de tamaño ni los controles del parser para cumplir los tiempos.
- **Si la API debe quedarse en 0,1 CPU**, evaluar un ejecutor de validación con cuota de CPU/memoria separada y admisión acotada, sin cola ilimitada. Rechazar saturación antes de leer o almacenar el cuerpo y no acreditar ni persistir contenido como válido hasta que el chequeo concluya con éxito; comparar presupuesto y complejidad frente a aumentar CPU del backend. Mantener separados el gate de persistencia y el de exposición HTTP: P-05/P-06 y los controles HTTP pendientes no quedan resueltos por este ensayo.

Riesgos abiertos: variabilidad de WSL2 vs. Render, un único fixture válido de
10 MiB (relleno, no un documento representativo de producción), sin TLS real,
sin concurrencia de varios peers ni ingesta de un upload (el búfer ya existe
al invocar el validador), sin prueba prolongada de acumulación ni de recuperación
en el proveedor. Antes de integrar una imagen para despliegue, I1 debe fijar
el origen de dependencias del sistema y volver a comprobar límites, binario y
terminación del hijo bajo los recursos reales.

## Reproducción (PowerShell, desde la raíz)

Usar Docker Desktop en modo Linux, con el builder local `desktop-linux`. Si no
existe `trasu-qpdf-lab:12.4.2`, construir la base; eso genera el corpus pero no
vuelve a medir escenarios del laboratorio.

```powershell
docker build --platform linux/amd64 -t trasu-qpdf-lab:12.4.2 -f backend/test/qpdf-lab/Dockerfile.qpdf-lab backend/test/qpdf-lab
docker image inspect --format '{{.Id}}' trasu-qpdf-lab:12.4.2
```

```powershell
$env:I4_PG_PASSWORD = node -p "require('node:crypto').randomBytes(24).toString('hex')"
$env:I4_LOGIN_PASSWORD = node -p "require('node:crypto').randomBytes(24).toString('hex')"
$compose = @('-p','trasu-i4-qpdf-full','-f','backend/test/qpdf-full/compose.yaml')
try {
  foreach ($budget in @('5000','12000')) {
    $env:I4_BUDGET_MS = $budget
    docker compose @compose config --quiet
    if ($LASTEXITCODE -ne 0) { throw 'Compose config falló' }
    docker compose @compose build backend
    if ($LASTEXITCODE -ne 0) { throw 'Falló el build' }
    docker run --rm --network none --entrypoint /opt/qpdf/bin/qpdf-limited "trasu-i4-qpdf-full:$budget" --version
    if ($LASTEXITCODE -ne 0) { throw 'Falló la verificación del binario' }
  }
  docker compose @compose up -d --wait postgres
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL no arrancó' }
  $runs = @('5000:seed','5000:corpus','5000:max','12000:max','12000:heavy','5000:http','5000:mixed','12000:mixed')
  foreach ($run in $runs) {
    $env:I4_BUDGET_MS, $scenario = $run.Split(':')
    $name = "trasu-i4-qpdf-$env:I4_BUDGET_MS-$scenario"
    docker compose @compose run --no-deps -T --name $name backend $scenario
    $code = $LASTEXITCODE
    docker inspect --format '{{.Name}} exit={{.State.ExitCode}} OOMKilled={{.State.OOMKilled}} memory={{.HostConfig.Memory}} memorySwap={{.HostConfig.MemorySwap}} nanoCPUs={{.HostConfig.NanoCpus}} image={{.Image}}' $name
    if ($LASTEXITCODE -eq 0) { docker rm $name }
    if ($code -ne 0) { throw "Falló $run" }
  }
} finally {
  docker compose @compose down
  Remove-Item Env:I4_PG_PASSWORD,Env:I4_LOGIN_PASSWORD,Env:I4_BUDGET_MS
}
```

### Comprobaciones focalizadas

Desde `backend/`: suite del validador con qpdf real nativo de Windows 12.4.2:
**14/14**. Lint del arnés, sintaxis Node, configuración Compose y `npm run build`
correctos. Las dos imágenes experimentales también se construyeron y se
ejecutaron con el binario Linux real.

```powershell
$env:TRASU_TEST_QPDF_PATH = 'C:\Program Files\qpdf 12.4.2\bin\qpdf.exe'
& $env:TRASU_TEST_QPDF_PATH --version
npm test -- --runInBand --runTestsByPath src/modules/documents/document-pdf.validation.spec.ts
npx --no-install eslint --no-config-lookup --global 'Buffer,process,console,fetch,AbortSignal,URL,setTimeout,clearTimeout' --rule 'no-unused-vars:error' --rule 'no-undef:error' --rule 'no-unreachable:error' test/qpdf-full/run.mjs
node --check test/qpdf-full/run.mjs
npm run build
git diff --check
```
