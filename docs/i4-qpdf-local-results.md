# qpdf 12.4.2 · Resultados del laboratorio local

Contraste de la [propuesta de producción en `ee22b7d`](https://github.com/KiritoHyrules/vigilant-tribble/blob/ee22b7d/docs/i4-qpdf-production-proposal.md). **El presupuesto de 0,1 CPU y 5 s no superó la prueba con el PDF válido de 10 MiB.** El cupo de un documento sigue siendo la propuesta; falta verificarlo en la aplicación completa.

## Evidencia funcional

- **Windows x64, qpdf 12.4.2 nativo:** rechazo explícito de cifrado con contraseña y con contraseña vacía. Se comprobó que el chequeo estructural previo acepta el cifrado con contraseña vacía por sí solo. Truncado y recuperable se rechazan; el PDF válido conserva bytes y SHA-256 en la instantánea que recibe la persistencia. El binario ausente, un hijo real detenido por timeout y el diagnóstico de asignación sin memoria producen `503` saneado. No se ejecutó PostgreSQL en esta verificación.
- **Linux amd64, Docker Desktop:** se compiló el tarball upstream con SHA-256 verificado, en Node 24 Bookworm Slim fijado por digest. `ldd` resolvió las dependencias; `/usr/bin/prlimit` ejecutó `qpdf --version` como UID 1000 y devolvió `qpdf version 12.4.2`. El laboratorio no fija el snapshot de paquetes Debian ni verifica la firma upstream. Con `RLIMIT_AS=128 MiB`, el par de códigos sondeo/chequeo fue `2/0` para válido, `0/—` para ambos cifrados y `2/2` para truncado y recuperable. El recuperable sin `--suppress-recovery` retornó `3`. El SHA-256 del archivo válido no cambió.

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

**Gate pendiente (BE-016):** ensayar la imagen de aplicación con un corpus representativo, carga real concurrente de login/lectura y cupo adquirido antes de almacenar o leer contenido. El laboratorio usa solo el coste scrypt de login y no prueba HTTP, que el segundo documento reciba `503`, persistencia ni reinicios del servicio. Los picos inferiores a 400 MiB aquí no acreditan el umbral en la imagen completa; volver a medir CPU, plazo y memoria antes de ratificar el despliegue.

## Reproducción

Desde `backend/`, en PowerShell:

```powershell
$env:TRASU_TEST_QPDF_PATH = 'C:\Program Files\qpdf 12.4.2\bin\qpdf.exe'
npm test -- --runInBand --runTestsByPath src/modules/documents/document-pdf.validation.spec.ts
```

Desde la raíz, en Docker Linux local (`<escenario>`: `smoke`, `max`, `max-auth`, `heavy`, `heavy-pair`, `heavy-uncapped`; repetir con `--cpus=1` para el contraste):

```sh
docker build -t trasu-qpdf-lab:12.4.2 -f backend/test/qpdf-lab/Dockerfile.qpdf-lab backend/test/qpdf-lab
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --memory=512000000 --memory-swap=512000000 --cpus=0.1 trasu-qpdf-lab:12.4.2 node /lab/bench.mjs max
```
