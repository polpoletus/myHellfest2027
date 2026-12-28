import {createRecoverySession} from './recovery-session.mjs';
import {openIndexedDBOutbox} from './import-outbox.mjs';
const projectRef='wcctmuykerwodgzmxdvl',kind='artist_preference';
const apikey=document.querySelector('[data-key][src="/beta-ui.mjs"]').dataset.key;
const panel=document.createElement('details');
panel.style.cssText='max-width:680px;margin:12px auto;padding:16px;background:#10243f;color:white;border-radius:16px';
panel.innerHTML=`<summary>⚡ Beta privada · Favoritos</summary>
<p>Solo QA. Usa un perfil de navegador exclusivo por cuenta. La biblioteca local y la cola permanecen en el dispositivo al salir.</p>
<div id="qaLogin"><input type="email" placeholder="Correo QA"><input type="password" placeholder="Contraseña" autocomplete="off"></div>
<p role="status"></p><div id="qaActions"></div>`;
const host=document.createElement('fb-beta'),root=host.attachShadow({mode:'open'});
const style=document.createElement('style');
style.textContent='details{font:15px/1.5 system-ui;overflow-wrap:anywhere}summary{cursor:pointer;font-weight:700}button,input{box-sizing:border-box;max-width:100%;margin:4px;padding:10px;border:none;border-radius:8px;font:inherit}button{background:#96f3c8;color:#10243f;cursor:pointer}p[role]{color:#96f3c8}';
root.append(style,panel);document.body.prepend(host);
const login=panel.querySelector('#qaLogin'),msg=panel.querySelector('p[role]'),actions=panel.querySelector('#qaActions');
let token,scope,session,engine,store;
async function post(path,body){
 const res=await fetch('https://'+projectRef+'.supabase.co/'+path,{method:'POST',redirect:'error',credentials:'omit',
 headers:{apikey,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
 body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw Error('HTTP '+res.status);
 return res.status===204?null:res.json();
}
function button(label,fn,parent=actions){
 const b=document.createElement('button');b.textContent=label;parent.append(b);
 b.onclick=async()=>{
  panel.inert=true;msg.textContent='Comprobando…';
  try{const info=await fn();await draw();msg.textContent=info||'Listo'}
  catch(e){msg.textContent='Operación incompleta. Revisa conexión, permisos y sesión. La cola se conserva.';
   if(token&&!engine)actions.replaceChildren(),exitButton();
  }finally{panel.inert=false}
 };
}
function exitButton(){button('Salir',async()=>{
 let ok=true;try{await post('auth/v1/logout?scope=local',{})}catch{ok=false}
 token=scope=session=engine=null;
 return ok?'Sesión cerrada':'Salida local. Revocación remota sin confirmar.';
})}
async function connect(){
 const [email,pw]=login.querySelectorAll('input');
 const password=pw.value;pw.value='';
 const auth=await post('auth/v1/token?grant_type=password',{email:email.value.trim(),password});
 if(!auth.access_token||!auth.user?.id)throw Error();
 token=auth.access_token;login.hidden=true;email.value='';
 scope={projectRef,accountId:auth.user.id};
 store??=await openIndexedDBOutbox({name:'festibolt-private-beta-qa'});
 session=createRecoverySession({...scope,store,getActiveScope:()=>scope,
 supabase:{rpc:async(name,args)=>({data:await post('rest/v1/rpc/'+name,args)})}});
 const s=await session.status();
 const allowed=await store.transact('qa-profile-owner',owner=>({next:owner??scope.accountId,result:!owner||owner===scope.accountId}));
 if(!allowed){session=null;return 'Este perfil pertenece a otra cuenta. Sal y usa un perfil independiente.'}
 if(s.status==='uninitialized')await session.initialize({confirmed:true});
 if(s.status==='recovery_required')return 'Restauración detectada. Envíos bloqueados hasta revisión.';
 engine=await session.current();
 return 'Cuenta QA conectada. Sin envíos automáticos.';
}
async function pull(){
 for(let n=0;n<201;n++){
  const p=await engine.pullPage();
  if(p.status!=='pulled')throw Error();
  if(!p.hasMore)return 'Copia remota actualizada. Revisa antes de aplicar.';
 }
 throw Error();
}
function line(t){const p=document.createElement('p');p.textContent=t;actions.append(p);return p}
async function draw(){
 actions.replaceChildren();login.hidden=!!token;
 if(!token)return button('Entrar y consultar LAB',connect);
 exitButton();
 if(!engine){
  if(session)button('Revisar cola anterior',async()=>{
   const p=await session.preview();
   return p.review.map(r=>r.recordKey+' · '+r.status).join(' / ')||'Sin pendientes antiguos';
  });
  return;
 }
 const s=await engine.inspect();
 button('Actualizar nube',pull);
 button('Releer favoritos locales',async()=>{});
 line('Cola de esta cuenta · '+s.queue.length);
 for(const op of s.queue){
  line(op.recordKey+' · '+op.status+' · Favorito local pendiente: '+String(op.payload?.favorite));
  if(op.status==='uncertain')button('Reintentar misma operación',async()=>(await engine.retryUncertain(op.operationId)).status);
  if(op.status==='in_flight')button('Recuperar envío interrumpido',async()=>{
   if(confirm('¿Has cerrado todas las otras pestañas de prueba?'))await engine.recoverInterrupted({confirm:true});
  });
  if(op.status==='conflict')button('Revisar conflicto',async()=>{
   await pull();
   const v=await engine.reviewConflict(op.operationId);
   if(confirm('Nube: '+(v.remoteDeleted?'eliminado':String(v.remote?.favorite))+' · ¿Descartar solo el envío pendiente y conservar el dato de nube? El favorito local seguirá intacto.'))
    await engine.resolveConflict(op.operationId,{choice:'remote',reviewedRemoteRevision:v.remoteRevision,confirmed:true});
  });
 }
 if(s.queue.some(o=>o.status==='queued'))button('Enviar siguiente',async()=>{
  const r=await engine.sendNext();
  return ({applied:'Envío confirmado',conflict:'Conflicto. Revisa ambas versiones.',uncertain:'Resultado incierto. Reintenta con el mismo identificador.'})[r.status]||r.status;
 });
 const remote=new Map(s.remote.filter(r=>r.kind===kind).map(r=>[r.record_key,r]));
 const keys=new Set([...Object.keys(state.artists).filter(k=>globalPrefs(k).favorite),...remote.keys()]);
 line('Solo se compara la marca de favorito. Marca artistas en Biblioteca y pulsa Releer.');
 for(const k of keys){
  if(!registry.has(k)||Object.hasOwn(manualArtists,k))continue;
  const r=remote.get(k),favorite=globalPrefs(k).favorite;
  if(r?.deleted||r?.payload?.favorite===favorite||s.queue.some(o=>o.recordKey===k&&o.kind===kind))continue;
  const row=line(registry.get(k).name+' · Local '+(favorite?'★':'☆')+' · Nube '+(r?.payload?.favorite==null?'—':r.payload.favorite?'★':'☆'));
  button('Preparar envío',async()=>{
   if(globalPrefs(k).favorite!==favorite)throw Error();
   await engine.stage({kind,recordKey:k,payload:{...r?.payload,favorite},reviewedRevision:r?.revision??'0'},{confirmed:true});
   return 'Guardado en la cola local';
  },row);
  if(typeof r?.payload?.favorite==='boolean')button('Aplicar nube a este artista',async()=>{
   if(!fbFlushDrafts()||globalPrefs(k).favorite!==favorite||!saveGlobal(k,{favorite:r.payload.favorite}))throw Error();
   render();return 'Favorito actualizado';
  },row);
 }
}
await draw();
