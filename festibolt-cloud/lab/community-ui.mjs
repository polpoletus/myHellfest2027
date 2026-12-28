import {createCommunityClient,kinds,reasons} from "../community-client.mjs";
import {createDemoCommunity,demoPeople} from "./demo-community.mjs";
const backend=createDemoCommunity(),$=id=>document.getElementById(id),panel=$("panel");
const state={actor:demoPeople.alex.id,view:"notices",group:null,thread:null,unreadOnly:false,cursor:null};
let generation=0,busy=false;
const mk=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
const append=(parent,...children)=>{parent.append(...children);return parent};
const btn=(label,action,cls="secondary")=>{const b=mk("button",label,cls);b.type="button";b.addEventListener("click",()=>perform(action));return b};
const msg=(s="",error=false)=>{$("status").textContent=s;$("status").classList.toggle("error",error)};
const clear=()=>{state.cursor=null;state.group=null;state.thread=null};
const select=(options,label)=>{const s=mk("select");s.setAttribute("aria-label",label);for(const [v,t] of Object.entries(options)){const o=mk("option",t);o.value=v;s.append(o)}return s};
const date=s=>new Date(s).toLocaleString("es-ES",{dateStyle:"short",timeStyle:"short"});
const api=()=>{const actor=state.actor,g=generation;return createCommunityClient(backend.client(actor),{accountId:actor,projectRef:"synthetic-lab",isCurrent:(a,p)=>generation===g&&a===state.actor&&p==="synthetic-lab"})};
function locked(v){busy=v;document.querySelectorAll("button,input,textarea,select").forEach(e=>e.disabled=v)}
async function perform(action){
  if(busy)return;locked(true);msg();
  try{const message=await action(api());await render();msg(message??"")}
  catch{msg("No se pudo completar la operación. Comprueba los permisos, los datos o el límite de acciones e inténtalo de nuevo.",true)}
  finally{locked(false)}
}
for(const p of Object.values(demoPeople)){const o=mk("option",p.label);o.value=p.id;$("account").append(o)}
$("account").addEventListener("change",()=>{state.actor=$("account").value;generation++;clear();perform(async()=>{})});
document.querySelectorAll("[data-view]").forEach(b=>b.addEventListener("click",()=>{if(busy)return;state.view=b.dataset.view;clear();perform(async()=>{})}));
function heading(title,body){const h=mk("h1",title);h.id="heading";panel.replaceChildren(h,mk("p",body))}
function empty(message){panel.append(mk("p",message,"small"))}
function next(page){if(page.hasMore)panel.append(btn("Siguiente página",async()=>{state.cursor=page.next}));if(state.cursor!==null)panel.append(btn("Volver al inicio",async()=>{state.cursor=null}))}
function formField(form,label,id,tag,max){const l=mk("label",label);l.htmlFor=id;const input=mk(tag);input.id=id;input.required=true;input.maxLength=max;form.append(l,input);return input}
function submit(form,label,handler){const b=mk("button",label);b.type="submit";form.append(b);form.addEventListener("submit",e=>{e.preventDefault();perform(handler)});panel.append(form)}
function reportAction(parent,threadId,postId){
  const s=select(reasons,"Motivo de denuncia");const action=btn("Denunciar",async c=>{const r=await c.write(state.group.id,crypto.randomUUID(),"report",{threadId,postId,reason:s.value});return r.status==="duplicate"?"Ya existe una denuncia tuya para este contenido.":"Denuncia recibida en la cola del grupo."});
  parent.append(append(mk("div",undefined,"actions"),s,action));
}
async function render(){
  document.querySelectorAll("[data-view]").forEach(b=>b.setAttribute("aria-selected",String(b.dataset.view===state.view)));
  const c=api();
  if(state.view==="notices"){
    const p=await c.notices({cursor:state.cursor,unreadOnly:state.unreadOnly,limit:10});
    heading("Notificaciones","Avisos de tu cuenta de ejemplo. No se envían notificaciones push.");
    const label=mk("label",undefined,"row"),cb=mk("input");cb.type="checkbox";cb.checked=state.unreadOnly;cb.style.width="18px";
    label.append(cb,document.createTextNode(" Solo no leídas"));cb.addEventListener("change",()=>{state.unreadOnly=cb.checked;state.cursor=null;perform(async()=>{})});
    panel.append(append(mk("div",undefined,"row"),mk("span",p.unread+" sin leer","count"),label));
    if(!p.items.length)empty("No hay notificaciones en esta vista.");
    for(const n of p.items){
      const item=mk("article",undefined,"item"),t=mk("strong",kinds[n.kind]);
      if(!n.readAt)t.prepend(mk("span",undefined,"unread"));
      const subtitles={lineup:"Nuevo cartel de ejemplo disponible",schedule:"Cambio de horario de ejemplo",prediction:"Resultado de una porra de ejemplo",forum_reply:"Hay una respuesta en un hilo de tu grupo."};
      item.append(t,mk("p",subtitles[n.kind]??"Aviso de prueba"),mk("span",date(n.createdAt),"small"));
      const actions=mk("div",undefined,"actions");
      if(!n.readAt)actions.append(btn("Marcar como leída",async c=>{const r=await c.markRead(n.id);return r.status==="applied"?"Notificación leída.":"Notificación no disponible."}));
      if(n.kind==="forum_reply")actions.append(btn("Ir al foro",async c=>{let after=null,g=null;do{const page=await c.groups({after});g=page.items.find(x=>x.id===n.groupId);after=page.next}while(!g&&after);if(!g)throw Error("denied");state.view="forum";clear();state.group=g;state.thread={id:n.threadId,title:"Respuestas del hilo"}}));
      item.append(actions);panel.append(item);
    }
    next(p);
  }else if(state.view==="preferences"){
    const rows=await c.preferences();heading("Preferencias de notificación","Elige qué avisos quieres recibir dentro de FestiBolt. Recomendaciones y lanzamientos desactivados por defecto.");
    for(const row of rows){
      const label=mk("label",undefined,"check"),cb=mk("input");cb.type="checkbox";cb.checked=row.enabled;label.append(mk("span",kinds[row.kind]),cb);
      cb.addEventListener("change",()=>perform(async c=>{const r=await c.setPreference(row.kind,cb.checked,row.revision);return r.status==="conflict"?"Cambio simultáneo detectado; preferencias recargadas.":"Preferencia guardada."}));panel.append(label);
    }
    panel.append(mk("p","Se aplican a nuevos avisos; no eliminan los que ya has recibido. En el LAB solo las respuestas del foro generan avisos automáticos.","small"));
  }else if(!state.group){
    const p=await c.groups({after:state.cursor,limit:10});heading(state.view==="moderation"?"Administración del grupo":"Foros privados",state.view==="moderation"?"Cola limitada a grupos donde eres propietario o moderador.":"Solo aparecen tus grupos activos. El foro público está cerrado.");
    const rows=p.items.filter(g=>state.view!=="moderation"||g.role!=="member");
    if(!rows.length)empty("No hay grupos accesibles con este rol.");
    for(const g of rows)panel.append(append(mk("article",undefined,"item"),mk("strong",g.name),mk("span",({owner:"Propietario",moderator:"Moderador",member:"Miembro"})[g.role],"small"),btn("Abrir grupo",async()=>{state.group=g;state.cursor=null})));
    next(p);
  }else if(state.view==="moderation"){
    const g=state.group,p=await c.reports(g.id,{cursor:state.cursor,limit:10});heading(g.name,"Denuncias abiertas. Ocultar retira el contenido de las vistas del grupo sin borrarlo físicamente.");
    panel.append(btn("← Grupos",async()=>clear()));
    if(!p.items.length)empty("No hay denuncias abiertas.");
    for(const r of p.items){
      const item=append(mk("article",undefined,"item"),mk("strong",reasons[r.reason]),mk("p",r.excerpt??"Contenido ya oculto","content"),mk("span",date(r.createdAt),"small"));
      item.append(append(mk("div",undefined,"actions"),btn("Descartar",async c=>{const v=await c.write(g.id,crypto.randomUUID(),"moderate",{reportId:r.id,decision:"dismiss"});return v.status==="conflict"?"Ya revisada.":"Denuncia descartada."}),btn("Ocultar contenido",async c=>{const v=await c.write(g.id,crypto.randomUUID(),"moderate",{reportId:r.id,decision:"hide"});return v.status==="conflict"?"Ya revisada.":"Contenido ocultado y decisión auditada."},"danger")));panel.append(item);
    }
    next(p);
  }else if(!state.thread){
    const g=state.group,p=await c.forumPage(g.id,{cursor:state.cursor,limit:10});heading(g.name,"Hilos del grupo");
    panel.append(btn("← Grupos",async()=>clear()));
    if(!p.items.length)empty("Todavía no hay hilos visibles.");
    for(const t of p.items){const item=append(mk("article",undefined,"item"),mk("strong",t.title),mk("span",(t.mine?"Tú":"Miembro del grupo")+" · "+date(t.createdAt),"small"),btn("Ver conversación",async()=>{state.thread=t;state.cursor=null}));reportAction(item,t.id,null);panel.append(item)}
    next(p);
    const form=mk("form",undefined,"form"),title=formField(form,"Título","title","input",120),body=formField(form,"Mensaje de prueba","body","textarea",4000);
    submit(form,"Crear hilo",async c=>{const r=await c.write(g.id,crypto.randomUUID(),"thread",{title:title.value,body:body.value});state.thread={id:r.threadId,title:title.value};state.cursor=null;return "Hilo creado."});
  }else{
    const g=state.group,t=state.thread,p=await c.forumPage(g.id,{threadId:t.id,cursor:state.cursor,limit:10});heading(t.title,g.name);
    panel.append(btn("← Hilos",async()=>{state.thread=null;state.cursor=null}));
    if(!p.items.length)empty("No hay mensajes visibles.");
    for(const post of p.items){const item=append(mk("article",undefined,"item"),mk("span",(post.mine?"Tú":"Miembro del grupo")+" · "+date(post.createdAt),"small"),mk("p",post.body,"content"));reportAction(item,t.id,post.id);panel.append(item)}
    next(p);
    const form=mk("form",undefined,"form"),body=formField(form,"Tu respuesta de prueba","reply","textarea",4000);
    submit(form,"Responder",async c=>{await c.write(g.id,crypto.randomUUID(),"reply",{threadId:t.id,body:body.value});state.cursor=null;return "Respuesta publicada."});
  }
}
perform(async()=>{});
