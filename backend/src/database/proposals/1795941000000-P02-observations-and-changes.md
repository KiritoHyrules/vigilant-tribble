# P-02 · Observaciones, anclas y cambios (propuesta)

> Borrador inicial. La [propuesta consolidada](../../../../docs/i4-be-009b-decisions.md#p-02--evidencia-pdf-y-subsanación-parcial) concreta el perfil de anclaje y el [SQL candidato](1795941000000-P02-observations-and-changes.sql).

- `observation`: UUID, decisión de observación (FK restrictiva), fundamento y ancla verificable. Revisión, autor, instante y versión exacta se recuperan de la decisión y del sometimiento. Una decisión favorable no puede tener observaciones. Si el sometimiento tiene objetivo granular, resolverlo también sobre su instantánea.
- `observation_aspect`: observación y clave de aspecto comprobada dentro de su ancla. El formato y la granularidad de ambas claves quedan abiertos.
- `subsanation_change`: identificador local al registro de linaje y evidencia sobre la instantánea exacta de la sucesora. `observation_change_aspect` enlaza el cambio con un aspecto de una observación del antecedente, con FKs compuestas para impedir cruces. Indexar la relación también por observación para consultar el mismo mapa en ambos sentidos.
- La cobertura se deriva de la unión de los aspectos enlazados. Los restantes siguen pendientes; no se reescribe la observación de origen. El servicio debe validar y registrar decisión, observaciones y aspectos juntos; para una subsanación, registrar versión, linaje y vínculos juntos.

Pendiente (I4/I1 con I3): localizador, unidad verificable de cambio y prueba por aspecto. Usar `DocumentAnchorEvidence` y `DocumentChangeEvidence` con versión, contador y SHA-256 exactos. Sin DDL ni adaptador en este incremento.
