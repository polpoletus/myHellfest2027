# FestiBolt LAB · Cuentas, catálogo y social
28/12/2026 — fase 3. Referencia Kilaro (Supabase Auth, PostgreSQL, RLS y RPC); proyecto FestiBolt independiente.

## Estado y límites
- Inicio de sesión, alta por invitación (cerrada), recuperación (simulada) y preferencias de perfil: demo standalone con Alex/Sam, sin red ni credenciales reales. El adaptador Supabase está separado; requiere cliente y configuración de proyecto explícitos. El flujo de recuperación real, callback y cambio efectivo de contraseña quedan pendientes.
- El servidor debe comprobar UID, correo confirmado y lista de admisión en cada RPC. Perfil propio con control de revisión; no se acepta rol/identidad del cliente. El cierre de sesión limpia la vista y bloquea respuestas de una sesión anterior; una petición ya enviada puede haber terminado en el servidor.
- La segunda migración define 16 nuevas tablas privadas (20 con la primera). No otorga acceso directo al catálogo o social. Las únicas nuevas RPC ejecutables por autenticados son get/save de perfil propio. Las reglas JS de social son un contrato a validar e implementar del lado servidor, **no autorización ni funciones activas**.
- El contenido de la PWA publicada no se ha cambiado. No se conectan cuentas, porras, grupos ni catálogo de usuarios reales.

## Modelo y permisos objetivo
| Recurso | Lectura prevista | Escritura prevista |
|---|---|---|
| Perfil | Propietario; amistad aceptada si habilita visibilidad (futuro) | Propietario, revisión esperada |
| Amistades | Participantes admitidos | Receptor acepta/rechaza; cualquiera retira |
| Plan de festival | Propietario o amistad aceptada con permiso explícito revocable | Propietario |
| Grupo privado | Dueño y miembros activos | Dueño invita/gestiona; miembro publica; moderador modera |
| Foro | Miembros activos del grupo | Pendiente RPC, denuncias, rate limit, moderación y retención |
| Porra | Propietario; publicación futura opt-in | Solo antes de cierre verificado por servidor |
| Catálogo | Futuro acceso mediante RPC filtrada | Administración autorizada, nunca usuario final |

La amistad importada desde un archivo local no equivale a una amistad verificada. La pérdida de admisión o revocación debe impedir nuevas lecturas; no puede recuperar copias ya descargadas. La membresía de un grupo no presupone una amistad. Los grupos no serán públicos por defecto.

## Identidad de artistas y Project Release
- UUID canónico independiente de nombre, edición y proveedor. Un nombre similar o idéntico es únicamente sugerencia para revisión humana.
- Spotify: ID exacto sensible a mayúsculas; MusicBrainz: MBID UUID normalizado. Enlaces externos y legado sólo verificados. El legado se identifica por fuente, ámbito (por ejemplo edición) y clave.
- La aparición en un festival tiene su propio UUID; múltiples actuaciones del mismo artista conservan sus propios horarios. Los IDs no resueltos/conflictivos se mantienen aparte y nunca se mezclan automáticamente.
- Project Release podrá consumir un contrato de catálogo canónico futuro. No se ha migrado la biblioteca existente ni se comparten cuentas/proyectos entre productos. Separar permisos, propietario del catálogo y sincronización futura; no compartir claves privadas.
- Porra: máximo 20 artistas distintos; se excluye anuncio confirmado anterior o igual al bloqueo. Sólo evidencia temporal verificada posterior genera 10 puntos; sin fecha fiable no se puntúa. Los cierres locales importados no son evidencia competitiva. Al leer el catálogo real, cualquier dato no trazable requiere revisión.

## Pruebas y activación
- Desde raíz del repositorio: `node --test festibolt-cloud/tests/*.test.mjs` (51 pruebas superadas).
- Demo: desde raíz, `python -m http.server 8765`, abrir `http://localhost:8765/festibolt-cloud/lab/`. No usar datos personales. Validación visual e IndexedDB real pendientes.
- Aplicar ambas migraciones exclusivamente en Supabase local desechable y ejecutar ambos contratos SQL con rollback. Validar dos sesiones Auth reales, roles, revocación, concurrencia, límites y comportamiento de RPC por HTTPS antes de enlazar el cliente. SQL todavía no ejecutado.
- Al obtener acceso de Guillem: confirmar organización, región, proyecto y responsables; crear laboratorio independiente, mantener registro público cerrado, definir redirect URLs y correo, crear cuentas ficticias, ejecutar contratos y pruebas cruzadas; validar recuperación real y limpieza del almacenamiento local antes de ninguna publicación.
- No activar servicios de social/foro ni rankings antes de implementar RPC server-side con autorización explícita, control de cambios, límites, auditoría y revisión de privacidad y moderación.


**Actualización fase 4:** la migración siguiente añade RPC LAB de foro privado y notificaciones, no cambia las limitaciones de amistades, catálogo y porras. Véase [comunidad y notificaciones](community-notifications.md).
