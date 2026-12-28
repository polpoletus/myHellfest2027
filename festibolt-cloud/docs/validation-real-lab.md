# Validación ejecutada del LAB — 28/12/2026

**Estado: apto para pasar a pruebas de integración Supabase, no para activar el piloto.** Se ha usado exclusivamente información sintética, una base de datos en memoria y un servidor HTTP local de vida efímera. No se ha conectado Kilaro, contratado servicios ni desplegado la PWA.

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

## Puerta de salida: todavía pendiente

- Proyecto de FestiBolt independiente, migraciones y contratos sobre su versión exacta de PostgreSQL, incluidas extensiones y permisos de Supabase.
- Alta/confirmación por correo e invitación; JWT auténticos, caducidad, revocación y separación de cuentas con clientes HTTP reales. Verificar exposición PostgREST/RPC, grants, RLS y concurrencia desde sesiones independientes.
- Sincronización entre dispositivos físicos, Safari/iOS, Android, corte de conexión real y recuperación. Verificar compatibilidad de datos PWA y copia/restore antes de integrar.
- Push y correo reales, costes, límites y seguridad operativa; no están activos. Privacidad real (exportación/eliminación), catálogo real e integración PWA pendientes.

El fallo de accesibilidad detectado en Chromium (el nombre accesible de género incluía las opciones) se corrige con aria-label explícito. Repetición íntegra del runner: 8/8 y 0 errores JS. No modificar main, fusionar ni desplegar sin revisión y pruebas de integración.
