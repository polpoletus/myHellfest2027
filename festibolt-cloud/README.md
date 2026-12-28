# FestiBolt Cloud — fase 1 (LAB)

28/12/2026. Acuerdo de seguir Kilaro como referencia técnica según confirmación del responsable de FestiBolt. Este directorio es un laboratorio separado: **no se importa desde la PWA de producción, no configura un proyecto remoto y no sincroniza datos personales**.

## Qué se prepara

- Supabase Auth (identidades verificadas e invitación explícita). Proyecto de FestiBolt independiente de Kilaro: no copiar credenciales ni datos.
- PostgreSQL con esquema privado, RLS en todas las tablas y denegación de acceso directo. Dos funciones RPC estrechas, con identidad derivada de Auth y cotejada con la cuenta esperada por el cliente; cada consulta se limita al propietario. No se aceptan rol ni propietario como autorización del cliente.
- Primera prueba de registros privados: preferencias de artista, preferencias de actuación y conciertos. UUID de operación y revisión esperada; conflicto sin sobrescritura, recibo idempotente, borrado lógico y lectura incremental paginada.
- Adaptador JavaScript sin estado ni configuración; no persiste credenciales, no envía automáticamente, no modifica el almacenamiento local. Los identificadores de revisión y cursor son cadenas decimales para evitar pérdidas de precisión.

Es un transporte de prueba, no el modelo relacional final de toda FestiBolt; los payloads JSON son acotados, sin validación específica de dominio todavía. No incluye catálogo global, cuentas compartidas, Friends, gastos, archivos, registro público ni interfaz de autenticación.

## Fase 2: importación voluntaria y cola recuperable (LAB)

- Importador selectivo de una copia exportada `myFestival.backup.v1` (sin lectura directa de localStorage). Valida tipos e identificadores, preserva IDs originales, excluye notas y secciones no soportadas, detecta fechas y conciertos duplicados.
- Inventario paginado de la nube y previsualización: nuevo, idéntico, conflicto o eliminado remotamente. Sólo los nuevos pueden encolarse; revisión esperada 0 impide sobrescribir un registro aparecido después de la previsualización.
- Cola por proyecto y cuenta, con confirmación explícita, transacción IndexedDB preparada, identificador de operación conservado, conflicto terminal y recuperación/reintento explícitos. No sincronización automática ni subida de datos reales.
- Pruebas JavaScript de importación, fallos de almacenamiento, cambio de sesión, respuesta perdida tras commit y recorrido completo con backend simulado.

Véase [contrato de importación y cola](docs/import-and-queue.md).

## Validación reproducible

1. En un checkout aislado, ejecutar `node --test tests/*.test.mjs` (Node 20+).
2. Crear un entorno Supabase **local desechable** y una configuración `supabase init` allí, conservando las migraciones. Verificar que la URL es local y no se ha enlazado ningún proyecto remoto.
3. Iniciar el entorno, aplicar la migración a la base vacía, ejecutar `psql -v ON_ERROR_STOP=1 "$LOCAL_DB_URL" -f supabase/tests/pilot_contract.sql`. Solo usa identidades sintéticas y rollback.
4. Si pasa, repetir con dos sesiones Auth reales en un proyecto de pruebas nuevo, no Kilaro. Confirmar correo, admitir las dos cuentas desde administración, mantener alta pública e invitaciones automáticas cerradas.
5. Verificar mediante HTTPS/RPC la matriz SQL, dos peticiones concurrentes, aislamiento de medios, cierre de sesión y credenciales revocadas. Validar restauración antes de usar cuentas reales.

Resultado local: 28/28 pruebas Node. El almacén de pruebas de la cola es un sustituto transaccional en memoria; la prueba de IndexedDB real (`tests/browser-storage-contract.html`, servida por localhost) está preparada, no ejecutada. La prueba SQL tampoco se declara ejecutada. Las pruebas simuladas no demuestran RLS, concurrencia real, persistencia física ni JWT.

## Antes de conectar la beta

Véase [decisión y plan de integración](docs/integration-plan.md). Cualquier error de autorización, importación o pérdida de datos bloquea la activación del piloto. No modificar la beta publicada ni ejecutar migraciones sobre Kilaro.
