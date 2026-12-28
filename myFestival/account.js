import {createRecoverySession} from './recovery-session.js';
import {openIndexedDBOutbox} from './import-outbox.js';
const projectRef='wcctmuykerwodgzmxdvl',kind='artist_preference';
const apikey=document.querySelector('[data-key][src="./account.js"]').dataset.key;
let refresh,expires,token,scope,session,engine,store;
function remember(auth){
 if(!auth.access_token||!auth.user?.id||(scope&&scope.accountId!==auth.user.id))throw Error('session');
 token=auth.access_token;refresh=auth.refresh_token;expires=Date.now()+1000*(auth.expires_in||3600);
}
async function post(path,body){
 if(path.startsWith('rest/')&&refresh&&Date.now()>expires-60000)
  remember(await post('auth/v1/token?grant_type=refresh_token',{refresh_token:refresh}));
 const res=await fetch('https://'+projectRef+'.supabase.co/'+path,{method:'POST',redirect:'error',credentials:'omit',
 headers:{apikey,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
 body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 if(!res.ok){
  if((path.startsWith('rest/')&&[401,403].includes(res.status))||(path.includes('grant_type=refresh_token')&&[400,401,403].includes(res.status))){
   ready=false;refresh=token=scope=session=engine=null;rerun=false;
   lock();form.hidden=false;q('div').hidden=true;q('aside').replaceChildren();form.reset();restoreChoice();
   status('Iniciar sesión','Vuelve a entrar para sincronizar. Se conservan tus cambios locales.');
  }
  throw Error('HTTP '+res.status);
 }
 return res.status===204?null:res.json();
}
const host=document.createElement('fb-account');
function lock(){
 document.body.classList.add('fb-locked');
 host.setAttribute('locked','');
 document.body.prepend(host);
 for(const d of document.querySelectorAll('dialog[open]'))d.close();
 q('details').open=true;
 window.scrollTo(0,0);
}
function unlock(){
 document.querySelector('header').after(host);
 host.removeAttribute('locked');
 document.body.classList.remove('fb-locked');
}
const root=host.attachShadow({mode:'open'});
root.innerHTML=`<style>
:host{display:block;color:#e4f2ff;font:14px system-ui;margin:6px 0 12px}
details{background:#10233a;border:1px solid #264563;border-radius:14px}
summary{padding:12px 14px;cursor:pointer;font-weight:650}span{float:right;color:#83ebc3;font-size:13px}
section{padding:0 14px 14px}input,button{box-sizing:border-box;font:inherit;font-size:16px;border:0;border-radius:10px;padding:12px;margin:4px 0}
input{width:100%;background:#081528;color:white}button{background:#86f1c7;color:#09273a;font-weight:650;cursor:pointer}
p{line-height:1.45;margin:7px 0;color:#cbdbed}small{display:block;padding:6px 0;overflow-wrap:anywhere}
 :host([locked]){display:grid;align-items:center;min-height:100vh;min-height:100dvh;margin:0;padding:24px 18px;box-sizing:border-box}
:host([locked]) details{max-width:390px;width:100%;margin:auto;border-radius:22px;box-shadow:0 20px 70px #0004}
:host([locked]) summary{display:none}
section{padding:18px 22px}
form button{width:100%;margin-top:16px}
strong{display:flex;align-items:center;gap:12px;font-size:26px;margin:6px 0 20px}
label{display:block;font-weight:600;margin-top:14px}
small{color:#ffd295;font-size:14px}
.remember{display:flex;align-items:center;gap:10px;min-height:44px;margin:6px 0 0;cursor:pointer}
.remember input{width:20px;height:20px;flex:none;margin:0;accent-color:#86f1c7}
#saveHint{font-size:14px;color:#b9cde2;margin:0 0 12px}
#saveResult{color:#86f1c7}
</style><details><summary>Mi cuenta <span role="status">Iniciar sesión</span></summary>
<section><form method="post" autocomplete="on"><strong><img alt="" src="./festibolt.svg" width="46" height="46">FestiBolt</strong><p>Beta privada · 28.12.7</p><p>Entra con tu cuenta autorizada para sincronizar tus preferencias.</p><label>Correo electrónico<input name="username" type="email" autocapitalize="none" spellcheck="false" placeholder="Correo de FestiBolt" autocomplete="username" required></label><label>Contraseña<input name="password" type="password" placeholder="Contraseña" autocomplete="current-password" required></label>
<label class="remember"><input id="rememberLogin" type="checkbox" aria-describedby="saveHint">Recordar mi correo</label>
<p id="saveHint">FestiBolt recordará tu correo. Tu navegador gestiona la contraseña. Usa esta opción solo en un dispositivo personal.</p>
<p>Sincronizamos favoritos, artistas pendientes, escuchas, valoraciones y prioridades. Tus notas e historial se quedan en este dispositivo.</p>
<button>Iniciar sesión</button></form>
<div hidden><p id="saveResult" role="status" hidden></p><p>Los cambios se sincronizan mientras la aplicación está abierta. Si la cierras o recargas, necesitarás conexión para volver a entrar. Al salir, los datos locales se conservan en este navegador.</p><button>Salir de la cuenta</button></div>
<small role="alert"></small><aside></aside></section></details>`;
const q=x=>root.querySelector(x),form=q('form'),status=(title,detail='')=>{q('span').textContent=title;q('small').textContent=detail};
const savedKey='festibolt.login.email.v1',emailField=form.elements.username,saveBox=q('#rememberLogin');
function restoreChoice(){
 try{const saved=localStorage.getItem(savedKey);saveBox.checked=!!saved;if(saved)emailField.value=saved}catch{}
}
restoreChoice();
saveBox.onchange=()=>{
 if(!saveBox.checked)try{localStorage.removeItem(savedKey)}catch{}
};
function saveChoice(address,password,enabled){
 const note=q('#saveResult');note.hidden=!enabled;note.textContent='';
 try{if(enabled)localStorage.setItem(savedKey,address);else localStorage.removeItem(savedKey)}
 catch{if(enabled)note.textContent='No se pudo recordar el correo. '}
 if(!enabled)return;
 const fallback='Para guardar la contraseña, usa el gestor de contraseñas del navegador.';
 try{
  if(!window.isSecureContext||!window.PasswordCredential||!navigator.credentials?.store){note.textContent+=fallback;return}
  const owner=scope;
  navigator.credentials.store(new PasswordCredential({id:address,password})).catch(()=>{if(scope===owner)note.textContent+=fallback});
 }catch{note.textContent+=fallback}
}
lock();
if(!navigator.onLine)status('Sin conexión','Para iniciar sesión necesitas conexión. Si ya tienes FestiBolt abierto, puedes seguir haciendo cambios allí.');
document.getElementById('fb-loading')?.remove();
// Cloud event IDs refer to the bundled artist. Quarantined or replaced IDs stay local.
function knownEvent(festivalId,showId){
 const seed=defaults.find(f=>f.id===festivalId)?.lineup.find(b=>b.id===showId);
 const current=catalog.find(f=>f.id===festivalId)?.lineup.find(b=>b.id===showId);
 return !!seed && !!current && artistKey(seed,festivalId)===current.artistKey;
}
const fields=['favorite','wishlist','listened','rating'];
// If preferences predate the first sign-in, never silently replace an explicit local choice.
// A reviewed remote revision is required before staging a conflicting local value.
let firstSyncKey, firstReview=false;
function localDifferences(r){
 if(r.deleted)return [];
 if(r.kind===kind){
  const k=r.record_key,local=state.artists[k];
  if(!local||!registry.has(k)||Object.hasOwn(manualArtists,k))return [];
  return fields.filter(f=>Object.hasOwn(local,f)&&Object.hasOwn(r.payload,f)&&local[f]!==r.payload[f])
    .map(f=>({p:['artists',k,f],v:local[f],remote:r.payload[f]}));
 }
 if(r.kind==='event_preference'){
  const [a,b]=JSON.parse(r.record_key),local=state.events[a]?.[b];
  if(knownEvent(a,b)&&local&&Object.hasOwn(local,'priority')&&local.priority!==r.payload.priority)
   return [{p:['events',a,b,'priority'],v:local.priority,remote:r.payload.priority}];
 }
 return [];
}
function reviewInitial(s,blocked,aside){
 if(!firstReview)return;
 let count=0;
 for(const r of s.remote){
  const target=id(r.kind,r.record_key);
  if(blocked.has(target))continue;
  const changes=localDifferences(r);
  if(!changes.length)continue;
  blocked.add(target);count++;
  const title=document.createElement('small');
  let label=registry.get(r.record_key)?.name||r.record_key;
  if(r.kind==='event_preference'){
   const [a,b]=JSON.parse(r.record_key),f=catalog.find(f=>f.id===a);
   label=f.name+' · '+fbPerformanceLabel(f.lineup.find(x=>x.id===b));
  }
  const names={favorite:'Favorito',wishlist:'Pendiente',listened:'Escuchado',rating:'Valoración',priority:'Prioridad'};
  const show=v=>v===true?'Sí':v===false?'No':v===null?'Sin valorar':FB_PRIORITY[v]||String(v);
  title.textContent=label+' · '+changes.map(c=>names[c.p.at(-1)]+': aquí '+show(c.v)+' / nube '+show(c.remote)).join(' · ');
  aside.append(title);
  for(const local of [false,true]){
   const btn=document.createElement('button');btn.textContent=local?'Conservar y subir mi cambio':'Usar la nube';
   btn.onclick=async()=>{
    if(working||!ready||!btn.isConnected)return;
    const current=(await engine.inspect()).remote.find(x=>id(x.kind,x.record_key)===target);
    if(!ready||working||!btn.isConnected||current?.revision!==r.revision||JSON.stringify(localDifferences(r))!==JSON.stringify(changes)){void sync();return}
    if(local)capture(changes);
    else{
     applying=true;
     try{if(!fbCommit({},changes.map(({p,remote})=>({p,v:remote}))))return;dirty=true}finally{applying=false}
     void sync();
    }
   };
   aside.append(btn);
  }
 }
 if(count)q('details').open=true;
 else if(!blocked.size){localStorage.setItem(firstSyncKey,'1');firstReview=false}
}
let prefix,working=false,applying=false,rerun=false,dirty=false,ready=false;
const id=(kind,key)=>JSON.stringify([kind,key]);
function pending(){
 const list=[];
 for(let i=0;i<localStorage.length;i++){
  const k=localStorage.key(i);
  if(k?.startsWith(prefix))list.push([k,JSON.parse(localStorage.getItem(k))]);
 }
 return list;
}
function capture(steps){
 if(applying||!ready)return;
 try{
  for(const {p,v,del} of steps){
   const [group,a,b,c]=p;
   let type,key,patch;
   if(group==='artists'&&fields.includes(b)&&registry.has(a)&&!Object.hasOwn(manualArtists,a)){
    type=kind;key=a;patch={[b]:del?(b==='rating'?null:false):v};
   }else if(group==='events'&&c==='priority'&&knownEvent(a,b)){
    type='event_preference';key=JSON.stringify([a,b]);patch={priority:del?'none':v};
   }else continue;
   const k=prefix+id(type,key),old=JSON.parse(localStorage.getItem(k)||'{}');
   localStorage.setItem(k,JSON.stringify({...old,...patch}));
   status('Guardando…');
  }
  void sync();
 }catch{status('Solo local','No hay espacio para guardar la cola.')}
}
window.fbCloudChanged=capture;
function apply(rows,blocked){
 const steps=[];
 for(const r of rows){
  if(r.deleted||blocked.has(id(r.kind,r.record_key)))continue;
  const k=r.record_key;
  if(r.kind===kind&&registry.has(k)&&!Object.hasOwn(manualArtists,k)){
   for(const f of fields)if(Object.hasOwn(r.payload,f)&&globalPrefs(k)[f]!==r.payload[f])
    steps.push({p:['artists',k,f],v:r.payload[f]});
  }else if(r.kind==='event_preference'){
   const [a,b]=JSON.parse(k);
   if(knownEvent(a,b)&&(state.events[a]?.[b]?.priority??'none')!==r.payload.priority)
    steps.push({p:['events',a,b,'priority'],v:r.payload.priority});
  }
 }
 if(steps.length){
  applying=true;
  try{if(!fbCommit({},steps))throw Error('storage');dirty=true}finally{applying=false}
 }
 if(!dirty||document.querySelector('dialog[open]')||document.activeElement?.matches('input,textarea,select,[contenteditable=true]'))return;
 if(location.hash.startsWith('#artista/')){
  const prefs=globalPrefs(decodeURIComponent(location.hash.slice(9)));
  for(const e of document.querySelectorAll('[data-cloud-field]')){
   if(e.type==='checkbox')e.checked=!!prefs[e.dataset.cloudField];else e.value=prefs.rating??'';
  }
 }else if(activeBandId){
  fastSyncVisible();
 }else if(area==='library'||area==='festivals')render();
 else if(area==='home')renderHome();
 dirty=false;
}
async function cycle(){
 let s=await engine.inspect();
 const busy=new Set(s.queue.map(x=>id(x.kind,x.recordKey)));
 for(const [k,raw] of pending()){
  const target=k.slice(prefix.length),[type,key]=JSON.parse(target);
  if(busy.has(target))continue;
  if(type==='event_preference'&&!knownEvent(...JSON.parse(key)))continue;
  const base=s.remote.find(r=>r.kind===type&&r.record_key===key);
  if(base?.deleted)continue;
  await engine.stage({kind:type,recordKey:key,payload:{...base?.payload,...raw},reviewedRevision:base?.revision??'0'},{confirmed:true});
  if(localStorage.getItem(k)===JSON.stringify(raw))localStorage.removeItem(k);
 }
 s=await engine.inspect();
 if(!navigator.onLine){status('Sin conexión','Se reintentará al recuperar la conexión.');return}
 for(const op of [...s.queue].sort((a,b)=>Number(b.status==='uncertain')-Number(a.status==='uncertain'))){
  if(op.status==='in_flight'){await engine.recoverInterrupted({confirm:true});rerun=true;return}
  if(op.status==='conflict')continue;
  const result=op.status==='uncertain'?await engine.retryUncertain(op.operationId):await engine.sendNext();
  if(result.status==='uncertain')throw Error('network');
 }
 for(let i=0;i<201;i++){
  const page=await engine.pullPage();
  if(page.status!=='pulled'||i===200)throw Error('pull');
  if(!page.hasMore)break;
 }
 s=await engine.inspect();
 const blocked=new Set([...s.queue.map(x=>id(x.kind,x.recordKey)),...pending().map(([k])=>k.slice(prefix.length))]);
 const aside=q('aside');aside.replaceChildren();
 reviewInitial(s,blocked,aside);
 apply(s.remote,blocked);
 for(const op of s.queue.filter(x=>x.status==='conflict')){
  const review=await engine.reviewConflict(op.operationId);
  const title=document.createElement('small');
  title.textContent=(registry.get(op.recordKey)?.name||op.recordKey)+' · Aquí '+JSON.stringify(review.local)+' · Nube '+JSON.stringify(review.remote);
  aside.append(title);
  for(const choice of review.remoteDeleted?['remote']:['remote','local']){
   const b=document.createElement('button');b.textContent=choice==='remote'?'Aceptar nube':'Conservar mi cambio';
   b.onclick=async()=>{if(working||!ready||!b.isConnected)return;await engine.resolveConflict(op.operationId,{choice,reviewedRemoteRevision:review.remoteRevision,confirmed:true});void sync()};
   aside.append(b);
  }
 }
 status(blocked.size?'Revisar cambios':'Sincronizado',blocked.size?'Hay cambios pendientes o en conflicto.':'Última consulta · '+new Date().toLocaleTimeString());
}
async function sync(){
 if(!ready)return;
 if(working){rerun=true;return}
 working=true;
 try{
  if(navigator.locks)await navigator.locks.request('festibolt-sync',cycle);else await cycle();
 }catch(e){if(ready)status('Pendiente','Comprueba tu conexión y vuelve a entrar si la sesión ha caducado. Se conserva la cola.')}
 finally{working=false;if(rerun){rerun=false;setTimeout(sync,80)}}
}
form.onsubmit=async e=>{
 e.preventDefault();if(form.inert||working)return;form.inert=true;form.querySelector('button').disabled=true;status('Conectando…','Conectando…');
 try{
  if(!navigator.onLine)throw Error('offline');
  const address=emailField.value.trim(),pw=form.elements.password,password=pw.value,enabled=saveBox.checked;
  const auth=await post('auth/v1/token?grant_type=password',{email:address,password});
  remember(auth);scope={projectRef,accountId:auth.user.id};
  store??=await openIndexedDBOutbox({name:'festibolt-private-beta-qa'});
  session=createRecoverySession({...scope,store,getActiveScope:()=>scope,supabase:{rpc:async(name,args)=>({data:await post('rest/v1/rpc/'+name,args)})}});
  const s=await session.status();
  if(s.status==='recovery_required')throw Error('restore');
  const allowed=await store.transact('qa-profile-owner',owner=>({next:owner??scope.accountId,result:!owner||owner===scope.accountId}));
  if(!allowed)throw Error('profile');
  if(s.status==='uninitialized')await session.initialize({confirmed:true});
  engine=await session.current();
  prefix='fb.pending.'+scope.accountId+'.'+s.remote+'.';
  firstSyncKey='fb.reviewed.v1.'+scope.accountId+'.'+s.remote;
  firstReview=localStorage.getItem(firstSyncKey)!=='1';
  unlock();ready=true;form.hidden=true;q('div').hidden=false;q('details').open=false;
  saveChoice(address,password,enabled);pw.value='';
  await sync();
  if(ready&&typeof fbWelcomeAfterLogin==='function'&&!q('details').open)fbWelcomeAfterLogin();
 }catch(e){ready=false;refresh=token=scope=session=engine=null;lock();form.hidden=false;q('div').hidden=true;status('Sin conectar',e.message==='offline'?'Necesitas conexión para iniciar sesión.':e.message==='restore'?'Restauración pendiente de revisión.':e.message==='profile'?'Este navegador pertenece a otra cuenta.':'Revisa tus credenciales y el acceso a la beta privada.')}
 finally{form.inert=false;form.elements.password.value='';form.querySelector('button').disabled=false}
};
q('div button').onclick=async()=>{
 ready=false;lock();form.hidden=false;form.querySelector('button').disabled=true;q('div').hidden=true;status('Cerrando…','Cerrando sesión…');
 while(working)await new Promise(r=>setTimeout(r,80));
 let ok=true;try{await post('auth/v1/logout?scope=local',{})}catch{ok=false}
 refresh=token=scope=session=engine=null;form.reset();restoreChoice();form.querySelector('button').disabled=false;form.hidden=false;q('div').hidden=true;q('aside').replaceChildren();status('Iniciar sesión',ok?'Sesión cerrada':'Salida local. Revocación pendiente.');
};
setInterval(()=>{if(!document.hidden&&navigator.onLine)void sync()},8000);
addEventListener('online',sync);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void sync()});
