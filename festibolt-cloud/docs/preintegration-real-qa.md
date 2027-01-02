# Preintegración FestiBolt — validación real 28/12/2026

## Entornos

- FestiBolt-LAB (Frankfurt): siete migraciones; solo identidades y registros QA. La aplicación publicada no se ha conectado. Kilaro no se ha modificado.
- FestiBolt-Recovery-LAB (Frankfurt, organización Bivern): proyecto independiente creado sin contratación de servicios de pago. Contiene únicamente el esquema privado `festibolt_recovery`, una migración y el inventario inicial de autorizaciones QA. No contiene correo, contraseñas, tokens, datos del festival ni contenido del usuario.

## Seguridad y recuperación

La sexta migración comprueba el identificador de sesión autenticado contra `auth.sessions`, titular, fecha de expiración y fecha mínima de creación. Un JWT válido criptográficamente ya no basta si su sesión se ha cerrado. La reapertura de una restauración exige un login nuevo; los JWT restaurados se bloquean por la marca temporal. También se retiró la ejecución pública del helper de plataforma `rls_auto_enable`.

La séptima migración incorpora `festibolt_private.recovery_finish_reviewed`: las admisiones, operadores, grupo y miembros explícitamente revisados se reponen atómicamente. No recrea grupos ni membresías ausentes; cualquier dato contradictorio revierte la reapertura entera. Los permisos no presentes en la revisión siguen revocados. No se confía en el rol del JWT ni en permisos restaurados.

El [registro independiente](../recovery-ledger/001_inventory.sql) es privado, con RLS, sin grants de cliente, revisiones consecutivas y cadena SHA-256, pérdida de versiones detectada mediante comparación esperada y protección contra modificación/borrado/truncado. El administrador del proyecto sigue teniendo capacidad de alterar infraestructura; **no es un ledger inmutable frente a sus propios administradores**. La revisión inicial 1 se guardó tras la limpieza de cuentas de prueba y coincidió exactamente con el fuente. Se conserva solo la referencia UUID de permisos, sin credenciales ni datos personales de contenido. Las referencias UUID son sensibles y deben protegerse.

### Operación obligatoria del registro externo

1. El proyecto de registro **nunca se restaura con la copia de FestiBolt-LAB**. Con permisos de operador restringidos, ejecutar `recovery-ledger/export-inventory.sql` en el proyecto principal. Comparar contra la última revisión del registro independiente; no publicar los resultados en Git/Drive.
2. Para cambios de autorización, acordar primero la decisión externa, preparar inventario completo y anexar con `festibolt_recovery.append_inventory(source_ref, expected_revision, purpose, inventory)` usando el proyecto independiente y parámetros seguros. Aplicar después el cambio correspondiente al proyecto fuente y reconciliar. Una revocación urgente nunca debe esperar un fallo del registro: revocar en fuente y mantener recuperación cerrada hasta rectificar el registro. Las altas no deben aplicarse si el registro no está disponible. Este proceso es manual y de dos operadores; no hay una transacción distribuida entre proyectos ni sincronización automática.
3. Restaurar en aislamiento, aplicar las migraciones ausentes, ejecutar `recovery_begin()` y conservar el nuevo UUID. Obtener la última revisión directamente del registro independiente, confirmar que no falta ninguna decisión posterior y revisar identidades contra fuente externa autorizada. Mantener cerrado si no hay evidencia fresca.
4. Preparar listas positivas: `p_accounts` UUID array revisado; `p_operators` [{account_id,role}]; `p_groups` [{group_id,owner_id}]; `p_members` [{group_id,account_id,role}] solo con usuarios admitidos y grupos explícitamente reabiertos. Llamar a `recovery_finish_reviewed(new_epoch, reviewed_accounts, reviewed_operators, reviewed_groups, reviewed_members)` como administrador, nunca desde el cliente. Si se desconoce algún permiso, omitirlo; un array vacío es válido. Confirmar los rechazos y exigir login nuevo. No reabrir permisos de amistades u otras funciones aún no expuestas sin su propio contrato.
5. Cliente v2: `recovery-session.mjs` persiste la época y conserva el historial separado por proyecto/cuenta. Ante cambio, exige descargar la nube de cero, revisar conflictos y confirmar sin reenvío. La demo `lab/recovery.html` usa API real en LAB, solo QA, sesión en memoria, cola IndexedDB. No está importada por la PWA; no implementa refresco automático de sesión, importación de datos reales ni almacenamiento cifrado. Los usuarios deben iniciar sesión otra vez si caduca.

## Evidencias de la ejecución

| Prueba | Resultado | Tipo |
|---|---:|---|
| JavaScript | 105/105 | Node |
| SQL, PostgreSQL 17.5 | 12/12 | PGlite local, Auth simulado |
| SQL, PostgreSQL 19.0 | 12/12 | PGlite local, Auth simulado |
| SQL FestiBolt-LAB | 12/12 | servidor alojado, fixtures y rollback |
| Denegaciones / tablas RLS | 130/130 / 32 | contratos SQL, 26 RPC |
| Recuperación física | 2/2 | directorio PGlite restaurado; sesión restaurada rechazada |
| Dos perfiles persistentes | 9/9 | Chromium, IndexedDB y HTTP loopback |
| QA HTTP real | 35/35 | GoTrue y PostgREST alojados, dos cuentas temporales y tres sesiones |
| UI móvil QA | 6/6 | Chromium 390×844, IndexedDB real, relay HTTP hacia Supabase real, sin respuestas simuladas |
| Inventario externo | 9 comprobaciones | servidor independiente, rollback y baseline exacta |
| Permisos de recuperación | PASS | rollback si rol inválido, revisión de grupo, degradación de moderador, revocación no reintroducida |

`qa/hosted-http.py` prueba login, refresco, dos dispositivos, idempotencia, concurrencia, aislamiento, tombstone, rechazo de época antigua, logout local, JWT y refresh revocados; `tests/browser/hosted-recovery-ui.mjs` prueba UI real mediante relay restringido. No guarda contraseñas ni tokens en el repo. Para estas pruebas se crearon dos identidades sintéticas confirmadas por un operador SQL (sin correo real), contraseñas hash y sesiones de GoTrue reales. Se eliminaron después incluyendo registros y sesiones; se verificaron los recuentos originales: 3 usuarios QA, 2 admitidos, 1 registro, 4 recibos, 1 grupo, 2 publicaciones, 1 notificación. Archivos privados temporales eliminados.

La auditoría inicial encontró el helper de plataforma anónimo; tras la sexta migración desapareció. Persisten los avisos de 26 RPC SECURITY DEFINER autenticadas (se mantienen con autorización explícita y tests) y protección de contraseñas filtradas desactivada. No se ha habilitado una opción de pago. El registro independiente no mostraba avisos de gravedad warning en la consulta.

## Qué no se ha completado

- Restauración administrada de un backup físico en Supabase alojado. En Free no hay backups diarios gestionados; la documentación recomienda `supabase db dump` y copias externas. No se dispone de CLI/psql en este entorno ni se ha contratado un plan. Hay que programar y ensayar copia lógica de datos/roles/esquema a almacenamiento privado, con credenciales en gestor de secretos, antes de datos reales. No almacenar una copia de la base en el registro de permisos. [Documentación de backups](https://supabase.com/docs/guides/platform/backups).
- Automatizar y supervisar el registro de permisos independiente. La línea base está instalada y verificada; el protocolo sigue siendo manual. Debe impedir altas fuera del proceso y registrar cada decisión. Sin registro actualizado, no reabrir la restauración.
- Retirar RPC v1 cuando el cliente PWA v2 esté integrado; siguen habilitadas en el historial LAB actual para no invalidar harnesses existentes. Nunca reabrir tras recuperación con v1.
- Integración PWA real, refresco seguro de sesiones y revisión de todas las colas (incluida importación desde copias locales), pruebas en Android/iOS físicos, dispositivos compartidos, control de acceso a almacenamiento local, push Web Push/APNs/FCM con consentimiento y pruebas de entrega real, exportación/borrado real de privacidad y protección de contraseñas filtradas. La notificación interna se probó; no se activó push ni se contrató proveedor. Cambiar la contraseña de BD que se compartió anteriormente por chat mediante gestor de contraseñas antes de datos reales.

**Decisión:** preparado para una integración técnica en rama aislada tras revisar estos puntos, no para activar usuarios reales ni publicar la beta con acceso a Supabase.
