#!/usr/bin/env python3
"""Regresión de integridad de FestiBolt para una copia local de myFestival/index.html.

Requiere Python 3.10+ y Playwright para Python. Preparación en un entorno virtual:
    python -m pip install "playwright>=1.48"
    python -m playwright install chromium

Ejemplos:
    python regresion_festibolt.py myFestival/index.html
    python regresion_festibolt.py myFestival/index.html --solo C01 C02
    python regresion_festibolt.py index.html --chromium /ruta/al/ejecutable

La instalación se hace por separado. La prueba lee únicamente la copia HTML indicada.
Usar el HTML de confianza del proyecto, con los datos y el JavaScript incrustados.
Navegador temporal sin perfil personal. Un contexto nuevo por prueba. Las dos pestañas
de una misma prueba sí comparten datos. Solo se usan datos sintéticos. Se interceptan
las peticiones, se desactivan la red del contexto y los service workers y no se escribe
en el proyecto. El calendario de prueba se lee desde una descarga temporal y se borra.

Contrato de referencia: season-20261222-23, interfaz española, Hellfest 2027, esquema
myFestival.backup.v1. Si cambian textos, catálogo o funciones, revisar los selectores
antes de interpretar un ERROR. Las pruebas mezclan acciones en la interfaz y lecturas
del modelo en memoria. No miden la red, la caché real, Safari ni dispositivos físicos.
Salida 0 si se cumple todo, 1 si falla una condición, 2 si hay errores de ejecución.
"""

from __future__ import annotations

import argparse
import http.server
import threading
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import Browser, Page, sync_playwright

BASE = "https://festibolt.invalid/myFestival/"
FESTIVAL = "hellfest-2027"
VIAJE = f"festivalHub&festival={FESTIVAL}&section=organization&travel="
FICHA = f"festival&festival={FESTIVAL}#banda/17-1-1"


def exige(condicion, mensaje):
    if not condicion:
        raise AssertionError(mensaje)


class Escenario:
    """Contexto local. Cada acción se hace sobre una copia efímera de los datos."""

    def __init__(self, browser: Browser, html: bytes):
        self.contexto = browser.new_context(
            locale="es-ES", timezone_id="Europe/Madrid", service_workers="block",
            viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
            accept_downloads=True,
        )
        self.contexto.set_default_timeout(12000)
        self.contexto.set_default_navigation_timeout(30000)
        self.servidor = None
        self.base = BASE
        if browser.browser_type.name == "webkit":
            class Handler(http.server.BaseHTTPRequestHandler):
                def log_message(self, *_): pass
                def do_GET(self):
                    if urlsplit(self.path).path == "/myFestival/":
                        self.send_response(200)
                        self.send_header("Content-Type","text/html; charset=utf-8")
                        self.send_header("Content-Length",str(len(html)))
                        self.end_headers(); self.wfile.write(html)
                    else: self.send_error(404)
            self.servidor = http.server.ThreadingHTTPServer(("127.0.0.1",0),Handler)
            threading.Thread(target=self.servidor.serve_forever,daemon=True).start()
            self.base = f"http://127.0.0.1:{self.servidor.server_port}/myFestival/"
        else:
            self.contexto.set_offline(True)
        self.contexto.route_web_socket("**/*", lambda ws: ws.close())
        self.errores = []
        self.dialogos = []

        def servir(route):
            pedido = route.request
            url = urlsplit(pedido.url)
            if self.servidor and pedido.url.startswith(self.base):
                route.continue_()
            elif (pedido.resource_type == "document" and url.scheme == "https"
                    and url.netloc == "festibolt.invalid" and url.path == "/myFestival/"):
                route.fulfill(body=html, content_type="text/html; charset=utf-8")
            else:
                route.abort()

        self.contexto.route("**/*", servir)

    def pagina(self, vista="concerts") -> Page:
        p = self.contexto.new_page()
        p.on("pageerror", lambda error: self.errores.append(str(error)))

        def responder(dialogo):
            self.dialogos.append(dialogo.message)
            # Solo confirmar la eliminación prevista, el cierre ordinario o la
            # restauración de la copia de prueba. Se rechazan conflictos nuevos.
            permitidos = ("¿Eliminar este concierto?", "¿Cerrar tu porra? Ya no podrás "
                          "cambiar las predicciones.")
            if (dialogo.type == "alert" or dialogo.message in permitidos
                    or dialogo.message.startswith("Restaurar copia:")):
                dialogo.accept()
            else:
                dialogo.dismiss()

        p.on("dialog", responder)
        p.goto(self.base + "?view=" + vista)
        p.wait_for_function("() => typeof fbBackupData === 'function'")
        return p


def anadir_concierto(p: Page, titulo="Ensayo A", dia="2027-01-02"):
    p.get_by_text("+ Añadir concierto", exact=True).click()
    campos = p.locator("form.concert-form label input")
    campos.nth(0).fill(titulo)
    campos.nth(1).fill(dia)
    campos.nth(4).fill("Metallica")
    p.get_by_text("Guardar concierto", exact=True).click()
    p.locator(".concert-card").filter(has_text=titulo).first.wait_for()


def provocar_fallo_de_cuota(p: Page, prefijo="myFestival.journal"):
    # Solo se modifica la pestaña temporal. Una recarga elimina el fallo simulado.
    p.evaluate("""prefijo => {
        const guardar = Storage.prototype.setItem
        Storage.prototype.setItem = function(k, v) {
            if (k.startsWith(prefijo))
                throw new DOMException('Cuota de prueba', 'QuotaExceededError')
            return guardar.call(this, k, v)
        }
    }""", prefijo)


def concierto_eliminado(e: Escenario):
    a = e.pagina()
    anadir_concierto(a)
    anadir_concierto(a, "Ensayo B", "2027-01-03")
    b = e.pagina()
    a.locator(".concert-card").filter(has_text="Ensayo A").get_by_text("Eliminar").click()
    a.wait_for_function("() => fbBackupData().concerts.length === 1")
    b.wait_for_timeout(350)  # Permitir que otra pestaña reciba el evento storage.
    selector = b.locator(".concert-card").filter(has_text="Ensayo A").locator(".concert-quick-status")
    if selector.count() and selector.is_visible() and selector.is_enabled():
        selector.select_option("ticket")
    b.reload()
    datos = b.evaluate("""() => {
        const copia = fbBackupData()
        let validacion = ''
        try { fbPrepareBackup(copia) } catch (error) { validacion = error.message }
        return {filas: copia.concerts.map(c => [c.title, c.status]), validacion}
    }""")
    exige(datos["filas"] == [["Ensayo B", "planned"]] and not datos["validacion"],
          f"Debe quedar solo Ensayo B y la copia debe ser válida. Obtenido {datos}")
    exige(b.locator(".concert-card").filter(has_text="Ensayo B").count() == 1,
          "El concierto conservado no aparece al recargar.")


def gastos_en_paralelo(e: Escenario):
    a, b = e.pagina(VIAJE + "budget"), e.pagina(VIAJE + "budget")
    for p, concepto, importe in ((a, "Tren", "45"), (b, "Camping", "80")):
        p.locator(".tx-wallet button").click()
        p.get_by_label("Concepto", exact=True).fill(concepto)
        p.get_by_label("Importe total (€)", exact=True).fill(importe)
    for p in (a, b):
        p.locator(".tx-expense-form button[type=submit]").click()
        p.wait_for_timeout(400)
    a.reload()
    gastos = a.evaluate("""() => {
        const plan = fbBackupData().preferences.travelPlans[festival.id]
        return plan.expenseLog.map(x => [x.name, x.cents])
    }""")
    exige(sorted(gastos) == [["Camping", 8000], ["Tren", 4500]],
          f"Deben persistir dos movimientos por 125 €. Guardado en céntimos {gastos}")
    exige("125,00" in a.locator(".tx-wallet").inner_text(),
          "El total personal debe reflejar los 125 € después de recargar.")


def borrador_ajeno(e: Escenario):
    a = e.pagina()
    anadir_concierto(a)
    b = e.pagina()
    for p in (a, b):
        p.get_by_text("Editar", exact=True).click()
    b.locator("form.concert-form textarea").fill("Reserva B")
    b.wait_for_function("""() => Object.values(fbBackupData().preferences.fbConcertDrafts || {})
        .some(d => d.notes === 'Reserva B')""")
    a.locator("form.concert-form").get_by_text("Cancelar", exact=True).click()
    b.reload()
    notas = b.evaluate("""() => Object.values(fbBackupData().preferences.fbConcertDrafts || {})
        .map(d => d.notes)""")
    exige("Reserva B" in notas, f"Cancelar en A ha perdido el borrador de B. Notas {notas}")


def equipaje(e: Escenario):
    a, b = e.pagina(VIAJE + "packing"), e.pagina(VIAJE + "packing")
    items = ["DNI o pasaporte", "Entrada del festival"]
    for p, item in zip((a, b), items):
        p.locator(".tx-pack-row").filter(has_text=item).locator("input").check()
        p.wait_for_timeout(400)
    a.reload()
    marcados = a.evaluate("""() => fbBackupData().preferences.travelPlans[festival.id]
        .packing.filter(x => x.done).map(x => x.name)""")
    exige(set(items).issubset(marcados), f"Se esperaba conservar ambas marcas. Quedan {marcados}")


def porra(e: Escenario):
    def abrir():
        p = e.pagina("festivalList")
        p.get_by_text("Comparar y porras", exact=True).click()
        p.get_by_text("⚡ Porra de carteles", exact=True).click()
        p.locator("dialog[open] select").nth(1).select_option("2028")
        return p

    def elegir(p, nombre):
        p.locator("dialog[open] input[type=search]").fill(nombre)
        p.locator(".fb-porra-search .fb-row").filter(has_text=nombre).locator("button").last.click()

    a = abrir()
    a.get_by_text("Crear mi porra", exact=True).click()
    elegir(a, "Metallica")
    b = abrir()
    b.locator(".fb-porra-picks").get_by_text("Metallica", exact=True).wait_for()
    a.get_by_text("Quitar", exact=True).click()
    elegir(a, "Iron Maiden")
    b.wait_for_timeout(400)
    visible = b.locator(".fb-porra-picks strong").all_text_contents()
    cerrar = b.get_by_text("Cerrar y confirmar predicciones", exact=True)
    if cerrar.count() and cerrar.is_enabled():
        cerrar.click()
    resultado = b.evaluate("fbBackupData().preferences.fbPorras['hellfest-2028']")
    finales = list(resultado["picks"].values())
    exige(finales == ["Iron Maiden"], f"Se perdió el cambio de A. Predicción final {finales}")
    exige(not resultado.get("lockedAt") or finales == visible,
          f"B veía {visible}, pero cerró de forma irreversible {finales}.")


def prioridad_sin_cuota(e: Escenario):
    p = e.pagina(FICHA)
    selector = p.locator("#band-page select[data-priority]").first
    anterior = selector.input_value()
    provocar_fallo_de_cuota(p)
    selector.select_option("must")
    pantalla = selector.input_value()
    memoria = p.evaluate("prefs('17-1-1').priority")
    p.reload()
    disco = selector.input_value()
    exige(e.dialogos or disco == anterior, "No se pudo comprobar el fallo de escritura.")
    exige(anterior == pantalla == memoria == disco,
          f"Al fallar el guardado se esperaba {anterior}. Selector {pantalla}, "
          f"memoria {memoria}, tras recargar {disco}.")


def copia_de_viaje(e: Escenario):
    p = e.pagina()
    aceptadas = p.evaluate("""() => {
        const casos = {
            'salida imposible': {outbound: '2027-02-30'},
            'gasto sin reparto': {expenseLog: [{id:'g1', name:'Tren', cents:4500,
                type:'actual', date:'2027-06-17', payer:'me'}]}
        }
        const errores = []
        for (const [nombre, plan] of Object.entries(casos)) {
            const copia = fbBackupData()
            copia.preferences.travelPlans = {'hellfest-2027':plan}
            try { fbPrepareBackup(copia); errores.push(nombre) } catch {}
        }
        return errores
    }""")
    exige(not aceptadas, f"El validador ha admitido datos de viaje incompletos {aceptadas}")


def huso_horario(e: Escenario):
    p = e.pagina()
    reloj = p.evaluate("""() => {
        const f = validateFestival({id:'ensayo-2027', name:'Edición británica',
            timeZone:'Europe/London', startDate:'2027-07-04', endDate:'2027-07-04',
            lineup:[{id:'uno', name:'Iron Maiden', day:'2027-07-04',
                start:'20:30', end:'21:30', stage:'A'}]})
        return fbActualClock(f, new Date('2027-07-04T20:00:00Z'))
    }""")
    exige(reloj["zone"] == "Europe/London" and reloj["time"] == "21:00",
          f"Al importar se esperaba Londres a las 21:00. Reloj obtenido {reloj}")


def deshacer_descubrir(e: Escenario):
    p = e.pagina(f"festival&festival={FESTIVAL}&tab=discover")

    def estado():
        return p.evaluate("""() => {
            const datos = fbBackupData().preferences
            const s = datos.fbDiscoverySessions[festival.id]
            const decisiones = Object.values(datos.events[festival.id] || {})
                .filter(x => x.priority === 'yes').length
            return [s.count, decisiones, Boolean(s.undo)]
        }""")

    p.locator(".swipe-circle.yes").click()
    exige(estado() == [1, 1, True], "Quiero verla no se guardó junto con la sesión.")
    provocar_fallo_de_cuota(p)
    p.get_by_text("↶ Deshacer", exact=True).click()
    p.reload()
    exige(estado() == [1, 1, True], "El fallo de cuota dejó la decisión a medias.")
    p.get_by_text("↶ Deshacer", exact=True).click()
    exige(estado() == [0, 0, False], "No se pudo reintentar Deshacer tras recargar.")


def restauracion_sin_cuota(e: Escenario):
    p = e.pagina()
    anadir_concierto(p)
    copia = p.evaluate("fbBackupData()")
    copia["concerts"][0]["title"] = "Prueba de sustitución"
    provocar_fallo_de_cuota(p, "myFestival.journal.v2.transaction.")
    p.locator("#backup-file").set_input_files({
        "name": "ensayo.json", "mimeType": "application/json",
        "buffer": json.dumps(copia).encode("utf-8"),
    })
    for _ in range(50):
        if any("Cuota de prueba" in m for m in e.dialogos):
            break
        p.wait_for_timeout(100)
    exige(any("Cuota de prueba" in m for m in e.dialogos),
          "No se observó el error de cuota previsto en la restauración.")
    p.reload()
    exige(p.evaluate("fbBackupData().concerts.map(c => c.title)") == ["Ensayo A"],
          "Una restauración fallida ha alterado el concierto de prueba.")


def calendario(e: Escenario):
    p = e.pagina("agenda")
    p.evaluate("""() => {
        fbCommit({festivals:{'hellfest-2027':'ticket'},
                  fbTicketDays:{'hellfest-2027':['2027-06-17']}})
        renderAgenda()
    }""")
    p.locator(".ma-options-toggle").click()
    with p.expect_download() as info:
        p.get_by_text("Exportar selección (.ics)", exact=True).click()
    archivo = info.value
    try:
        contenido = archivo.path().read_text(encoding="utf-8")
    finally:
        archivo.delete()
    exige(contenido.count("BEGIN:VEVENT") == 1 and
          "DTSTART;VALUE=DATE:20270617" in contenido and
          "DTEND;VALUE=DATE:20270618" in contenido,
          "Una entrada de jueves debe producir solo ese día de calendario, con fin exclusivo.")


PRUEBAS = {
    "C01": ("P0", "Borrado frente a edición de concierto y validez de copia", concierto_eliminado),
    "C02": ("P0", "Dos gastos distintos del mismo viaje", gastos_en_paralelo),
    "C03": ("P1", "Cancelar sin cambios conserva el borrador ajeno", borrador_ajeno),
    "C04": ("P1", "Dos marcas distintas de equipaje", equipaje),
    "C05": ("P1", "Cerrar solo la porra que se ve", porra),
    "C06": ("P1", "Prioridad coherente si falla el almacenamiento", prioridad_sin_cuota),
    "C07": ("P1", "Validación de salida y reparto de gastos en copias", copia_de_viaje),
    "C08": ("P1", "Huso horario de un festival importado", huso_horario),
    "C09": ("Control", "Descubrir y reintentar Deshacer sin cuota", deshacer_descubrir),
    "C10": ("Control", "Restaurar sin cuota conserva el original", restauracion_sin_cuota),
    "C11": ("Control", "ICS respeta una entrada de un día", calendario),
}


def main():
    parser = argparse.ArgumentParser(description="Regresión local y aislada de FestiBolt")
    parser.add_argument("html", type=Path, help="Copia local de myFestival/index.html")
    parser.add_argument("--chromium", type=Path, help="Ejecutable Chromium local, si procede")
    parser.add_argument("--webkit", type=Path, help="Ejecutable WebKit local, si procede")
    parser.add_argument("--solo", nargs="+", choices=list(PRUEBAS), help="Pruebas que se ejecutarán")
    args = parser.parse_args()
    if not args.html.is_file():
        parser.error("No se encuentra el archivo HTML local.")
    if args.chromium and not args.chromium.is_file():
        parser.error("No se encuentra el ejecutable Chromium indicado.")
    html = args.html.read_bytes()
    ids = list(dict.fromkeys(args.solo or PRUEBAS))
    fallos = errores = 0
    with sync_playwright() as pw:
        exe = args.webkit or args.chromium
        opciones = {"executable_path": str(exe.resolve())} if exe else {}
        browser = (pw.webkit if args.webkit else pw.chromium).launch(headless=True, **opciones)
        print(f"{browser.browser_type.name} {browser.version} · {len(ids)} pruebas · red y caché de servicio desactivadas")
        for codigo in ids:
            gravedad, titulo, prueba = PRUEBAS[codigo]
            escenario = Escenario(browser, html)
            etiqueta = f"{codigo} [{gravedad}] {titulo}"
            try:
                prueba(escenario)
                exige(not escenario.errores, f"Error de página {escenario.errores[0:1]}")
                print(f"OK    {etiqueta}", flush=True)
            except AssertionError as fallo:
                fallos += 1
                print(f"FALLO {etiqueta}\n      {fallo}", flush=True)
                if escenario.errores:
                    print(f"      JavaScript: {escenario.errores[0]}", flush=True)
            except Exception as error:
                errores += 1
                print(f"ERROR {etiqueta}\n      {type(error).__name__}: {str(error)[:450]}", flush=True)
            finally:
                escenario.contexto.close()
                if escenario.servidor: escenario.servidor.shutdown(); escenario.servidor.server_close()
        browser.close()
    print(f"Resultado · {len(ids) - fallos - errores} correctas · {fallos} fallos · {errores} errores")
    return 2 if errores else int(fallos > 0)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print(f"Error al iniciar las pruebas: {error}", file=sys.stderr)
        sys.exit(2)
