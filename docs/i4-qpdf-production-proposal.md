# qpdf 12.4.2 · Propuesta para PR #39 / BE-016

I1 ratificó qpdf sujeto a su integración en la imagen de producción. El PDF
aceptado conserva sus bytes originales, SHA-256 y máximo **10 485 760 bytes**.

## Versión y artefactos

[Release upstream `v12.4.2`](https://github.com/qpdf/qpdf/releases/tag/v12.4.2),
con SHA-256 fijado en código de build/CI una vez coordinada la integración:

| Destino | Artefacto | SHA-256 |
|---|---|---|
| Linux/Docker Bookworm | `qpdf-12.4.2.tar.gz` | `8a58af5b6141319287c1883bec8bd1bd545b7567b7fc5e6ce5d25a1c85f36397` |
| Windows x64 nativo | `qpdf-12.4.2-mingw64.zip` | `773d2fa0c7d161e2271430734338e560a07b25d0edf11ceee8e53de435012766` |

Contrastar los hashes con el manifiesto firmado de upstream al fijar o
actualizar la versión; abortar ante discrepancia. Windows: extraer el ZIP
completo y seleccionar `bin\qpdf.exe` por ruta absoluta; no resolver por `PATH`.
Validar en ambos sistemas que la primera línea de `qpdf --version` diga
`qpdf version 12.4.2`, también al arrancar si se habilita el proveedor.

## Política de admisión

1. En el mismo temporal privado y sin shell, ejecutar `qpdf --is-encrypted
   <ruta>`: `0` → rechazar **todo** PDF cifrado con `400`, incluso si abre con
   contraseña vacía o solo tiene restricciones de propietario; `2` → pasar al
   chequeo estructural, sin aceptar por ese código solo. No pedir contraseñas
   ni descifrar. `--is-encrypted` ignora otros modos de la CLI.
2. Ejecutar por separado `qpdf --suppress-recovery --check <ruta>`. Aceptar solo
   `0`; `2`/`3` por errores de PDF o advertencias → `400`. Sin reparación ni
   reescritura. No registrar stdout/stderr del PDF ni rutas de temporales.
3. Binario ausente/incompatible, fallo de lanzamiento, señal, timeout, tope de
   salida o fallo de limpieza → `503` saneado. Un fallo de asignación detectado
   también es `503` (validar el diagnóstico de la compilación fijada; ante un
   fallo indistinguible del proceso, nunca aceptar el PDF).

## Presupuesto y Docker (coordinar con BE-016)

- **1 operación documental con contenido activo por instancia, sin cola**:
  adquirir el cupo antes de almacenar multipart en memoria o leer bytes de la
  base, y liberar al cerrar la respuesta y limpiar el temporal. En saturación,
  `503`. Los dos procesos qpdf son secuenciales bajo el mismo cupo. Un solo
  proceso Nest en la imagen. Validar el PDF antes de tomar bloqueos de negocio
  y revalidar atribución/preestado en la transacción de escritura.
- **5 s acumulados de procesos qpdf por PDF** (plazo monotónico, segunda fase
  usa el saldo); máximo **64 KiB por canal y ejecución**. Terminar y esperar al
  hijo antes de liberar el cupo. Usar temporal privado, nombre fijo interno y
  un entorno reducido sin credenciales de la aplicación.
- **Linux: 128 MiB de espacio virtual por proceso qpdf**, con lanzador
  `/usr/bin/prlimit --as=134217728:134217728 --core=0:0 -- /opt/qpdf/bin/qpdf …`
  invocado por argumentos, no por shell. Es `RLIMIT_AS`, no un límite RSS;
  10 MiB de entrada o `maxBuffer` no limitan la descompresión. Windows nativo
  aplica el mismo cupo y plazo; para probar el límite Linux de producción desde
  Windows, usar Docker Desktop con contenedores Linux.
- En el Dockerfile de BE-016, **tras coordinación**, añadir etapa `qpdf-build`
  con la misma base `node:24-bookworm-slim` fijada por digest que el runtime y
  fijar el snapshot Debian de ambas. Verificar el tarball antes de extraerlo;
  usar `build-essential`, `cmake`, `zlib1g-dev`, `libjpeg62-turbo-dev`,
  `libssl-dev`; compilar con `CMAKE_BUILD_TYPE=Release`, `BUILD_DOC=OFF`,
  `BUILD_SHARED_LIBS=OFF`, `BUILD_STATIC_LIBS=ON`, `REQUIRE_CRYPTO_OPENSSL=ON`.
  Copiar solo `build/qpdf/qpdf` a `/opt/qpdf/bin/qpdf`, root:root y `0755`.
  Confirmar dependencias runtime con `ldd` (`zlib1g`, `libjpeg62-turbo`,
  `libssl3`, runtime C++; `util-linux` para `prlimit`) y ejecutar `--version`
  con el lanzador y como usuario `node`. Sin toolchain en runtime ni fallback
  a otra versión. Mantener el PDF a 10 MiB (el límite de 12 MiB de nginx incluye
  el envoltorio multipart).

**Gate antes de producción:** en Windows y Linux comprobar PDF válido,
cifrado con contraseña y con contraseña vacía, reparable, y bytes/hash
intactos. En imagen local con `--memory=512000000 --memory-swap=512000000
--cpus=0.1`, probar un PDF válido de 10 MiB y archivos de alto consumo bajo
carga simultánea de login/lectura. Un segundo documento recibe `503`; el
servicio no se reinicia, no persiste rechazos y mantiene `memory.peak` ≤
400 MiB y cero `oom_kill` en cgroup. Son criterios propuestos, no mediciones
ya realizadas. El código de BE-009a se cambia en PR #39, no en PR #42.
