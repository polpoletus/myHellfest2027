# myFestival — beta v0.1

Prototipo independiente creado a partir de myHellfest2027 v0.8. No cambia la versión publicada de myHellfest2027: vive en la rama `myfestival-dev`.

## Funciones
- Selector de festivales y catálogos independientes.
- Hellfest 2027: 308 actuaciones (306 artistas y 2 plazas pendientes), con horarios provisionales heredados de la base existente.
- Barcelona Rock Fest 2027 y Leyendas del Rock 2027: entradas de catálogo preparadas, sin carteles importados.
- Fichas individuales, preferencias por actuación, filtros, solapamientos, estadísticas, descubrimiento y horario gráfico.
- Canciones, discos, historial de escucha y bandas ya vistas compartidos entre festivales cuando coinciden las claves de artista.
- Prioridades y notas independientes por festival/actuación.
- Importación de festivales JSON, exportación/restauración de copias locales (catálogo personalizado y preferencias).
- Migración inicial de preferencias de myHellfest2027 cuando ambas aplicaciones comparten origen y existen datos locales accesibles. No se modifican los datos originales. No hay sincronización entre dispositivos.

## Prueba
Abre `index.html` desde un navegador de escritorio. Para una prueba PWA y modo sin conexión, sirve esta carpeta en localhost o mediante HTTPS (por ejemplo, con `python -m http.server 8000`, desde esta carpeta). El repositorio público contiene esta rama de desarrollo, pero no se ha desplegado como sitio web independiente.

## Importación
El botón Plantilla descarga un ejemplo. Conserva IDs de festival y de actuación al actualizar los carteles. Los artistas se reconocen por nombre normalizado o por un `artistId` explícito; en producción debe usarse un identificador canónico consistente para resolver homónimos y variantes. Los horarios son opcionales; deben verificarse antes de publicar. Las fechas y fuentes de los festivales sin importar no se han investigado en este paso.

## Limitaciones de esta versión
Almacenamiento local, sin backend ni cuentas; sin sincronización; identidad de artistas aún provisional. Las imágenes y Spotify pueden requerir Internet. Las copias no incluyen todavía el historial diario de sorteos. Las pruebas realizadas en esta sesión son simulaciones JavaScript (carga, preferencias compartidas, aislamiento de prioridades, horarios, filtros y validación de fechas), no pruebas completas de un navegador móvil. La PWA y la restauración de copias necesitan pruebas de integración.

Antes de publicar una beta comercial: repositorio privado propio, datos y fuentes verificadas, pruebas de seguridad y dispositivos, revisión de licencias y derechos de imágenes, traducciones y política de privacidad.
