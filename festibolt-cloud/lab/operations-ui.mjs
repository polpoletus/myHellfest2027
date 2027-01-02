import {createOperationsClient,fetchCatalogSnapshot,previewCatalogChanges,genres} from "../operations-contract.mjs";
import {createDemoOperations,demoPeople} from "./demo-operations.mjs";
import {createDemoSyncServer,fixtureAccount,fixtureProject} from "./demo-sync.mjs";
import {createSyncEngine} from "../sync-engine.mjs";
import {createMemoryOutboxStore} from "../import-outbox.mjs";
const backend=createDemoOperations(),syncServer=createDemoSyncServer(),$=id=>document.getElementById(id),panel=$("panel");
const state={actor:demoPeople.editor.id,view:"catalog",editing:null,preview:null,reviewing:null};
let generation=0,busy=false;
const mk=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
const append=(parent,...children)=>{parent.append(...children);return parent};
const btn=(label,action,cls="secondary")=>{const b=mk("button",label,cls);b.type="button";b.addEventListener("click",()=>perform(action));return b};
const msg=(s="",error=false)=>{$("status").textContent=s;$("status").classList.toggle("error",error)};
const api=()=>{const actor=state.actor,g=generation;return createOperationsClient(backend.client(actor),{accountId:actor,projectRef:"synthetic-lab",isCurrent:(a,p)=>generation===g&&a===state.actor&&p==="synthetic-lab"})};
const devices=["Móvil","Ordenador"].map(name=>({name,offline:false,engine:createSyncEngine({store:createMemoryOutboxStore(),transport:syncServer.transport(fixtureAccount,name),accountId:fixtureAccount,projectRef:fixtureProject,getActiveScope:async()=>({accountId:fixtureAccount,projectRef:fixtureProject})})}));
const seed=(async()=>{await syncServer.transport(fixtureAccount,"seed").write({kind:"artist_preference",recordKey:"fixture",operationId:crypto.randomUUID(),expectedRevision:"0",payload:{favorite:false,rating:5,seen:false},deleted:false});for(const d of devices)await d.engine.pullPage()})();
function locked(v){busy=v;document.querySelectorAll("button,input,textarea,select").forEach(e=>e.disabled=v)}
async function perform(action){
 if(busy)return;locked(true);msg();
 try{const message=await action(api());await render();msg(message??"")}
 catch(e){msg("Operación no completada: "+(e?.message??"no disponible")+". Revisa los datos o permisos.",true)}
 finally{locked(false)}
}
for(const p of Object.values(demoPeople)){const o=mk("option",p.label);o.value=p.id;$("account").append(o)}
$("account").addEventListener("change",()=>{state.actor=$("account").value;generation++;state.editing=null;state.preview=null;state.reviewing=null;perform(async()=>{})});
document.querySelectorAll("[data-view]").forEach(b=>b.addEventListener("click",()=>{if(busy)return;state.view=b.dataset.view;state.editing=null;state.preview=null;state.reviewing=null;perform(async()=>{})}));
function heading(title,body){const h=mk("h1",title);h.id="heading";panel.replaceChildren(h,mk("p",body))}
function field(parent,label,value="",type="text"){const l=mk("label",label),i=mk("input");i.type=type;i.value=value??"";append(l,i);parent.append(l);return i}
function select(parent,label,options,value){const l=mk("label",label),s=mk("select");s.setAttribute("aria-label",label);for(const [v,t] of options){const o=mk("option",t);o.value=v;s.append(o)}s.value=value??"";append(l,s);parent.append(l);return s}
function check(parent,label,value){const l=mk("label",undefined,"check"),i=mk("input");i.type="checkbox";i.checked=value;append(l,mk("span",label),i);parent.append(l);return i}
function prettyRow(r){return r.kind==="artist"?r.data.name:r.kind==="edition"?r.data.name:r.data.stage??"Actuación sin horario"}
function catalogForm(snapshot){
 const kind=state.editing.kind,row=state.editing.row,d=row?.data??{},form=mk("form",undefined,"form"),f={};
 form.append(mk("h2",(row?"Editar ":"Añadir ")+({artist:"artista",edition:"festival/edición",appearance:"actuación"})[kind]));
 if(kind==="artist"){f.name=field(form,"Nombre",d.name);f.country=field(form,"País (código ISO de 2 letras, opcional)",d.country);f.genre=select(form,"Género",[["","Sin clasificar"],...genres.map(g=>[g,g])],d.genre)}
 if(kind==="edition"){f.festivalKey=field(form,"Clave estable del festival",d.festivalKey);f.year=field(form,"Año",d.year??2027,"number");f.name=field(form,"Nombre",d.name);f.country=field(form,"País (código de 2 letras)",d.country);f.timezone=field(form,"Zona horaria IANA",d.timezone??"Europe/Madrid");if(row){f.festivalKey.readOnly=true;f.year.readOnly=true}}
 if(kind==="appearance"){
  f.editionId=select(form,"Festival",snapshot.rows.filter(r=>r.kind==="edition").map(r=>[r.id,r.data.name]),d.editionId??snapshot.rows.find(r=>r.kind==="edition")?.id);
  f.artistId=select(form,"Artista",snapshot.rows.filter(r=>r.kind==="artist").map(r=>[r.id,r.data.name]),d.artistId??snapshot.rows.find(r=>r.kind==="artist")?.id);
  f.legacyKey=field(form,"Clave estable de actuación",d.legacyKey);f.stage=field(form,"Escenario",d.stage);f.startsAt=field(form,"Inicio UTC (AAAA-MM-DDTHH:MM:SSZ; vacío si no hay)",d.startsAt);f.endsAt=field(form,"Fin UTC (AAAA-MM-DDTHH:MM:SSZ)",d.endsAt);f.status=select(form,"Estado",[["confirmed","Confirmada"],["cancelled","Cancelada"]],d.status??"confirmed");
 }
 const src=field(form,"Referencia de prueba (HTTPS)",row?.sourceUrl??"https://example.invalid/fixture");
 const b=mk("button","Previsualizar propuesta");b.type="submit";form.append(b);
 form.addEventListener("submit",e=>{e.preventDefault();perform(async()=>{
   let data;
   if(kind==="artist")data={name:f.name.value.trim(),country:f.country.value.trim().toUpperCase()||null,genre:f.genre.value||null};
   else if(kind==="edition")data={festivalKey:f.festivalKey.value.trim(),year:Number(f.year.value),name:f.name.value.trim(),country:f.country.value.trim().toUpperCase()||null,timezone:f.timezone.value.trim()};
   else data={editionId:f.editionId.value,artistId:f.artistId.value,legacyKey:f.legacyKey.value.trim(),stage:f.stage.value.trim()||null,startsAt:f.startsAt.value.trim()||null,endsAt:f.endsAt.value.trim()||null,status:f.status.value};
   const changes=[{kind,id:row?.id??crypto.randomUUID(),expectedRevision:row?.revision??"0",data,sourceUrl:src.value.trim()}];
   const plan=previewCatalogChanges(snapshot,snapshot.generation,changes);
   state.preview={id:crypto.randomUUID(),generation:snapshot.generation,changes,plan};state.editing=null;
 })});
 panel.append(form);
}
async function renderCatalog(c){
 const snap=await fetchCatalogSnapshot(c);heading("Catálogo centralizado","Generación publicada "+snap.generation+" · "+snap.rows.length+" fichas de prueba. Los cambios no llegan al catálogo hasta revisión independiente.");
 const editor=state.actor===demoPeople.editor.id;
 if(editor)panel.append(append(mk("div",undefined,"actions"),...["artist","edition","appearance"].map(k=>btn("Añadir "+({artist:"artista",edition:"festival",appearance:"actuación"})[k],async()=>{state.editing={kind:k};state.preview=null}))));
 for(const r of snap.rows){const item=append(mk("article",undefined,"item"),mk("strong",prettyRow(r)),mk("span",r.kind+" · revisión "+r.revision,"small"));if(editor)item.append(btn("Editar",async()=>{state.editing={kind:r.kind,row:r};state.preview=null}));panel.append(item)}
 if(state.editing&&editor)catalogForm(snap);
 if(state.preview&&editor){
   const p=state.preview;panel.append(mk("h2","Vista previa"),mk("pre",JSON.stringify(p.plan,null,2)),append(mk("div",undefined,"actions"),btn("Enviar a revisión",async c=>{await c.submit(p.id,p.generation,p.changes);state.preview=null;return "Propuesta enviada, pendiente de otra cuenta."},""),btn("Descartar",async()=>{state.preview=null})));
 }
}
async function renderReview(c){
 heading("Revisión independiente","Un revisor diferente del editor aprueba o rechaza lotes. La publicación es atómica.");
 if(![demoPeople.editor.id,demoPeople.reviewer.id].includes(state.actor)){panel.append(mk("p","Esta identidad no tiene permisos de catálogo."));return}
 let after=null,rows=[];do{const p=await c.proposals({after});rows.push(...p.items);after=p.next}while(after&&rows.length<100);
 if(!rows.length)panel.append(mk("p","No hay propuestas."));
 for(const p of rows){
   const item=append(mk("article",undefined,"item"),mk("strong",p.status+" · "+p.changes.length+" cambio(s)"),mk("span","Generación base "+p.baseGeneration+" · "+p.id.slice(0,12),"small"),mk("pre",JSON.stringify(p.changes,null,2)));
   if(p.status==="submitted"&&state.actor===demoPeople.reviewer.id)item.append(append(mk("div",undefined,"actions"),btn("Publicar lote",async c=>{const r=await c.decide(p.id,"publish");return "Resultado: "+r.status},""),btn("Rechazar",async c=>{await c.decide(p.id,"reject");return "Propuesta rechazada."},"danger")));
   panel.append(item);
 }
}
async function renderOnboarding(c){
 const p=await c.onboarding(),snap=await fetchCatalogSnapshot(c);heading("Configura tus intereses","Opcional. No hace falta introducir una ubicación precisa. La recomendación personalizada está desactivada por defecto.");
 const form=mk("form",undefined,"form"),country=field(form,"País (código de 2 letras, opcional)",p.data.country);
 form.append(mk("h2","Géneros (hasta cinco)"));const gs=genres.map(g=>[g,check(form,g,p.data.genres.includes(g))]);form.append(mk("h2","Artistas (hasta cinco)"));
 const as=snap.rows.filter(r=>r.kind==="artist").map(r=>[r.id,check(form,r.data.name,p.data.artistIds.includes(r.id))]);
 const rec=check(form,"Quiero recomendaciones personalizadas",p.data.recommendations),b=mk("button","Guardar preferencias");b.type="submit";form.append(b);
 form.addEventListener("submit",e=>{e.preventDefault();perform(async c=>{const r=await c.saveOnboarding(p.revision,{genres:gs.filter(x=>x[1].checked).map(x=>x[0]),artistIds:as.filter(x=>x[1].checked).map(x=>x[0]),country:country.value.trim().toUpperCase()||null,recommendations:rec.checked});return r.status==="applied"?"Preferencias guardadas.":"Conflicto de revisión; vuelve a editar."})});panel.append(form);
}
async function renderPrivacy(c){
 heading("Privacidad y datos","Solicitudes simuladas. Ni se exporta ni se elimina ninguna cuenta automáticamente.");
 if(state.actor===demoPeople.privacy.id){
   const rows=await c.privacyQueue();panel.append(mk("h2","Cola de revisión"));if(!rows.length)panel.append(mk("p","Sin solicitudes pendientes."));
   for(const r of rows)panel.append(append(mk("article",undefined,"item"),mk("strong",r.kind+" · "+r.status),mk("span",r.id,"small"),btn("Acusar recepción",async c=>{await c.acknowledgePrivacy(r.id);return "En revisión. No se ha ejecutado la solicitud."})));
 }else{
   const rows=await c.privacyRequests();
   panel.append(append(mk("div",undefined,"actions"),...["export","delete"].map(k=>btn(k==="export"?"Solicitar exportación":"Solicitar eliminación de prueba",async c=>{const r=await c.privacyRequest(crypto.randomUUID(),k);return "Solicitud "+r.status+". No se ha ejecutado."}))));
   for(const r of rows){const item=append(mk("article",undefined,"item"),mk("strong",(r.kind==="export"?"Exportación":"Eliminación")+" · "+r.status));if(r.status!=="cancelled")item.append(btn("Cancelar solicitud",async c=>{await c.cancelPrivacy(r.id);return "Solicitud cancelada."}));panel.append(item)}
 }
}
async function renderSync(){
 await seed;heading("Sincronización entre dispositivos","Dos dispositivos ficticios de la misma cuenta. Guarda localmente, envía y descarga manualmente; prueba la pérdida de conexión o una edición simultánea. No se usa almacenamiento real.");
 const grid=mk("div",undefined,"devices");
 for(const d of devices){
   const s=await d.engine.inspect(),row=s.remote.find(r=>r.record_key==="fixture"),op=s.queue[0],value=op?.payload??row?.payload??{};
   const box=append(mk("div",undefined,"device"),mk("h2",d.name),mk("p","Revisión remota conocida: "+(row?.revision??"0")+" · "+(d.offline?"Sin conexión":"Con conexión"),"small"));
   const online=check(box,"Simular desconexión",d.offline);online.addEventListener("change",()=>perform(async()=>{d.offline=online.checked;syncServer.setOffline(d.name,d.offline)}));
   if(!op){
     const f=check(box,"Favorito",value.favorite??false),seen=check(box,"Ya visto",value.seen??false),rating=field(box,"Puntuación (0–10)",value.rating??5,"number");rating.min=0;rating.max=10;rating.step="1";
     box.append(btn("Guardar edición local",async()=>{const r=await d.engine.stage({kind:"artist_preference",recordKey:"fixture",reviewedRevision:row?.revision??"0",payload:{favorite:f.checked,seen:seen.checked,rating:Number(rating.value)}},{confirmed:true});return d.name+": "+r.status},""));
   }else{
     box.append(mk("strong","Cola: "+op.status),mk("pre",JSON.stringify(op.payload,null,2)));
     if(op.status==="uncertain")box.append(btn("Reintentar misma operación",async()=>{const r=await d.engine.retryUncertain(op.operationId);return d.name+": "+r.status}));
     if(op.status==="conflict"){
       try{const review=await d.engine.reviewConflict(op.operationId);box.append(mk("pre",JSON.stringify(review,null,2)));
        for(const choice of ["remote","local",...(review.status==="merge_available"?["merge"]:[])]){
          if(review.remoteDeleted&&choice!=="remote")continue;
          box.append(btn(({remote:"Conservar nube",local:"Conservar mi edición",merge:"Aceptar combinación"})[choice],async()=>{const r=await d.engine.resolveConflict(op.operationId,{choice,reviewedRemoteRevision:review.remoteRevision,confirmed:true});return r.status}));
        }
       }catch{box.append(mk("p","Descarga primero la última versión para revisar el conflicto.","small"))}
     }
   }
   box.append(append(mk("div",undefined,"actions"),btn("Descargar",async()=>{const r=await d.engine.pullPage();return d.name+": "+r.status}),btn("Enviar",async()=>{const r=await d.engine.sendNext();return d.name+": "+r.status}),btn("Perder próxima respuesta",async()=>{syncServer.loseNext(d.name);return "La próxima escritura podrá quedar incierta."})));
   grid.append(box);
 }
 panel.append(grid);
}
async function render(){
 document.querySelectorAll("[data-view]").forEach(b=>b.setAttribute("aria-selected",String(b.dataset.view===state.view)));
 const c=api();if(state.view==="catalog")await renderCatalog(c);else if(state.view==="review")await renderReview(c);else if(state.view==="onboarding")await renderOnboarding(c);else if(state.view==="privacy")await renderPrivacy(c);else await renderSync();
}
perform(async()=>{});
