# Validación ejecutada del LAB — 28/12/2026

**Estado actual del LAB, 28/12/2026.** Piloto con datos reales bloqueado tras el ensayo de restauración. Véanse [resultados ampliados, incidencias y reproducción](qa-recovery.md). Se mantienen a continuación las evidencias de las distintas etapas en orden cronológico.

## Evidencia de ejecución

| Entorno | Migraciones | Contratos SQL | Tablas privadas con RLS |
|---|---:|---:|---:|
| PostgreSQL 17.5, PGlite 0.3.15 (WASM) | 4/4 | 4/4 | 31/31 |
| PostgreSQL 19.0, PGlite 0.6.4 (WASM; versión identificada por SELECT version()) | 4/4 | 4/4 | 31/31 |

Se ejecutaron los archivos completos de supabase/migrations y supabase/tests sobre bases vacías: pilot_contract, profiles_catalog_social_contract, community_notifications_contract y operations_contract. El motor ejecutó SQL, restricciones, roles, permisos, RLS, funciones y transacciones reales. El esquema mínimo auth.users y auth.uid() son sustitutos locales, con identidades y valores de sesión inyectados para evaluar la lógica de autorización. No es el servicio Supabase Auth ni valida firmas JWT. PGlite no sustituye un servidor PostgreSQL con conexiones de red independientes.

Chromium 158.0.8127.0, Playwright Core 1.62.1, escritorio 1366×900 y emulación de tamaño móvil 390×844: **8/8 escenarios, 0 errores JS en página**, tras corregir una etiqueta accesible del selector de género en operations-ui.mjs.

1. IndexedDB real: persistencia y exclusión entre dos conexiones, recuperación y recibo.
2. IndexedDB real: pérdida de respuesta simulada, reapertura, reintento con el mismo identificador y persistencia del recibo.
3. Cuenta: flujo de acceso y cierre de la demo, edición y aislamiento de dos perfiles sintéticos.
4. Comunidad: lectura de avisos, hilo privado, respuesta, notificación, denuncia, moderación y exclusión de no miembros.
5. Catálogo: propuesta, revisión independiente y publicación de artista sintético.
6. Onboarding y privacidad: preferencias, solicitud de eliminación simulada, revisión y cancelación.
7. Dos dispositivos ficticios: conflicto de revisión, conciliación de campos distintos, pérdida de respuesta y reintento.
8. Comprobación de las tres demos a 390×844 sin desbordamiento horizontal de documento; no equivale a probar un móvil físico.

El navegador ejecuta interfaces y almacenamiento reales, pero las demos 3–7 usan backend local simulado, no RPC vía Supabase. Los tests 1–2 ejercitan el almacén IndexedDB real y adaptadores/transportes simulados. Regresión Node: **101/101, cero fallos**.

## Reproducción local (Linux, Node 24, sin credenciales)

Desde la carpeta del repositorio. Paquetes de prueba externos al proyecto, no dependencias de la PWA. El runner SQL abre una instancia en memoria. El de navegador abre Chromium con un origen loopback y bloquea peticiones externas. Las capturas se escriben fuera del repo.

```sh
LAB="$(mktemp -d)"
PG17="$(mktemp -d)"
npm install --prefix "$LAB" --no-save --ignore-scripts --no-audit --no-fund @electric-sql/pglite@0.6.4 @sparticuz/chromium@158.0.1 playwright-core@1.62.1
npm install --prefix "$PG17" --no-save --ignore-scripts --no-audit --no-fund @electric-sql/pglite@0.3.15
FESTIBOLT_TEST_DEPS="$LAB" node festibolt-cloud/tests/real-sql-runner.mjs
FESTIBOLT_TEST_DEPS="$PG17" node festibolt-cloud/tests/real-sql-runner.mjs
FESTIBOLT_TEST_DEPS="$LAB" FESTIBOLT_TEST_OUTPUT="$LAB" node festibolt-cloud/tests/real-browser-runner.mjs
node --test festibolt-cloud/tests/*.test.mjs
```

## Pendientes al cierre de la primera validación local

- Proyecto de FestiBolt independiente, migraciones y contratos sobre su versión exacta de PostgreSQL, incluidas extensiones y permisos de Supabase.
- Alta/confirmación por correo e invitación; JWT auténticos, caducidad, revocación y separación de cuentas con clientes HTTP reales. Verificar exposición PostgREST/RPC, grants, RLS y concurrencia desde sesiones independientes.
- Sincronización entre dispositivos físicos, Safari/iOS, Android, corte de conexión real y recuperación. Verificar compatibilidad de datos PWA y copia/restore antes de integrar.
- Push y correo reales, costes, límites y seguridad operativa; no están activos. Privacidad real (exportación/eliminación), catálogo real e integración PWA pendientes.

El fallo de accesibilidad detectado en Chromium (el nombre accesible de género incluía las opciones) se corrige con aria-label explícito. Repetición íntegra del runner: 8/8 y 0 errores JS. No modificar main, fusionar ni desplegar sin revisión y pruebas de integración.


## Validación en Supabase hospedado (28/12/2026)

Proyecto dedicado FestiBolt-LAB, organización Bivern (plan Free), Frankfurt eu-central-1, PostgreSQL 17.12. Estado inicial: vacío en public y festibolt_private, sin migraciones ni usuarios. Se aplicaron los cuatro archivos exactos de GitHub, verificados por contenido, en orden, mediante el conector Supabase. Los cuatro registraron éxito y las cuatro pruebas contractuales SQL devolvieron PASS con fixtures sintéticos en transacciones rollback.

| Archivo de GitHub (prefijo) | Versión registrada por Supabase | Nombre |
|---|---|---|
| 20261228000100 | 20261228094927 | festibolt_pilot |
| 20261228000200 | 20261228094933 | profiles_catalog_social_lab |
| 20261228000300 | 20261228094939 | community_notifications_lab |
| 20261228000400 | 20261228094945 | operations_lab |

**No ejecutar db push automáticamente sobre este LAB:** el conector asignó versiones diferentes a las del repositorio. Antes de automatizar, reconciliar explícitamente el historial con revisión técnica; no reaplicar DDL ni borrar el historial.

Verificación posterior: 31/31 tablas con RLS, 23 RPC de FestiBolt (0 ejecutables por anon, 23 por authenticated), 0 concesiones directas de tablas privadas a los roles anon/authenticated/service_role, 0 usuarios Auth, 0 cuentas en la lista de acceso. Todas las tablas vacías salvo catalog_control (1 fila de control inicial). Ningún dato real importado ni cambios en la PWA.

### Avisos de Supabase Advisors

- 27 avisos informativos de RLS sin policy para tablas privadas: denegación por defecto deliberada, acceso por RPC con validación de identidad y lista de admisión. No abrir permisos para eliminar el aviso.
- 23 advertencias de SECURITY DEFINER para RPC del LAB, intencionalmente ejecutables por authenticated y con permisos explícitos. Las pruebas SQL no sustituyen auditoría de autorización por endpoint, Auth/JWT/REST y concurrencia. Mantener cerrado el piloto hasta validación.
- Advertencias anon/authenticated sobre public.rls_auto_enable(), función creada por la plataforma para el event trigger ensure_rls: devuelve event_trigger y no es una RPC de FestiBolt. No modificar la función de la plataforma sin revisar su comportamiento y soporte.
- 23 FK sin índice según Advisor de rendimiento; revisar índices que cubran claves y consultas sin duplicar; 2 índices aún sin uso en base vacía (no eliminar por esa sola evidencia).
- Sin alertas de nivel ERROR en los resultados de seguridad/rendimiento recibidos; esto no acredita ausencia de vulnerabilidades.

### Pendiente antes de ejecutar las pruebas HTTP

Confirmar configuración de Auth (registro público deshabilitado, correo y solo cuentas de prueba administradas), ejecutar pruebas HTTP con JWT auténticos, aislamiento cruzado, sesión revocada, concurrencia real desde dos clientes, pruebas de recuperación y revisión de avisos de seguridad. No conectar la beta, activar push, añadir usuarios reales ni modificar Kilaro/myLife. No se contrató ningún servicio.


### Prueba HTTP con usuarios de QA (28/12/2026, 11:20 CET)

Tres cuentas sintéticas confirmadas A/B/C, con A/B admitidas y C excluida de pilot_allowlist. El usuario ejecutó desde Edge una herramienta HTML local, sin compartir contraseñas ni tokens. Los logs de Supabase registraron tres POST de autenticación HTTP 200, siete POST a festibolt_profile_get (dos HTTP 200 de lectura propia, cuatro HTTP 403 de accesos autenticados no autorizados y uno HTTP 401 sin sesión) y tres POST de logout HTTP 204. Los tres last_sign_in_at se actualizaron. Las siete solicitudes coinciden con la secuencia del harness. Los logs no muestran el cuerpo de respuesta ni el resultado de identidad distinta del cliente; captura de la matriz de 14 comprobaciones pendiente. Pruebas auténticas de Auth/JWT/REST de lectura realizadas; no equivale a certificar todos los RPC, escritura concurrente, revocación inmediata de access JWT, verificación de correo real, recuperación o push. No se conectó la PWA.


**Confirmación de la matriz HTTP:** el usuario aportó los 14 resultados PASS, incluidas las tres identidades distintas, A/B lectura propia, A→B, B→A, C→C y C→A (HTTP 403 · SQLSTATE 42501), anónimo→A (HTTP 401 · SQLSTATE 42501) y tres cierres 204. Coincide con los logs del servidor. Primera prueba Auth/aislamiento de perfiles cerrada; no demuestra que JWT de acceso emitidos sean revocados inmediatamente ni el resto de RPC.

**Siguiente batería:** creado grupo QA sintético dedicado, A propietario, B miembro activo, C excluida. Harness HTML local para 36 comprobaciones: escrituras, idempotencia, conflicto, borrado lógico, aislamiento, foro, notificación y moderación. Validado 36/36 en Chromium contra PostgreSQL local PGlite con HTTP/Auth simulados y peticiones SQL serializadas; falta ejecución HTTP y concurrencia real en Supabase por el usuario. Datos QA identificables y se conservan para inspección, sin conexión de la PWA. No usar usuarios ni datos reales. 


### Segunda prueba HTTP real: escritura, sincronización y comunidad (28/12/2026, 11:25 CET)

Segunda validación HTTP real (28/12/2026, 11:25 CET): 36/36 PASS y 0 fallos aportados por el usuario, acumulado 50/50 con la primera batería. Logs de Edge del proyecto coherentes con escrituras, lecturas, accesos denegados, foro, avisos y tres cierres 204. Verificación SQL independiente: registro sintético de A en revisión 3 con borrado lógico; un hilo QA con dos posts (uno oculto); una notificación forum_reply para A marcada como leída; una denuncia con estado hidden y auditoría hide por A. Comprueba idempotencia, conflicto entre dos solicitudes HTTP concurrentes con el mismo JWT, aislamiento, foro privado, moderación y notificaciones internas. Pendientes: sesiones independientes en dispositivos reales, reconexión/offline, expiración y revocación JWT, catálogo/privacidad, auditoría de RPC e índices, push real e integración PWA. No se conectó la beta ni se abrieron registros públicos; solo datos sintéticos.

Matriz reportada: 36 PASS (3 inicios de sesión, identidades exactas, escritura rev. 1, reintento idéntico, UUID reutilizado rechazado, conflicto concurrente, recuperación, lectura/escritura cruzadas denegadas, C denegada, borrado lógico persistente, roles, C excluida, hilo privado, lectura B, lectura C denegada, respuesta B, deduplicación, una respuesta, una notificación, notificación propia, B no puede marcar la de A, lectura y persistencia, C no publica, denuncia, cola B denegada/A permitida, ocultación y visibilidad, 3 cierres). Los logs confirman solicitudes y estados HTTP, no cuerpos; los resultados funcionales intermedios provienen de la matriz del usuario, y el estado final está corroborado por SQL. No constituye auditoría integral de seguridad ni validación de dispositivos distintos.
