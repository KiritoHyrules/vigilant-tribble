# P-03 · Rondas, linaje y edición (propuesta)

> Borrador inicial. La [propuesta consolidada](../../../../docs/i4-be-009b-decisions.md#p-03--identidad-y-transacciones-candidatas) concreta las cardinalidades, transacciones y el [SQL candidato](1795942000000-P03-rounds-and-lineage.sql).

- El núcleo identifica un sometimiento y una tarea por sus IDs; solo asegura una decisión por tarea existente. No fija unicidad por versión/etapa, identidad de ronda, reglas de reintento ni cardinalidad de sucesoras.
- `subsanation_lineage`: referencia a la decisión observada de origen y a la instantánea de destino (versión, revisión, SHA-256); ambas del mismo proyecto mediante FKs compuestas. Excluir el autoenlace y exigir que la sucesora tenga número posterior. El alcance del correlativo y cuántas sucesoras se pueden registrar para el origen requieren ratificación.
- Si una subsanada con traza puede editarse, conservar los bytes de la instantánea trazada o registrar una nueva versión; guardar solo el hash histórico no preserva el contenido. Una proyección solo puede usar un mapa ligado a los mismos ID, revisión y hash que muestra. No heredar revisiones ni decisiones por parentesco.
- Arbitraje propuesto para nuevas actuaciones: bloqueo de expediente, luego de proyecto/versión/tarea cuando corresponda; releer el preestado bajo bloqueo. Completar la prueba de aprobación frente a observación en ambos órdenes cuando se acuerde P-02.

Pendiente (I1/I4 con I3): claves de ronda, sucesoras, numeración, reintentos y edición con traza. Sin DDL en este incremento.
