# qpdf 12.4.2 · Resultados del laboratorio local

Contraste de la [propuesta de producción en `ee22b7d`](https://github.com/KiritoHyrules/vigilant-tribble/blob/ee22b7d/docs/i4-qpdf-production-proposal.md). **El presupuesto de 0,1 CPU y 5 s no superó la prueba con el PDF válido de 10 MiB.** BE-009a limita a un PDF activo por proceso, sin cola. La imagen de laboratorio no es la imagen productiva: no contiene Nest ni acredita el comportamiento del servicio completo.

## Evidencia funcional

- **Windows x64, qpdf 12.4.2 nativo:** rechazo explícito de cifrado con contraseña y con contraseña vacía. Se comprobó que el chequeo estructural previo acepta el cifrado con contraseña vacía por sí solo. Truncado y recuperable se rechazan; el PDF válido conserva bytes y SHA-256 en la instantánea que recibe la persistencia. El binario ausente, un hijo real detenido por timeout y el diagnóstico de asignación sin memoria producen `503` saneado. No se ejecutó PostgreSQL en esta verificación.
- **Linux amd64, Docker Desktop:** se compiló el tarball upstream con SHA-256 verificado, en Node 24 Bookworm Slim fijado por digest. `ldd` resolvió las dependencias; `/usr/bin/prlimit` ejecutó `qpdf --version` como UID 1000 y devolvió `qpdf version 12.4.2`. El laboratorio no fija el snapshot de paquetes Debian ni verifica la firma upstream. Con `RLIMIT_AS=128 MiB`, el par de códigos sondeo/chequeo fue `2/0` para válido, `0/—` para ambos cifrados y `2/2` para truncado y recuperable. El recuperable sin `--suppress-recovery` retornó `3`. El SHA-256 del archivo válido no cambió.

**Seguimiento del PR #39:** con PostgreSQL 17 local desechable, la suite documental pasó 9/9 con el validador de prueba y 8/9 con qpdf 12.4.2 nativo en Windows. El PDF sintético válido de exactamente 10 MiB devolvió `503` también en la repetición aislada. El diagnóstico directo con ese fixture confirmó `ETIMEDOUT` durante `--check` al agotar el presupuesto de 5 s. Se mantiene tanto el límite de tamaño como el plazo; el resultado de PostgreSQL no acredita que el parser acepte ese tamaño dentro del plazo.

## Mediciones Linux

Contenedores nuevos por escenario, sin red, sin swap (`memory.swap.max=0`) y con `memory.max=512000000` bytes. Los fixtures se generaron al construir la imagen. `max`: una página con relleno hasta **10 485 760 bytes**; `heavy`: **60 000 páginas, 7 178 055 bytes**. Son PDFs sintéticos. Se midió tiempo de pared de ambas invocaciones y `memory.peak` del cgroup completo. Una muestra por fila salvo donde se indican dos; no son percentiles ni estimaciones de producción.

| Escenario | CPU | Tiempo de pared | `memory.peak` (MiB) | Resultado |
|---|---:|---:|---:|---|
| `max` (dos muestras) | 0,1 | 5,10 / 5,10 s | 14,57 / 14,22 | Timeout durante `--check` en ambas |
| `max-auth` + 4 derivaciones scrypt | 0,1 | PDF 6,10 s; scrypt 40,00–45,00 s | 140,43 | Se agotó el saldo en el sondeo; no arrancó `--check` |
| `heavy` | 0,1 | 5,10 s | 31,47 | Timeout durante `--check` |
| `heavy-pair` (dos simultáneos) | 0,1 | 5,40 / 5,30 s | 45,28 | Timeout durante ambos sondeos |
| `max` | 1 | 0,74 s | 14,82 | Aceptado |
| `heavy` (dos muestras) | 1 | 3,06 / 3,03 s | 127,70 / 126,86 | `--check` sale `2` con `ERROR: std::bad_alloc` |
| `heavy-uncapped` (sin `RLIMIT_AS`) | 1 | 2,32 s | 130,71 | Aceptado |
| `heavy-pair` (dos simultáneos) | 1 | 4,85 / 4,94 s | 237,91 | Ambos salen `2` con el límite |

`oom_kill=0` en todos los escenarios. El plazo de 5 s es nominal: bajo cuota, el temporizador y la recolección del hijo también pueden retrasarse. `RLIMIT_AS` limita espacio virtual, no RSS: la comprobación de `heavy` con límite alcanzó **122 764 KiB** de RSS y no completó un PDF que el control sin límite sí aceptó. Ese diagnóstico se traduce a `503`, sin exponer su salida. La prueba de dos operaciones sin cupo casi duplicó el pico del caso `heavy` a 1 CPU, lo que favorece mantener un solo documento activo sin cola.

**Gate pendiente (I1, BE-016):** integrar y verificar el binario y sus límites en la imagen de aplicación. Ensayar un corpus representativo con carga concurrente de login/lectura y adquirir el cupo HTTP antes de almacenar o leer contenido. El laboratorio usa solo el coste scrypt de login; no prueba la saturación HTTP, la persistencia ni los reinicios del servicio. Los picos inferiores a 400 MiB no acreditan el umbral en la imagen completa; hace falta volver a medir CPU, plazo y memoria antes de ratificar el despliegue.

## Política de validación y temporales (BE-009a)

- El cupo se adquiere antes de crear el temporal e incluye el sondeo de cifrado, el chequeo estructural y la limpieza. Una solicitud adicional recibe `503` sin esperar. Las dos invocaciones comparten 5 s nominales y el cupo se conserva hasta el evento `close` del hijo, incluso si falla su ejecución o vence el plazo.
- Usar un directorio temporal estable, local y controlado por la cuenta de servicio (`os.tmpdir()`; en Windows, con ACL privada). Se reserva `trasu-qpdf-validation` de forma exclusiva (`0700` en Unix) y se escribe un único `input.pdf` (`0600`, creación exclusiva), de hasta 10 MiB. No se reutiliza ni borra un directorio preexistente. El mismo espacio acotado se usa tras un reinicio; si sigue ocupado, las validaciones reciben `503` sin escribir.
- Tras cerrar el hijo, se elimina el archivo y luego el directorio vacío. Si falla la limpieza, se avisa con un mensaje fijo, sin rutas, contenido, datos personales ni salida de qpdf. El fallo de infraestructura no cambia el resultado ya obtenido (éxito, PDF inválido o fallo de ejecución). Para recuperar un espacio residual, detener los procesos que comparten ese directorio temporal, comprobar que no queda ningún qpdf activo y retirar el residuo con la cuenta de servicio antes de reiniciar. No cambiar el directorio temporal para eludir el bloqueo.

## Instalación y verificación de laboratorio

Usar la [release oficial `v12.4.2`](https://github.com/qpdf/qpdf/releases/tag/v12.4.2). En Windows x64, descargar `qpdf-12.4.2-msvc64.exe` de esa release y contrastar `Get-FileHash -Algorithm SHA256` con `30eb98817a18ae80ecec4a9e6382bdb87012a6c0c9de24139aa9e20a8f0fcc6e` antes de ejecutar el instalador. Usar la ruta absoluta instalada, sin depender de `PATH`. Desde `backend/`, en PowerShell:

```powershell
$env:TRASU_TEST_QPDF_PATH = 'C:\Program Files\qpdf 12.4.2\bin\qpdf.exe'
& $env:TRASU_TEST_QPDF_PATH --version   # primera línea: qpdf version 12.4.2
npm test -- --runInBand --runTestsByPath src/modules/documents/document-pdf.validation.spec.ts
```

En Linux, la [receta de laboratorio](../backend/test/qpdf-lab/Dockerfile.qpdf-lab) compila `qpdf-12.4.2.tar.gz` de la misma release (SHA-256 `8a58af5b6141319287c1883bec8bd1bd545b7567b7fc5e6ce5d25a1c85f36397`) en Node 24 Bookworm Slim. No usar el paquete `qpdf` de [Debian Bookworm](https://packages.debian.org/bookworm/qpdf) como sustituto: es de la serie 11.3. La receta verifica dependencias con `ldd` y ejecuta `--version` como usuario no privilegiado. Desde la raíz:

```sh
docker build -t trasu-qpdf-lab:12.4.2 -f backend/test/qpdf-lab/Dockerfile.qpdf-lab backend/test/qpdf-lab
docker run --rm --network none trasu-qpdf-lab:12.4.2 /usr/bin/prlimit --as=134217728:134217728 --core=0:0 -- /opt/qpdf/bin/qpdf --version
```

Para reproducir una medición, sustituir `max` por `smoke`, `max-auth`, `heavy`, `heavy-pair` o `heavy-uncapped`, y ajustar `--cpus=1` para las filas correspondientes:

```sh
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --memory=512000000 --memory-swap=512000000 --cpus=0.1 trasu-qpdf-lab:12.4.2 node /lab/bench.mjs max
```
