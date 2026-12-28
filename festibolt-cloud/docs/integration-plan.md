# Decisión y plan de integración (28/12/2026)

Referencias internas: BIVERN, Arquitectura de desenvolupament i servidors (v0.3); Kilaro/AutoTrace, Pla d’arquitectura tècnica i seguretat (17/12/2026). FestiBolt adopta los criterios de Kilaro, no su base de datos. El repositorio de Kilaro no estuvo accesible desde la cuenta GitHub conectada; se consultó su documentación técnica. No se ha decidido sustituir GitHub Pages por un proveedor concreto.

## Circuito previsto

PWA local → módulo de sincronización opt-in → HTTPS + Supabase Auth → RPC → esquema PostgreSQL privado.
La clave de publicación de Supabase nunca reemplaza a la autorización de usuario. Jamás introducir service_role, contraseña de servidor o secretos de Kilaro en el código público. Mantener gestión de usuarios y Storage separados por entorno; archivos privados se abordarán después de validar los permisos.

## Estado real del cliente (build season-20261223-5, inspeccionado en main)

- Cuatro almacenes gestionados: `myFestival.preferences.v1`, `myFestival.catalog.v1`, `myFestival.manualArtists.v1`, `myFestival.concerts.v1`.
- El journal `myFestival.journal.v2.` contiene cambios de ruta y transacciones de restauración. Leer el estado materializado por los mecanismos existentes (por ejemplo `fbJournalRead`/exportación de copia); **no leer solo los valores base de localStorage ni subir logs crudos**.
- Existen estados locales de idioma/descubrimiento y sesiones que no forman parte del transporte LAB. No migrar automáticamente todo el almacenamiento del navegador. Las preferencias de artista y actuación están dentro de preferencias; los conciertos usan IDs locales. La biblioteca grande se mantiene separada de los datos personales.
- No se cambia `index.html`, `sw.js`, ni ningún activo, clave o compilación de la PWA publicada.

## Hitos de implementación

1. Preparar proyecto de pruebas propio, region UE por confirmar, coste y titularidad acordados, accesos de ambos responsables y MFA administrativo. No contratar ni ampliar cuotas sin aprobación. Separar local, LAB y producción. Inventariar Auth, base, Storage y secretos sin copiarlos. Probar verificación de correo y revocación.
2. Aplicar migración de base únicamente a un entorno desechable. Validar privilegios, prueba SQL, RPC con tokens reales, roles, límites, abuso, fallos de red y dos escrituras simultáneas. Asegurar que un usuario no puede elegir el usuario de destino. Cerrar registro público durante pilotaje. Para el LAB, los administradores insertan una fila activa en `festibolt_private.pilot_allowlist` para cada UID verificado; no conceder acceso a esta tabla al navegador.
3. Definir modelo de dominio con IDs estables para artista/actuación (no confiar en nombres normalizados; resolver homónimos), conciertos y planes. Catalogar otros dominios de datos (notas, historial, porras, grupos y gastos). Validar JSON por tipo antes de almacenamiento de datos reales.
4. Diseñar importación voluntaria: exportar copia existente, previsualizar recuentos/diferencias, cotejar cuenta, generar ID de operación por registro, guardar checkpoint y comparar resultado. Conservar archivo local y copia, no limpiar nada hasta confirmación explícita. Si hay datos remotos existentes, mostrar conflicto y no sustituirlos. Verificar locales/catálogos personalizados y cambio de dominio.
5. Cola offline duradera por cuenta, IDs de operación persistidos antes del envío, control de versión, reconciliación por campo o confirmación humana, tombstones y recibos. Sesión cerrada o cambio de cuenta congela cola; datos privados del primer usuario no se muestran al siguiente. No cachear respuestas privadas HTTP en Service Worker. Mantener funcionalidad local sin login y sin red. Sincronizar solo a petición o tras política aprobada.
6. Recuperación: conservar esquema y datos por separado, verificar Auth y Storage; establecer epoch y evidencia externa de revocaciones tras restauración, retención y depuración de recibos/tombstones, límites por cuenta y control de coste. El LAB no detecta automáticamente el rollback de la propia base si la secuencia coincide; no autorizar reintentos tras restauración hasta conciliación. Objetivos de RPO/RTO por acordar y medir.
7. Compatibilidad con Project Release: identificadores globales de catálogo y contrato versionado; futuro proveedor de identidad común por acordar, consentimiento para finalidades compartidas. Nada de unir proyectos, cuentas o tablas de Kilaro/NIU.
8. Después de revisión y restauración probada: piloto invitado, luego decidir cambio de alojamiento, soporte, moderación, condiciones de privacidad, exportación y supresión de cuenta, segmentación y publicación.

## Evidencias de salida

- Datos ficticios A/B y cuenta no invitada; ninguna lectura/escritura cruzada, incluso modificando parámetros o reutilizando un UUID de operación.
- Reintentos después de fallo de respuesta, misma versión escrita una vez, conflicto antiguo sin pérdida, borrado sin resurrección involuntaria.
- Dos pestañas y dos dispositivos, offline y reconexión, cursor paginado, estado incierto (nunca confundir error de red con fallo de escritura).
- Exportación/importación existente y restauración remota, cierre de sesión y cambio de usuario sin filtraciones, bloqueo de credenciales privadas en cliente.
- Revisión cruzada y aprobación de ambos responsables antes de publicar o incorporar datos reales.


**Actualización LAB 5:** se han preparado catálogo con publicación revisada, onboarding, solicitudes de privacidad y motor de sincronización con reconciliación explícita. No se ha conectado la PWA ni Supabase. Véase [plan de operaciones y sincronización](catalog-sync-operations.md).
