# FestiBolt LAB · Notificaciones, foro y administración
28/12/2026 — fase 4. Continúa la referencia Kilaro (Supabase Auth, PostgreSQL, RLS y RPC) en proyecto separado. **No activar en producción.**

## Entrega
- Migración 00300: cinco tablas privadas nuevas (25 en total), ocho RPC autenticadas, modificaciones en hilos/mensajes para ocultación reversible a nivel de datos, índices y permisos. Sólo foro de grupos previamente admitidos; ni foro global ni acceso al catálogo.
- Adaptador JavaScript de RPC con cuenta/proyecto esperado, comprobación de sesión antes y después de cada llamada, paginación keyset (sin pérdida de microsegundos), revisión esperada de preferencias, validación de entradas/respuestas. No envío automático, no conexión remota ni almacenamiento de credenciales.
- Demo autónoma: desde la raíz del repositorio, `python -m http.server 8765`, abrir `http://localhost:8765/festibolt-cloud/lab/community.html`. Alex propietario, Sam miembro, Jo moderador, Noa ajena a ese grupo. Datos sintéticos en memoria; recargar reinicia. Se puede marcar avisos, editar preferencias, abrir hilos, responder, denunciar y moderar. Nunca introducir datos personales. La demo no es una simulación de JWT/RLS.
- Panel de moderación limitado a grupos y reportes abiertos, con acción de ocultar o descartar. La administración global de cuentas/roles/catálogo queda como tarea del operador autorizado, no se expone el listado de usuarios ni se ofrece un rol administrador desde el navegador.

## Notificaciones
| Categoría | Origen futuro | Por defecto | Estado |
|---|---|---|---|
| Carteles | Actualización verificada del cartel y seguimiento del festival | Sí | Preferencia y bandeja; emisor pendiente |
| Artistas favoritos | Concierto validado para artista seguido | Sí | Emisor pendiente |
| Horarios | Cambio de actuación/escenario oficial | Sí | Emisor pendiente |
| Amistades | Solicitud verificada/pedida por usuario admitido | Sí | Emisor pendiente |
| Porras | Resultados verificados por servidor | Sí | Emisor pendiente |
| Respuestas de foro | Respuesta en hilo privado a su autor, si conserva acceso y tiene preferencia | Sí | Emisor LAB implementado |
| Gastos de grupo | Cambio validado de gasto compartido | Sí | Emisor pendiente |
| Recomendaciones | Motor de cálculo y consentimiento | No | Emisor pendiente |
| Lanzamientos | Project Release, artista canónico y seguimiento | No | Emisor pendiente |

- Una notificación tiene cuenta, categoría, clave de evento, fecha de servidor y estado de lectura. Sin copiar cuerpos, nombres o datos personales del foro. Idempotencia por cuenta/categoría/evento. Las preferencias tienen revisión propia; cambios afectan nuevos avisos, no eliminan la bandeja anterior.
- La bandeja es paginada y sólo permite leer/marcar avisos propios. Un aviso asociado a grupo/hilo desaparece de la bandeja si el permiso deja de existir o se oculta el hilo. Ocultar un mensaje individual no retira automáticamente el aviso genérico del hilo.
- No hay RPC de emisión arbitraria: el servidor decide destinatario, categoría y deduplicación. Una respuesta propia no genera aviso; respuesta repetida con mismo UUID de operación no duplica el aviso. La preferencia se consulta al emitir; cambios simultáneos se resuelven según el orden de transacción.
- **Push futuro (sin activar):** registrar consentimiento del usuario y permiso del navegador por dispositivo, asociar suscripción Web Push a cuenta/proyecto mediante RPC, revocar al cerrar sesión y limpiar suscripciones expiradas. Clave VAPID privada sólo en secretos de servidor; clave pública en PWA. Emisión mediante cola de servidor con reintentos, TTL, deduplicación, quiet hours y límites, sin contenido privado en pantalla bloqueada. Antes de enviar verificar nuevamente consentimiento/relación, no usar topics públicos. Validar service worker, iOS/Android/escritorio y entrega real, no asumir que llegará siempre. No se toca el service worker actual. No se han creado suscripciones ni claves.
- Productores pendientes: eventos de catálogo confiables, cálculo de destinatarios, horarios/zonas, preferencias y fallback cuando se desconoce fecha. Recomendaciones/Release sólo opt-in; digest y frecuencia configurables a futuro.

## Foro y moderación
- Hilos y mensajes pertenecen a un grupo, nunca a todo FestiBolt. Propietario y miembros activos pueden leer/publicar; propietario y moderador activo pueden revisar denuncias sólo de su grupo. Invitados, revocados y usuarios no admitidos quedan fuera. Sin emails, IDs de autores ni identidad del denunciante en respuestas al cliente; los autores se muestran como “Tú” o “Miembro del grupo” hasta acordar identidad social.
- Título 120 caracteres, mensaje 4.000; texto plano renderizado con textContent (no HTML). 12 operaciones nuevas aceptadas por cuenta/minuto en el contrato de prueba; reintentos idénticos no consumen otro uso. Errores maliciosos requieren límites adicionales del gateway. Se devuelve un resultado de conflicto si otra persona ya moderó. Denuncia única por cuenta y objetivo (hilo o mensaje), categorías sin texto libre, registro de decisión en tabla de auditoría.
- Altas de grupos, invitaciones y roles siguen reservadas a operador; al mutar membresías debe bloquearse también la fila de grupo. La revocación impide futuras operaciones y lecturas; no puede borrar material ya descargado. Un foro público, búsqueda global, menciones, reacciones, notificación a todos los participantes y bloqueo entre usuarios se reservan para después de validar el flujo privado y definir políticas de comunidad.
- Ocultar no es borrado físico; existe retención de contenido, denuncias y recibos por definir. Audit es un registro de acciones de grupo, **no inmutable frente a un administrador de base de datos**, ni historial legal definitivo. La eliminación de cuentas puede afectar auditoría por FKs; revisar antes de producción. No habilitar restauración desde UI hasta definir apelaciones y roles; no ocultar o borrar masivamente.
- Panel global futuro: acceso administrativo separado (MFA, rol asignado en servidor, mínimo privilegio), métricas agregadas y sin exportación masiva de datos personales, cola por gravedad, resolución/justificación y apelaciones, revisión de abusos, desactivación de cuenta, logs, retención, procedimientos de derechos y backup. No dar acceso a datos de otros productos BIVERN ni reutilizar claves de Kilaro.

## Validación y salida del LAB
- `node --test festibolt-cloud/tests/*.test.mjs`: 74/74 superadas; 23 pruebas nuevas para bandeja, preferencias, paginación, acceso a grupos, foro, moderación, replay y aislamiento. Simulación en memoria, no pruebas en servidor. La interfaz se ha comprobado sintácticamente; pendiente navegador real.
- Ejecutar las tres migraciones en instancia local desechable y los tres contratos SQL con rollback. El nuevo contrato revisa 25 RLS, permisos, actor, reply idempotente, preferencias, cola, ocultación, auditoría, revocación. Ningún SQL se ha ejecutado. Revisar concurrencia real (revocación/lectura/escritura, preferencias/eventos, moderación simultánea), rate limit, paginación, pruebas HTTP con JWT, recuperación de credenciales, política de resguardo y borrado antes de publicar.
- No fusionar a main, no enlazar la beta. Tras acceso a Supabase, confirmar proyecto de pruebas, región, configuración Auth e invitaciones (fase 3), ejecutar migraciones/contratos, validar aislamiento con cuatro cuentas y revisar privacidad/moderación con el equipo. Sólo entonces autorizar un piloto de grupos privados. Push y foro global son fases posteriores.
