import {createRequire} from "node:module";
import {fileURLToPath, pathToFileURL} from "node:url";
import os from "node:os";
import {createServer} from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
const testDeps=process.env.FESTIBOLT_TEST_DEPS??path.join(os.tmpdir(),"festibolt-real-lab");
const require=createRequire(path.join(path.resolve(testDeps),"package.json"));
const root=path.resolve(process.argv[2]??fileURLToPath(new URL("..",import.meta.url)));
const {default:chromium}=await import(pathToFileURL(require.resolve("@sparticuz/chromium")).href);
const {chromium:pw}=require("playwright-core");
const output=path.resolve(process.env.FESTIBOLT_TEST_OUTPUT??path.join(os.tmpdir(),"festibolt-real-lab"));
await fs.mkdir(output,{recursive:true});
const server=createServer(async(req,res)=>{try{
 const file=path.resolve(root,"."+new URL(req.url,"http://localhost").pathname);
 if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}
 const body=await fs.readFile(file);res.writeHead(200,{"Content-Type":file.endsWith(".mjs")?"application/javascript":file.endsWith(".html")?"text/html; charset=utf-8":"application/octet-stream","Cache-Control":"no-store"});res.end(body)
}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,"127.0.0.1",r));const origin="http://127.0.0.1:"+server.address().port;
const browser=await pw.launch({executablePath:await chromium.executablePath(),headless:true,args:chromium.args});
console.log("BROWSER",browser.version());
const context=await browser.newContext({viewport:{width:1366,height:900}});
await context.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
const page=await context.newPage();page.setDefaultTimeout(10000);const errors=[];page.on("pageerror",e=>errors.push(e.message));
const button=(name,scope=page)=>scope.getByRole("button",{name,exact:true});
const click=(name,scope=page)=>button(name,scope).click();
const visible=(s,scope=page)=>scope.getByText(s,{exact:false}).first().waitFor({state:"visible"});
const status=async(s)=>{await page.waitForFunction(s=>document.getElementById("status")?.textContent.includes(s),s)};
const open=async(file)=>{await page.goto(origin+"/"+file);await page.locator("h1").first().waitFor()};
const choose=async(label)=>{await page.locator("#account").selectOption({label});await page.waitForFunction(()=>![...document.querySelectorAll("nav button")].some(b=>b.disabled))};
const checks=[];const fail=[];
async function scenario(name,fn){const start=errors.length;try{await fn();assert.equal(errors.length,start,errors.slice(start).join(";"));console.log("PASS",name);checks.push(name)}catch(e){console.error("FAIL",name,e.message);console.error("PAGE", (await page.locator("body").innerText().catch(()=>"(unavailable)")).slice(0,2000));fail.push(name);await page.screenshot({path:path.join(output,"fail-"+fail.length+".png")}).catch(()=>{})}}
try{
 await scenario("IndexedDB actual: importación, dos conexiones y recuperación",async()=>{
  await open("tests/browser-storage-contract.html");await page.waitForFunction(()=>/^(PASS|FAIL):/.test(document.getElementById("result").textContent));
  assert.match(await page.locator("#result").innerText(),/^PASS:/);console.log(await page.locator("#result").innerText());
 });
 await scenario("IndexedDB actual: sincronización, pérdida de respuesta y reapertura",async()=>{
  await open("tests/sync-browser-contract.html");await page.waitForFunction(()=>/PASS TOTAL|FAIL:/.test(document.getElementById("result").textContent));
  const result=await page.locator("#result").innerText();assert.match(result,/PASS TOTAL/);console.log(result);
 });
 await scenario("Cuenta: login, edición, cierre y aislamiento de perfiles",async()=>{
  await open("lab/index.html");await click("Crear cuenta");await status("Alta real cerrada");await click("Recuperar acceso");await status("Recuperación simulada");
  await click("Entrar en la demo");await visible("Tu perfil");await page.locator("#display-name").fill("Alex fixture QA");await page.locator("#locale").selectOption("fr");await click("Guardar perfil de prueba");await status("Perfil de prueba guardado");
  await click("Cerrar sesión");await visible("Tu cuenta FestiBolt");await page.locator("#account").selectOption("sam@example.invalid");await click("Entrar en la demo");await visible("Tu perfil");assert.equal(await page.locator("#display-name").inputValue(),"Sam");assert.equal(await page.locator("#locale").inputValue(),"ca");
  await click("Cerrar sesión");await page.locator("#account").selectOption("alex@example.invalid");await click("Entrar en la demo");await visible("Tu perfil");assert.equal(await page.locator("#display-name").inputValue(),"Alex fixture QA");
  await page.screenshot({path:path.join(output,"account-desktop.png")});
 });
 await scenario("Comunidad: lectura, respuesta, notificación, denuncia, moderación y acceso privado",async()=>{
  await open("lab/community.html");await visible("3 sin leer");
  await button("Marcar como leída").first().click();await visible("2 sin leer");await click("Foro privado");await click("Abrir grupo");
  await page.locator("#title").fill("Hilo QA ficticio");await page.locator("#body").fill("Mensaje de prueba QA");await click("Crear hilo");await status("Hilo creado");
  await choose("Sam · miembro");await click("Abrir grupo");await page.locator("article").filter({hasText:"Hilo QA ficticio"}).getByRole("button",{name:"Ver conversación"}).click();await page.locator("#reply").fill("Respuesta QA ficticia");await click("Responder");await status("Respuesta publicada");
  await choose("Alex · propietario");await click("Notificaciones");await visible("Hay una respuesta en un hilo de tu grupo.");await click("Ir al foro");await visible("Respuesta QA ficticia");
  await page.locator("article").filter({hasText:"Respuesta QA ficticia"}).getByRole("button",{name:"Denunciar"}).click();await status("Denuncia recibida");
  await choose("Jo · moderador");await click("Moderación");await click("Abrir grupo");await visible("Respuesta QA ficticia");await click("Ocultar contenido");await status("Contenido ocultado");
  await click("Foro privado");await click("Abrir grupo");await page.locator("article").filter({hasText:"Hilo QA ficticio"}).getByRole("button",{name:"Ver conversación"}).click();await visible("Mensaje de prueba QA");assert.equal(await page.getByText("Respuesta QA ficticia",{exact:true}).count(),0);
  await choose("Noa · sin acceso");await visible("Grupo privado de Noa");assert.equal(await page.getByText("Viaje al festival · 2027",{exact:true}).count(),0);
 });
 await scenario("Catálogo: propuesta, revisión independiente y publicación",async()=>{
  await open("lab/operations.html");await visible("Generación publicada 1");await click("Añadir artista");await page.getByLabel("Nombre",{exact:true}).fill("Artista QA ficticio");await page.getByLabel("País (código ISO de 2 letras, opcional)").fill("ES");await page.getByLabel("Género",{exact:true}).selectOption("metal");await click("Previsualizar propuesta");await visible("Vista previa");await click("Enviar a revisión");await status("Propuesta enviada");await visible("Generación publicada 1");
  await click("Revisión");await visible("submitted");assert.equal(await button("Publicar lote").count(),0);
  await choose("Revisor independiente");await click("Publicar lote");await status("Resultado: published");await click("Catálogo");await visible("Generación publicada 2");await visible("Artista QA ficticio");
  await page.screenshot({path:path.join(output,"catalog-desktop.png")});
 });
 await scenario("Onboarding y privacidad: preferencias, solicitud, revisión y cancelación",async()=>{
  // Same page as catalog; newly published fixture remains available.
  await choose("Usuario de prueba");await click("Onboarding");await page.getByLabel("metal",{exact:true}).check();await page.getByLabel("Artista QA ficticio",{exact:true}).check();await page.getByLabel("País (código de 2 letras, opcional)").fill("ES");await click("Guardar preferencias");await status("Preferencias guardadas");assert.equal(await page.getByLabel("metal",{exact:true}).isChecked(),true);
  await click("Privacidad");await click("Solicitar eliminación de prueba");await status("Solicitud pending");await choose("Operador de privacidad");await click("Acusar recepción");await status("En revisión");await choose("Usuario de prueba");await visible("Eliminación · in_review");await click("Cancelar solicitud");await status("Solicitud cancelada");await visible("Eliminación · cancelled");
 });
 await scenario("Dos dispositivos: edición simultánea, conciliación y pérdida de respuesta",async()=>{
  await click("Sincronización");await visible("Sincronización entre dispositivos");
  const mobile=()=>page.locator(".device").filter({has:page.getByRole("heading",{name:"Móvil",exact:true})});
  const pc=()=>page.locator(".device").filter({has:page.getByRole("heading",{name:"Ordenador",exact:true})});
  await mobile().getByLabel("Favorito",{exact:true}).check();await click("Guardar edición local",mobile());await status("Móvil: queued");
  await pc().getByLabel("Ya visto",{exact:true}).check();await click("Guardar edición local",pc());await status("Ordenador: queued");
  await click("Enviar",mobile());await status("Móvil: applied");await click("Enviar",pc());await status("Ordenador: conflict");await click("Descargar",pc());await status("Ordenador: pulled");await click("Aceptar combinación",pc());await status("queued");
  await click("Perder próxima respuesta",pc());await status("próxima escritura");await click("Enviar",pc());await status("Ordenador: uncertain");await click("Reintentar misma operación",pc());await status("Ordenador: applied");
  await click("Descargar",mobile());await status("Móvil: pulled");assert.equal(await mobile().getByLabel("Favorito",{exact:true}).isChecked(),true);assert.equal(await mobile().getByLabel("Ya visto",{exact:true}).isChecked(),true);
 });
 await scenario("Diseño móvil: 390×844, tres demos y controles visibles",async()=>{
  await page.setViewportSize({width:390,height:844});
  for(const file of ["lab/index.html","lab/community.html","lab/operations.html"]){
   await open(file);await page.waitForFunction(()=>document.querySelector("h1"));
   const sizes=await page.evaluate(()=>({w:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));assert.ok(sizes.scroll<=sizes.w+2,JSON.stringify({file,...sizes}));
   await page.screenshot({path:path.join(output,file.split("/").at(-1).replace(".html","-mobile.png"))});
  }
 });
 console.log("BROWSER RESULTS",JSON.stringify({passed:checks.length,failed:fail.length,checks,fail,errors}));
 if(fail.length)process.exitCode=1;
}finally{await browser.close();await new Promise(r=>server.close(r))}
