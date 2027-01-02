# Contrato de importación y cola inicial (LAB, 28/12/2026)

No se importa ningún dato personal ni se modifica la aplicación publicada. Este incremento se integra únicamente en la rama de laboratorio. No habilita cuentas, sincronización continua ni restauración remota. 

## Flujo de datos previsto

1. El usuario elige la copia JSON exportada por la aplicación mediante su propio mecanismo de copias (`fbBackupData`, build season-20261223-5). Este export materializa el journal; leer solamente los cuatro valores base podría perder cambios. El importador no lee ni altera localStorage.
2. `prepareBackupImport` analiza el formato `myFestival.backup.v1`, informa qué filas son compatibles, rechazadas, vacías y qué campos/secciones quedan fuera. No convierte ni deduce IDs, no corrige fechas invalidas automáticamente y no fusiona homónimos. Los límites de tamaño y número de registros son defensivos para el LAB.
3. `pullInventory` lee la cuenta actual por páginas usando RPC sin escribir. Aborta si falla una página o el cursor no avanza. La nube puede cambiar durante la lectura; no es una instantánea transaccional multi-página.
4. `classifyImport` compara por identidad exacta y contenido. Solo los registros nuevos son elegibles. Los idénticos no se duplican; los conflictos y tombstones se mantienen para revisión, sin reemplazar o resucitar valores.
5. Con la confirmación explícita del proyecto y UID de destino, la cola guarda una selección de nuevos registros con UUID de operación antes del envío. No lee ni borra el fichero de origen; las secciones omitidas deben conservarse en esa copia. El cliente no debe presentar la migración parcial como una migración completa.
6. Cada envío es explícito. Revisión 0 en toda creación impide sobrescribir una fila creada después de la previsualización, siempre que el servidor aplique la migración inicial correctamente. Si se pierde la respuesta, se preserva el estado incierto y se bloquean nuevos envíos hasta revisar/reintentar el mismo UUID y payload.

## Alcance de campos

| Entidad | Clave de registro | Campos admitidos |
| --- | --- | --- |
| Preferencia de artista | ID exacto de la copia (incluye claves históricas `name:` y `id:`) | Favorite, wishlist, seen, listened, rating, songs, albums |
| Prioridad de actuación | Tupla JSON, festival + ID de actuación | priority |
| Concierto manual | ID exacto del concierto | title, date, artists, venue, city, status, rating |

Los campos conservan los nombres en minúsculas del cliente existente. Las notas libres, las porras, las preferencias de sesión, el historial detallado de actuaciones, los datos de viaje, gastos, borradores, grupos, perfiles y catálogo personalizado no entran en este transporte. Se informan las exclusiones, pero tampoco se convierte automáticamente un identificador histórico en un identificador global. La copia permanece íntegra. La importación se limita a registros nuevos; no es sincronización bidireccional.

## Cola y fallos

- `createImportOutbox` exige proyecto y cuenta explícitos y un transporte vinculado al mismo par. Se verifica el ámbito activo antes de reclamar una operación y antes de enviar. Supabase deberá verificar el UID con el token: una etiqueta local de proyecto no acredita el servidor real. No conectar un cliente a proyectos arbitrarios.
- `openIndexedDBOutbox` ofrece una transacción de lectura/escritura por ámbito, que resuelve al confirmar el commit. El sustituto `createMemoryOutboxStore` se usa solo para pruebas, no como respaldo silencioso si IndexedDB falla.
- Dos consumidores no pueden reclamar simultáneamente una operación en el modelo transaccional. En navegador real queda pendiente verificarlo. Una recuperación explícita marca la operación en curso como incierta y el reintento conserva el UUID. Una respuesta tardía no modifica la operación reclamada por un intento diferente.
- Los conflictos son terminales en este flujo, no se resuelven por último escritor. El error de red o respuesta inválida no demuestra que la escritura haya fallado. Si falla el guardado del recibo, se conserva la operación en curso hasta que se recupere manualmente.
- La cola no se cifra y conserva payloads incluso al completar el envío en este LAB. El mismo origen puede leer IndexedDB: el espacio por cuenta/proyecto es organización lógica, no protección contra scripts del mismo origen. Antes de usar datos reales se necesita política de retención/limpieza, protección local, cierre de sesión, revisión del Service Worker y autorización de producción.
- No se ejecutan nuevos reintentos tras restauración del servidor hasta resolver la generación/epoch con evidencia externa. No hay detección general de rollbacks de Supabase todavía.

## Evidencias y puertas

Ejecutado: `node --test tests/*.test.mjs`, 28/28 (7 transporte previo, 8 importación, 11 cola, 2 recorridos integrados). Los tests integrados simulan el RPC, incluyendo pérdida de respuesta después del commit y una escritura remota entre previsualización y envío.

Preparado pero NO ejecutado: `tests/browser-storage-contract.html` para IndexedDB real con dos conexiones y recuperación de una reclamación persistida. Desde la raíz de la rama LAB, iniciar un servidor local (`python -m http.server 8765`) y abrir `http://localhost:8765/festibolt-cloud/tests/browser-storage-contract.html`. La prueba usa una base local de nombre aleatorio, datos ficticios y no llama a Supabase. El navegador no estaba disponible en el entorno de ejecución; la prueba exige resultado PASS antes de integrarla.

Pendiente: aplicar SQL y validar RPC/RLS/Auth con dos sesiones auténticas, validación de payload por dominio en servidor, prueba de concurrencia física, rendimiento con grandes copias, protección local, epoch/recuperación, interfaz de importación, integración con journal y caché PWA. No se autoriza publicar ni usar datos reales hasta superar esas puertas.
