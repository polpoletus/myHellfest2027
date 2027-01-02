# Recuperación controlada del LAB — 28/12/2026

**Actualización:** las migraciones sexta y séptima, el inventario independiente y la validación real de Auth/HTTPS se detallan en [preintegración y procedimiento operativo](preintegration-real-qa.md). Los pasos históricos de este documento se complementan con ese protocolo.

La quinta migración añade una barrera de recuperación (`epoch` UUID) y una cuarentena de accesos. Corrige los dos fallos reproducidos en [el ensayo histórico](qa-recovery.md) **cuando se sigue este procedimiento**. Una restauración integral también restaura la propia barrera: no hay detección automática de una restauración que se abra sin pasar por el protocolo.

## Procedimiento obligatorio de operación

1. Mantener un inventario vigente, independiente de la copia que se restaurará, de admisiones, bajas, permisos y sesiones. Debe estar protegido, tener trazabilidad, acceso restringido y validación por responsable. No guardar datos personales, tokens ni credenciales en GitHub. Si no está disponible, mantener el acceso cerrado. El inventario permanente externo todavía no está implantado; el ensayo usa una decisión externa en memoria.
2. Restaurar **siempre en una instancia aislada y sin tráfico de clientes**. Si la copia precede a la quinta migración, aplicar primero la migración en aislamiento. No realizar una restauración expuesta ni usar la PWA de producción para probar.
3. Como administrador de PostgreSQL, ejecutar `select festibolt_private.recovery_begin();` y confirmar la transacción antes de cualquier reapertura. Registrar el nuevo UUID de recuperación. El procedimiento cierra todas las admisiones, elimina roles de operador, archiva grupos, revoca membresías y desactiva permanentemente los RPC de sincronización v1 para esa historia. Las RPC de la aplicación quedan bloqueadas durante la cuarentena; las transacciones en curso se coordinan con el bloqueo de la fila de control.
4. Revisar identidades, bajas, sesiones de Auth, credenciales y permisos contra evidencias independientes. Revocar las sesiones incompatibles y rotar credenciales cuando proceda según el procedimiento de Supabase; la migración no realiza estas acciones de Auth. Reconstruir los roles de operador, grupos y membresías exclusivamente tras revisión separada. No confiar en el estado restaurado como fuente de autorización.
5. Como administrador, ejecutar `select festibolt_private.recovery_finish(<nuevo UUID>, <array UUIDs revisados>);` con parámetros tipados; confirmar. Un array vacío mantiene el piloto sin usuarios admitidos. Un inventario nulo, duplicado, desconocido o sin identidad confirmada se rechaza. Si falla cualquier control, mantener instancia aislada. Verificar denegación del usuario revocado y de la época antigua antes de reabrir.
6. Los clientes v2 deben fijar la época en la conexión y aislar el estado durable por proyecto, cuenta y época. Ante cambio, detener envíos y lecturas incrementales, conservar la cola antigua, descargar una instantánea completa desde cursor cero en el nuevo ámbito y usar `reviewRecoveredQueue` para comparar. Nunca reenviar automáticamente operaciones antiguas aunque coincidan revisión y cursor. La decisión explícita del usuario produce una operación nueva en la época nueva.
7. Solo abrir a clientes v2 compatibles después de validar los permisos y las pruebas. Las RPC v1 siguen habilitadas al instalar la migración para conservar compatibilidad con el LAB anterior, pero se bloquean al rotar. Retirar v1 y conectar el adaptador v2 a la interfaz antes del piloto real.

## Validación reproducible

- `node --test tests/*.test.mjs`: 103 casos, incluidos los nuevos casos de época y revisión de cola.
- `FESTIBOLT_TEST_DEPS="$PG17" node tests/real-sql-runner.mjs` y repetir con `$LAB`: diez contratos SQL, 32 tablas privadas RLS, 130 denegaciones sobre 26 RPC. Las pruebas SQL revierten sus datos.
- `FESTIBOLT_TEST_DEPS="$PG17" node qa/recovery-fixed.mjs` y repetir con `$LAB`: restauración física del directorio de datos de PGlite en instancia nueva. Después de perder el historial, B sigue denegado (también se elimina su rol de operador). Se reproduce el mismo cursor/revisión con valor remoto 6; el antiguo dispositivo con base 8 y edición pendiente 9 no puede ni descargar incrementalmente ni enviar. Su cola permanece; un cliente nuevo obtiene 6, la revisión señala conflicto, y solo una edición nueva confirmada a 7 se aplica.
- `qa/recovery-guard.sql`: ensayo transaccional de los controles de servidor, cuarentena, permisos administrativos y reapertura selectiva. No es una restauración del proyecto alojado.
- `qa/restore-local.mjs --strict`: reproducer histórico sin quinta migración, debe seguir mostrando los fallos originales; no es una regresión de la nueva solución.

## Pendiente antes de permitir datos reales

Inventario externo operativo, ensayo de restauración extremo a extremo en Supabase desechable con Auth y HTTP reales, integración del flujo v2 y revisión manual de colas en PWA, comprobación de sesiones/credenciales posteriores a restauración y ensayo de recuperación de permisos de grupos y operadores. La PWA publicada y Kilaro quedan fuera del cambio. La corrección no recupera cambios que no estén en la copia ni da garantías de RPO/RTO.

## Resultado alojado (FestiBolt-LAB)

Migración `recovery_guard` instalada como versión remota `20261228105509` (archivo de repositorio `20261228000500_recovery_guard.sql`). Se repitieron los diez archivos SQL con éxito en Supabase: 26 RPC y 130 denegaciones, 32 tablas privadas y sus permisos, catálogo (48 casos), páginas de sincronización (425 registros sintéticos), foro, privacidad y recuperación. Los escenarios de recuperación alojados se ejecutaron con transacción revertida; no se restauró la base alojada. En Chromium se repitieron 8 escenarios de interfaz y 9 de dos perfiles persistentes con PostgreSQL 17.5, sin fallos.
