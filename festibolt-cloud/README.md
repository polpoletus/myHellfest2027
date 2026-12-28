# FestiBolt Cloud — fases 1–7 (LAB)

28/12/2026. Acuerdo de seguir Kilaro como referencia técnica según confirmación del responsable de FestiBolt. Este directorio es un laboratorio separado: **no se importa desde la PWA de producción, no configura un proyecto remoto y no sincroniza datos personales**.

## Resultado de las pruebas del 28/12/2026

**Controles de recuperación implementados y validados en LAB.** Los dos fallos históricos se reproducen sin la quinta migración; con la cuarentena y el cambio de época se superan los ensayos de restauración aislada. El inventario externo ya está instalado y su línea base verificada; se ha preparado cliente v2 y probado Auth/HTTP real. El piloto con datos reales sigue cerrado hasta integrar la PWA, automatizar el protocolo de permisos y ensayar una restauración alojada. [Resultados de preintegración](docs/preintegration-real-qa.md). [Protocolo obligatorio y límites](docs/recovery-protocol.md). La PWA sigue separada.

## Qué se prepara

- Supabase Auth (identidades verificadas e invitación explícita). Proyecto de FestiBolt independiente de Kilaro: no copiar credenciales ni datos.
- PostgreSQL con esquema privado, RLS en todas las tablas y denegación de acceso directo. Dos funciones RPC estrechas, con identidad derivada de Auth y cotejada con la cuenta esperada por el cliente; cada consulta se limita al propietario. No se aceptan rol ni propietario como autorización del cliente.
- Primera prueba de registros privados: preferencias de artista, preferencias de actuación y conciertos. UUID de operación y revisión esperada; conflicto sin sobrescritura, recibo idempotente, borrado lógico y lectura incremental paginada.
- Adaptador JavaScript sin estado ni configuración; no persiste credenciales, no envía automáticamente, no modifica el almacenamiento local. Los identificadores de revisión y cursor son cadenas decimales para evitar pérdidas de precisión.

Es un transporte de prueba, no el modelo relacional final de toda FestiBolt; los payloads JSON son acotados, sin validación específica de dominio todavía. La fase 1 no incluye catálogo global, cuentas compartidas, Friends, gastos, archivos, registro público ni interfaz de autenticación.

## Fase 2: importación voluntaria y cola recuperable (LAB)

- Importador selectivo de una copia exportada `myFestival.backup.v1` (sin lectura directa de localStorage). Valida tipos e identificadores, preserva IDs originales, excluye notas y secciones no soportadas, detecta fechas y conciertos duplicados.
- Inventario paginado de la nube y previsualización: nuevo, idéntico, conflicto o eliminado remotamente. Sólo los nuevos pueden encolarse; revisión esperada 0 impide sobrescribir un registro aparecido después de la previsualización.
- Cola por proyecto y cuenta, con confirmación explícita, transacción IndexedDB preparada, identificador de operación conservado, conflicto terminal y recuperación/reintento explícitos. No sincronización automática ni subida de datos reales.
- Pruebas JavaScript de importación, fallos de almacenamiento, cambio de sesión, respuesta perdida tras commit y recorrido completo con backend simulado.

Véase [contrato de importación y cola](docs/import-and-queue.md).

## Fase 3: identidad, cuentas y esquema social (LAB)

- Demo de acceso y perfil, con dos cuentas ficticias, sin conexión de red. Adaptador de Auth y perfil preparado, registro real cerrado.
- Segunda migración con 16 tablas privadas adicionales y dos RPC de perfil propio con revisión esperada. Estructura de catálogo, amistades, grupos, foro y porras; no hay RPC sociales ni catálogo expuesto.
- Identidad canónica de artistas con enlaces verificados, sin fusiones por nombre. Contratos locales de consentimiento, roles y puntuación verificable; deben implementarse en servidor antes de activar dichas funciones.
- [Modelo, permisos y activación](docs/identity-social-profile.md).

## Fase 4: comunidad y notificaciones (LAB)

- Tercera migración: 5 tablas nuevas (25 en total) y 8 RPC LAB para bandeja, preferencias con revisión, foro privado, denuncia y moderación por grupo. Sin emisión arbitraria ni portal administrador global.
- Las respuestas a hilos privados generan notificaciones genéricas al autor elegible y con consentimiento; otras categorías quedan preparadas como preferencias, no como productores reales. Sin push.
- Demo autónoma con cuatro cuentas ficticias, navegación entre notificaciones, preferencias, foro y moderación. No usa Supabase ni la PWA existente.
- [Diseño, permisos, push futuro y validación](docs/community-notifications.md).

## Fase 5: catálogo, sincronización, privacidad y onboarding (LAB)

- Cuarta migración: 6 tablas privadas nuevas (31 en total), 11 RPC LAB. Catálogo por lotes con revisor independiente, proyección generacional y referencias canónicas; onboarding propio; solicitudes de privacidad con revisión humana, sin borrado ni exportación real.
- Motor de edición offline con revisión, cola transaccional, reintento exacto, conciliación explícita de conflictos y protección de tombstones. Browser IndexedDB preparado; demo/Node usan memoria.
- Demo autónoma de operaciones y dos dispositivos ficticios. [Diseño y plan de salida](docs/catalog-sync-operations.md).

## Validación reproducible

1. En un checkout aislado, ejecutar `node --test tests/*.test.mjs` (Node 20+).
2. Crear un entorno Supabase **local desechable** y una configuración `supabase init` allí, conservando las migraciones. Verificar que la URL es local y no se ha enlazado ningún proyecto remoto.
3. Iniciar el entorno, aplicar las siete migraciones a la base vacía, ejecutar `psql -v ON_ERROR_STOP=1 "$LOCAL_DB_URL" -f supabase/tests/pilot_contract.sql` y `psql -v ON_ERROR_STOP=1 "$LOCAL_DB_URL" -f supabase/tests/profiles_catalog_social_contract.sql` y `psql -v ON_ERROR_STOP=1 "$LOCAL_DB_URL" -f supabase/tests/community_notifications_contract.sql` y `psql -v ON_ERROR_STOP=1 "$LOCAL_DB_URL" -f supabase/tests/operations_contract.sql`. Los cuatro usan identidades sintéticas y rollback.
4. Si pasa, repetir con dos sesiones Auth reales en un proyecto de pruebas nuevo, no Kilaro. Confirmar correo, admitir las dos cuentas desde administración, mantener alta pública e invitaciones automáticas cerradas.
5. Verificar mediante HTTPS/RPC la matriz SQL, dos peticiones concurrentes, aislamiento de medios, cierre de sesión y credenciales revocadas. Validar restauración antes de usar cuentas reales.

Resultado de la primera ejecución local (28/12/2026): 101/101 pruebas Node; cuatro migraciones y cuatro contratos SQL superados en PostgreSQL 17.5 y 19.0 (PGlite WASM, auth simulado), 31/31 tablas con RLS; 8/8 escenarios en Chromium real, incluidas las dos pruebas de IndexedDB real, con cero errores JS. Las interfaces usan backend simulado; faltan Auth/JWT auténticos, PostgREST/RPC por HTTPS, concurrencia de sesiones de servidor independientes, dispositivos físicos y restauración en Supabase. Véase [evidencia y runners reproducibles](docs/validation-real-lab.md).

## Antes de conectar la beta

Véase [decisión y plan de integración](docs/integration-plan.md). Cualquier error de autorización, importación o pérdida de datos bloquea la activación del piloto. No modificar la beta publicada ni ejecutar migraciones sobre Kilaro.
