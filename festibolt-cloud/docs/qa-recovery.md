# Validación ampliada de FestiBolt-LAB

**Registro histórico previo a la quinta migración.** Las incidencias descritas aquí motivaron la [corrección y protocolo de recuperación controlada](recovery-protocol.md). Los resultados de la corrección se documentan allí.

28 de diciembre de 2026. Código del LAB en la PR 4, revisado sobre el commit 330868d. Las pruebas nuevas afectan al laboratorio aislado. La beta pública sigue sin conectarse a Supabase.

**Decisión recomendada. Mantener el piloto cerrado a datos personales.** Al restaurar una copia anterior se recuperan permisos retirados después de la copia. Además, una edición pendiente puede sobrescribir un dato distinto sin que se detecte el conflicto. Ambos efectos se reprodujeron en dos motores locales. El ensayo no restauró el proyecto alojado.

## Evidencias en Supabase

Proyecto FestiBolt-LAB activo en Frankfurt, PostgreSQL 17.12. Las 37 funciones SQL propias de los esquemas público y privado coinciden en el contenido de su cuerpo con las cuatro migraciones de la rama. Se conservan las distintas versiones de migración registradas por el conector. Véase [historial de la instalación y de las primeras pruebas](validation-real-lab.md). Las dos pruebas HTTP anteriores suman 50 comprobaciones con cuentas QA y sesiones reales. Los resultados siguientes se contabilizan aparte.

En el servidor alojado pasaron **9 de 9 archivos SQL**. Se ejecutaron las cuatro pruebas de contrato y las cinco ampliaciones con el rol de cliente cuando correspondía, identificadores sintéticos y transacciones revertidas. Las pruebas SQL fijan la identidad de sesión en PostgreSQL. La autenticación, las firmas de los JWT y la red quedan fuera de estas nueve pruebas.

| Archivo | Evidencia |
|---|---|
| Cuatro contratos de supabase/tests | Sincronización, perfiles y relaciones, foro, catálogo y operaciones. En el contrato de comunidad se cuenta exclusivamente la moderación del usuario ficticio de esa prueba para evitar contar denuncias anteriores. |
| [authorization.sql](../qa/authorization.sql) | 31 tablas con RLS y sin privilegios directos comprobados para anon, authenticated y service_role. Los 23 procedimientos de la aplicación devolvieron la denegación esperada en 115 llamadas, cinco escenarios por función. Se probaron admisión retirada, cuenta distinta, correo sin confirmar, ausencia de invitación y ausencia de identidad. Las comprobaciones ejercitan el control inicial de acceso con los demás argumentos nulos. |
| [catalog-extended.sql](../qa/catalog-extended.sql) | 48 casos. Impide que el autor apruebe su lote, rechaza fechas y referencias incorrectas, conserva homónimos, verifica seis abortos sin cambios parciales, cancelaciones y cambios de generación. Acepta 100 elementos por lote y rechaza 101. Se recuperaron los 104 elementos en páginas de 100 y 4. |
| [sync-pages.sql](../qa/sync-pages.sql) | 425 registros sintéticos, en páginas de 200, 200 y 25. Comparación de identificadores, orden y contenido. Modificaciones incrementales, borrado lógico, conflicto tardío y reintento con el mismo recibo. Se comprobaron los umbrales de 200 caracteres por clave y 32.768 bytes JSON en SQL. El adaptador de cliente tiene un límite propio inferior. |
| [forum-extended.sql](../qa/forum-extended.sql) | 12 escrituras admitidas en la ventana de un minuto, decimotercera rechazada, reintento idéntico aceptado. Paginación de 14 mensajes y 12 avisos. Recuento de 11 sin leer tras una lectura. Al revocar la membresía desaparecen el grupo y sus avisos para el antiguo miembro. |
| [privacy-extended.sql](../qa/privacy-extended.sql) | Seis cuentas temporales. Preferencias iniciales, conflictos y seis entradas inválidas. Solicitudes de exportación y borrado, separación de operadores, revisión exclusiva, cancelación, límite de cinco peticiones y recuperación de cuota al simular 25 horas. Historial de 20. Solo se tramitan solicitudes. Falta generar y entregar la exportación y ejecutar la supresión. |

Una consulta independiente comparó 20 recuentos y valores antes y después de las pruebas. Coincidieron todos. Permanecieron tres usuarios QA, dos admisiones, cero sesiones abiertas, un registro privado, cuatro recibos de sincronización, un grupo, un hilo, dos mensajes, una notificación, una denuncia y su auditoría, cuatro recibos de comunidad y ningún elemento de catálogo, propuesta, rol de operador o solicitud de privacidad. La generación siguió en cero. No se contrató ningún servicio ni se activó el envío de avisos externos.

## Ensayos locales reproducibles

| Entorno | Qué se comprobó |
|---|---|
| Node 24 | 101 pruebas correctas sin omisiones. |
| PGlite 17.5 y 19.0 | En cada motor se aplicaron las cuatro migraciones desde cero, pasaron los nueve archivos SQL y se verificó la reversión de los datos de prueba. |
| Chromium 158 | 8 de 8 escenarios de las interfaces de laboratorio e IndexedDB, sin errores JavaScript. |
| [Dos perfiles persistentes de Chromium](../tests/browser/offline-qa.mjs) | 9 de 9 escenarios en cada motor. Dos procesos, almacenamiento independiente y una cuenta sintética. Un perfil pierde red mientras el otro escribe. Se comprobó reinicio, recuperación de la cola, pérdida de respuesta después de guardar, reintento exacto, conciliación de campos, conflicto manual, borrado y reanudación entre páginas. Por ejecución se recibieron 14 solicitudes de escritura, 12 recibos únicos, 9 cambios y 3 conflictos. La red de prueba usa localhost y las llamadas a PGlite se serializan. |
| [Catálogo de 8.000 artistas](../qa/scale-catalog.mjs) | PostgreSQL local 17.5. Ochenta propuestas de 100 por editor y revisor distintos y 80 páginas de lectura. Coincidieron datos, nombres, URL, orden e identificadores, incluso con 4.000 pares de homónimos. Se usaron datos ficticios. El tiempo local no estima el rendimiento en la nube. |

## Incidencias de recuperación

[Ensayo de restauración](../qa/restore-local.mjs) con una copia comprimida del directorio de datos de PGlite y una instancia nueva. Se verificaron siete tablas, recibos, borrado lógico, permisos de lectura, revisión de solicitudes y rechazo de un cursor adelantado. Se simularon las identidades y el almacén del dispositivo. Se usaron las funciones reales del LAB y el motor de sincronización.

1. **Permisos antiguos.** La cuenta B estaba admitida al crear la copia. Su baja posterior impidió el acceso. Tras la restauración volvió a poder leer sus datos y acceder a su cola de operador. El servicio necesita contrastar las bajas y permisos contra un registro independiente de la copia antes de reabrir el acceso.
2. **Datos desactualizados y sobrescritura.** Con una valoración de 8, el cliente tenía el cursor 4 y la revisión 2. Dejó un cambio a 9 pendiente. Tras restaurar, otra edición alcanzó el mismo cursor y revisión con una valoración de 6. La descarga incremental devolvió cero cambios, el dispositivo siguió mostrando 8 y el servidor aceptó el 9 sin avisar. El modo estricto terminó con código 2 en ambos motores por la readmisión, la divergencia y la sobrescritura.

**Contención ensayada en una segunda copia aislada.** Se suspendieron admisiones, se revisó el acceso de A con una decisión externa simulada y se reprodujo el valor 6 sin conectar clientes. Con el envío de ediciones bloqueado en el servidor, B quedó excluida y la escritura antigua fue denegada. Un cliente nuevo descargó desde cero. Al comparar base 8, edición 9 y valor remoto 6, surgió un conflicto explícito y se conservó el 6. Es un ensayo manual en memoria. Sigue pendiente incorporar una generación de restauración verificada en servidor, un registro externo de bajas, la revisión de colas y la reapertura controlada para todas las funciones. Hasta disponer de ese mecanismo, evitar el reenvío de ediciones después de recuperar una copia.

## Reproducción sin credenciales

Instalar las dependencias externas del [procedimiento local](validation-real-lab.md#reproducción-local-linux-node-24-sin-credenciales) en los directorios LAB y PG17. Desde la raíz del repositorio ejecutar en un entorno desechable.

```sh
node --test festibolt-cloud/tests/*.test.mjs
FESTIBOLT_TEST_DEPS="$LAB" node festibolt-cloud/tests/real-sql-runner.mjs
FESTIBOLT_TEST_DEPS="$PG17" node festibolt-cloud/tests/real-sql-runner.mjs
FESTIBOLT_TEST_DEPS="$LAB" FESTIBOLT_TEST_OUTPUT="$LAB" node festibolt-cloud/tests/real-browser-runner.mjs
FESTIBOLT_TEST_DEPS="$LAB" node festibolt-cloud/tests/browser/offline-qa.mjs
FESTIBOLT_TEST_DEPS="$LAB" FESTIBOLT_TEST_PG="$PG17" node festibolt-cloud/tests/browser/offline-qa.mjs
FESTIBOLT_TEST_DEPS="$PG17" node festibolt-cloud/qa/scale-catalog.mjs
FESTIBOLT_TEST_DEPS="$PG17" node festibolt-cloud/qa/restore-local.mjs --strict
FESTIBOLT_TEST_DEPS="$LAB" node festibolt-cloud/qa/restore-local.mjs --strict
```

Ejecutar los dos ensayos estrictos por separado si la consola se detiene al primer error. Los scripts SQL necesitan un catálogo inicial vacío y una cola de privacidad sin solicitudes activas. No usar con datos de producción.

## Avisos abiertos y alcance

Los controles de seguridad, rendimiento y salud de Supabase aparecen completos y sin incidencias críticas en la consulta del 28/12. Se mantienen los avisos sobre [funciones con permisos elevados para usuarios autenticados](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable), [función de plataforma accesible al rol anónimo](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable) y [protección de contraseñas filtradas desactivada](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection). Los controles SQL no sustituyen una revisión de permisos por operación. Quedan 27 observaciones de [tablas privadas con RLS sin política](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy), 23 de [claves foráneas sin índice](https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys) y 2 de [índices sin uso](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index).

La herramienta local adicional de dos sesiones de una cuenta QA pasó 18 comprobaciones con Auth y HTTP simulados, además del caso de credenciales inválidas. Queda pendiente su ejecución real con el titular de la cuenta. Cerrar una sesión y rechazar la renovación es distinto de verificar la caducidad de un JWT de acceso ya emitido. Véase [comportamiento de cierre de Supabase](https://supabase.com/docs/guides/auth/signout).

Quedan fuera de esta validación la restauración alojada, la sincronización de la PWA publicada, los dispositivos físicos iOS/Android, la caducidad real de tokens, los correos, el almacenamiento de archivos, las notificaciones push y el tratamiento de datos reales.
