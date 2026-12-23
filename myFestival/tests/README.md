# FestiBolt — validación de la beta 23.12.2

Pruebas reproducibles sobre copias locales, sin cuentas, sin datos reales y sin modificar el sitio público.

- Python 3.10+ y Playwright (`python -m pip install playwright`; `python -m playwright install chromium webkit`).
- Integridad: `python myFestival/tests/regresion_festibolt.py myFestival/index.html`.
- Producto: `python myFestival/tests/regresion_producto.py myFestival/index.html`.
- Migración y PWA: `python myFestival/tests/migracion_beta.py /ruta/anterior/myFestival myFestival`.
- Para un ejecutable específico, utilizar `--chromium /ruta/chromium` o `--webkit /ruta/pw_run.sh`. WebKit usa un servidor local aislado en las pruebas; la prueba de caché simula indisponibilidad HTTP 503 en WebKit y modo sin red en Chromium.

La beta mantiene la misma URL y esquema de almacenamiento. Recomendación: guardar copia JSON antes de actualizar y cerrar otras pestañas de la versión antigua. No es una versión comercial: pendientes revisión de permisos de datos, infraestructura y monetización, migración a catálogo diferido, revisión completa de idiomas, y pruebas físicas de iPhone/Android. Horarios parciales y simulaciones no certifican compatibilidad entre festivales.

## Fuentes contrastadas para esta versión

- Festival de Jerez: [programa oficial, página 2](https://www.festivaldejerez.es/wp-content/uploads/2026/12/PROGRAMACION-31-FESTIVAL-DE-JEREZ.pdf#page=2) y [venta de entradas](https://www.tickentradas.com/eventos/ballet-flamenco-de-andalucia-flamenco-patrimonio-teatro-villamarta-31-festival-de-jerez-2027): comienzo del Ballet Flamenco el 19/02/2027 a las 20:30, Teatro Villamarta; final pendiente. Contrastado el 23/12/2026.
- [Leyendas del Rock, cartel 2027](https://www.leyendasdelrockfestival.com/cartel-completo-leyendas-del-rock-2027/): enlace de referencia; no implica que todas las actuaciones de la base hayan sido verificadas.
