import {createRecoverySession} from './recovery-session.js';
import {openIndexedDBOutbox} from './import-outbox.js';
const projectRef='wcctmuykerwodgzmxdvl',kind='artist_preference';
const apikey=document.querySelector('[data-key][src="./account.js"]').dataset.key;
let refresh,expires,token,scope,session,engine,store;
// One browser sign-in owns every request and engine instance. Account ID
// alone is not a session identity: a new login to the same account has a
// different generation. A closing account may only send its logout request.
let authGeneration=0,closing=false,refreshFlight=null;
const lockWaiters=new Set();
function cancelLockWaiters(){for(const c of lockWaiters)c.abort()}
async function withSyncLock(run,g=authGeneration){
 requireGeneration(g);
 const controller=new AbortController();lockWaiters.add(controller);
 try{return await navigator.locks.request('festibolt-sync',{signal:controller.signal},()=>{requireGeneration(g);return run()})}
 finally{lockWaiters.delete(controller)}
}
function requireGeneration(g,allowClosing=false){
 if(g!==authGeneration||(closing&&!allowClosing))throw Error('AUTH_CONTEXT_CHANGED');
}
function clearAuth(){
 refresh=expires=token=scope=session=engine=null;refreshFlight=null;
}
function remember(auth,g){
 requireGeneration(g);
 if(!auth.access_token||!auth.user?.id||(scope&&scope.accountId!==auth.user.id))throw Error('session');
 token=auth.access_token;refresh=auth.refresh_token;expires=Date.now()+1000*(auth.expires_in||3600);
}
function invalidateAuth(g,bearer){
 // An old generation, or an old access token after renewal, cannot revoke
 // the active login when its delayed HTTP error finally arrives.
 if(g!==authGeneration||closing||!ready||bearer!==token)return;
 authGeneration++;cancelLockWaiters();ready=false;rerun=false;clearAuth();
 lock();form.hidden=false;q('div').hidden=true;q('aside').replaceChildren();form.reset();restoreChoice();
 status('Iniciar sesión','Vuelve a entrar para sincronizar. Se conservan tus cambios locales.');
}
async function renew(g){
 requireGeneration(g);
 if(refreshFlight?.generation===g){await refreshFlight.promise;requireGeneration(g);return}
 if(!refresh||Date.now()<=expires-60000)return;
 const flight={generation:g,promise:null},credential=refresh;
 flight.promise=(async()=>{
  const auth=await post('auth/v1/token?grant_type=refresh_token',{refresh_token:credential},g);
  remember(auth,g);
 })();
 refreshFlight=flight;
 try{await flight.promise;requireGeneration(g)}finally{if(refreshFlight===flight)refreshFlight=null}
}
async function post(path,body,g=authGeneration){
 const logout=path==='auth/v1/logout?scope=local';
 requireGeneration(g,logout);
 if(path.startsWith('rest/'))await renew(g);
 requireGeneration(g,logout);
 const bearer=token;
 const res=await fetch('https://'+projectRef+'.supabase.co/'+path,{method:'POST',redirect:'error',credentials:'omit',
 headers:{apikey,'Content-Type':'application/json',...(bearer?{Authorization:'Bearer '+bearer}:{})},
 body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 requireGeneration(g,logout);
 if(!res.ok){
  if((path.startsWith('rest/')&&[401,403].includes(res.status))||(path.includes('grant_type=refresh_token')&&[400,401,403].includes(res.status)))invalidateAuth(g,bearer);
  throw Error('HTTP '+res.status);
 }
 const result=res.status===204?null:await res.json();
 requireGeneration(g,logout);
 return result;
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
aside button[data-sync-choice]:disabled{opacity:.55;cursor:progress}
form button{width:100%;margin-top:16px}
form button:disabled{background:#374c61;color:#f0f6fc;cursor:not-allowed}
#loginNetwork{font-weight:600;overflow-wrap:anywhere;color:#86f1c7}
#loginNetwork:empty{margin:0}
#loginNetwork[data-offline]{color:#ffd295}
strong{display:flex;align-items:center;gap:12px;font-size:26px;margin:6px 0 20px}
label{display:block;font-weight:600;margin-top:14px}
small{color:#ffd295;font-size:14px}
.remember{display:flex;align-items:center;gap:10px;min-height:44px;margin:6px 0 0;cursor:pointer}
.remember input{width:20px;height:20px;flex:none;margin:0;accent-color:#86f1c7}
#saveHint{font-size:14px;color:#b9cde2;margin:0 0 12px}
#saveResult{color:#86f1c7}
</style><details><summary>Mi cuenta <span role="status">Iniciar sesión</span></summary>
<section><form method="post" autocomplete="on"><strong><img alt="" src="./festibolt.svg" width="46" height="46">FestiBolt</strong><p>Beta privada · ${document.querySelector('meta[name="festibolt-build"]').content.replace(/^season-\d{4}(\d{2})(\d{2})-(\d+)$/,'$2.$1.$3')}</p><p>Entra con tu cuenta autorizada para sincronizar tus preferencias.</p><label>Correo electrónico<input name="username" type="email" autocapitalize="none" spellcheck="false" placeholder="Correo de FestiBolt" autocomplete="username" required></label><label>Contraseña<input name="password" type="password" placeholder="Contraseña" autocomplete="current-password" required></label>
<label class="remember"><input id="rememberLogin" type="checkbox" aria-describedby="saveHint">Recordar mi correo</label>
<p id="saveHint">FestiBolt recordará tu correo. Tu navegador gestiona la contraseña. Usa esta opción solo en un dispositivo personal.</p>
<p>Sincronizamos tu perfil musical (géneros, artistas, ciudad y alcance), favoritos, artistas pendientes, escuchas, valoraciones y prioridades. Tus notas e historial se quedan en este dispositivo.</p>
<p id="loginNetwork" role="status" aria-atomic="true"></p>
<button aria-describedby="loginNetwork">Iniciar sesión</button></form>
<div hidden><p id="saveResult" role="status" hidden></p><p>Los cambios se sincronizan mientras la aplicación está abierta. Si la cierras o recargas, necesitarás conexión para volver a entrar. Al salir, los datos locales se conservan en este navegador.</p><button>Salir de la cuenta</button><button id="exportRestoreArchive" type="button" hidden>Descargar cambios archivados</button></div>
<small role="alert"></small><aside></aside></section></details>`;
const q=x=>root.querySelector(x),form=q('form'),status=(title,detail='')=>{
 if(title==='Sincronizado'&&!navigator.onLine){title='Sin conexión';detail='Se reintentará al recuperar la conexión.'}
 const profileStatus=({'Perfil en edición':'editing','Perfil local':'local','Perfil pendiente':'pending','Sin conexión':'offline'})[title]||'';
 if(host.dataset.profileStatus!==profileStatus){
  host.dataset.profileStatus=profileStatus;
  if(typeof fbProfileNotice==='function')fbProfileNotice(profileStatus)
 }
 q('span').textContent=title;q('small').textContent=detail};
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
// Keep connectivity separate from auth errors and logout/revocation warnings.
const loginNetwork=q('#loginNetwork'),submitLogin=form.querySelector('button');
function updateLoginNetwork(){
 const offline=!navigator.onLine,wasOffline=loginNetwork.hasAttribute('data-offline');
 loginNetwork.toggleAttribute('data-offline',offline);
 submitLogin.disabled=offline||form.inert||closing;
 submitLogin.textContent=fbX('Iniciar sesión','Sign in','Se connecter','Inicia la sessió');
 if(offline){
  loginNetwork.textContent=fbX('Sin conexión. Para entrar necesitas internet. Si tienes otra pestaña abierta con tu sesión, puedes seguir usándola.','Offline. Sign-in requires internet. You can keep using another tab where you are already signed in.','Hors ligne. Une connexion Internet est nécessaire. Vous pouvez continuer dans un autre onglet déjà connecté.','Sense connexió. Per entrar necessites internet. Si tens una altra pestanya amb la sessió oberta, pots continuar fent-la servir.');
 }else if(wasOffline&&!form.hidden){
  loginNetwork.textContent=fbX('Conexión recuperada. Ya puedes iniciar sesión.','Back online. You can sign in now.','Connexion rétablie. Vous pouvez vous connecter.','Connexió recuperada. Ja pots iniciar la sessió.');
 }
}
updateLoginNetwork();
addEventListener('offline',updateLoginNetwork);
addEventListener('online',updateLoginNetwork);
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
let firstSyncKey, firstReview=false, reviewedRestoreStamp;
let restoreQueueKey,restoreViewKey,archiving=false;
function reviewStamp(){
 // The backup transaction is durable and changes even if the same JSON is restored twice.
 // Old "1" markers only certify the no-restore state.
 return fbRestoreStamp?'restore:'+fbRestoreStamp:'1';
}
function restoreIsCurrent(){
 if(fbLatestRestore()===fbRestoreStamp)return true;
 status('Restauración pendiente','Se ha restaurado una copia en otra pestaña. Recarga antes de sincronizar.');
 return false;
}
// A local backup changes the user's intended state, not the cloud outbox.
// The queue is separately durable in IndexedDB/localStorage. Never replay a
// pre-restore queue automatically, even after reloading or signing in again.
function restoreUncertified(){
 return !!reviewedRestoreStamp?.startsWith('restore:')&&localStorage.getItem(restoreQueueKey)!==reviewedRestoreStamp;
}
function cloudPath(p){
 const [group,a,b,c]=p;
 if(!p.length||group==='fbMusicProfile')return true;
 if(group==='artists')return !a||(!b||fields.includes(b))&&registry.has(a)&&!Object.hasOwn(manualArtists,a);
 if(group==='events')return !a||!b||(!c||c==='priority')&&knownEvent(a,b);
 return false;
}
// Guard the actual journal write, not just the sync call. Otherwise an edit
// can overwrite a raw pre-restore patch before the user has reviewed it.
window.fbCloudMayEdit=steps=>{
 if(!ready||!steps.some(({p})=>cloudPath(p)))return true;
 if(!captureGate()){
  if(!applying)alert('No se guardó este cambio. Revisa primero los cambios locales protegidos.');
  return false;
 }
 if(applying||!restoreUncertified())return true;
 status('Restauración pendiente','Revisa y archiva los cambios anteriores antes de modificar preferencias sincronizadas. Tus notas locales siguen disponibles.');
 q('details').open=true;
 alert('No se guardó este cambio. Revisa primero los cambios pendientes de antes de la copia.');
 return false;
};
function pendingSnapshot(){
 const names=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).filter(k=>k?.startsWith(prefix)).sort();
 return names.map(k=>[k,localStorage.getItem(k)]).filter(([,v])=>v!==null);
}
function downloadRestore(name,value){
 const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
 const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function restoreReview(snapshot,raw){
 status('Restauración pendiente','Hay cambios de antes de la copia sin confirmar. Se conservan la copia y la cola; no se enviarán ni se aplicará la nube hasta revisar la cola.');
 q('details').open=true;
 const aside=q('aside'),fingerprint=JSON.stringify([reviewedRestoreStamp,snapshot.queue,raw]);
 if(restoreViewKey===fingerprint&&aside.querySelector('[data-restore-review]'))return;
 restoreViewKey=fingerprint;aside.replaceChildren();
 const section=document.createElement('section');section.dataset.restoreReview='';
 const title=document.createElement('h3');title.textContent='Cambios anteriores a la copia';section.append(title);
 const info=document.createElement('p');info.textContent=snapshot.queue.length+' operaciones en cola y '+raw.length+' cambios pendientes locales. No se han enviado desde esta revisión. Puedes descargar una copia privada antes de decidir.';section.append(info);
 for(const op of snapshot.queue.slice(0,10)){
  const line=document.createElement('small');line.textContent=(registry.get(op.recordKey)?.name||op.recordKey)+' · '+op.status+' · '+JSON.stringify(op.payload);section.append(line);
 }
 for(const [k,v] of raw.slice(0,10)){
  const line=document.createElement('small');line.textContent='Pendiente · '+k.slice(prefix.length)+' · '+v;section.append(line);
 }
 const exportButton=document.createElement('button');exportButton.textContent='Descargar cola pendiente';
 exportButton.onclick=async()=>{
  if(!ready||!exportButton.isConnected||!restoreIsCurrent()||!restoreUncertified())return;
  const owner=scope,activeEngine=engine;
  try{const current=await activeEngine.inspect();if(ready&&scope===owner&&engine===activeEngine&&restoreIsCurrent()&&restoreUncertified())downloadRestore('FestiBolt_cola_pendiente.json',{version:1,stamp:reviewedRestoreStamp,queue:current.queue,pending:pendingSnapshot()})}
  catch{if(ready&&scope===owner&&engine===activeEngine)status('Restauración pendiente','No se pudo leer la cola; inténtalo de nuevo.')}
 };section.append(exportButton);
 const attempted=snapshot.queue.some(op=>op.status!=='queued'||op.attempts!==0);
 function addArchive(reviews=null){
  if(!navigator.locks)return;
  const archive=document.createElement('button');archive.textContent='Archivar cambios anteriores y revisar copia';
  archive.onclick=()=>{if(!archive.isConnected)return;void archiveRestore(snapshot,raw,reviews)};section.append(archive);
 }
 if(!attempted)addArchive();
 else{
  const blocked=document.createElement('p');blocked.textContent='Hay operaciones ya intentadas. Comprueba su recibo original sin reenviarlas. Si continúa siendo desconocido, la cola queda bloqueada.';section.append(blocked);
  const checkButton=document.createElement('button');checkButton.textContent='Comprobar resultado original (solo lectura)';
  checkButton.onclick=async()=>{
   if(!ready||archiving||!navigator.onLine||!checkButton.isConnected||!restoreIsCurrent()||!restoreUncertified())return;
   const owner=scope,stamp=reviewedRestoreStamp,activeEngine=engine;
   const still=()=>ready&&scope===owner&&engine===activeEngine&&reviewedRestoreStamp===stamp&&restoreIsCurrent()&&restoreUncertified()&&checkButton.isConnected;
   checkButton.disabled=true;
   try{
    const reviews=await activeEngine.reviewRestoreReceipts({expectedQueue:snapshot.queue});
    if(!still()||!fbEqual(pendingSnapshot(),raw))return;
    blocked.textContent=reviews.map(r=>r.status==='found'?('Recibo '+r.operationId+' · '+(r.outcome.status==='applied'?'aplicado':'conflicto')+' · revisión '+r.outcome.revision):('Recibo '+r.operationId+' · desconocido')).join(' | ')+'; el recibo histórico no equivale al estado actual.';
    if(reviews.length&&reviews.every(r=>r.status==='found')&&navigator.locks){checkButton.remove();addArchive(reviews);}
   }catch{if(still())blocked.textContent='No se pudo comprobar el recibo original. No se ha reenviado ni archivado ninguna operación.'}
   finally{checkButton.disabled=false}
  };section.append(checkButton);
 }
 if(!navigator.locks){
  const blocked=document.createElement('p');blocked.textContent='Este navegador no garantiza la exclusión entre pestañas. Descarga la cola; el archivo seguro requiere un navegador compatible.';section.append(blocked);
 }
 aside.append(section);
}
async function archiveRestore(snapshot,raw,reviewedReceipts=null){
 if(!ready||archiving||!navigator.locks||!restoreIsCurrent()||!restoreUncertified()||!captureGate())return;
 if(!navigator.onLine){status('Restauración pendiente','Conéctate para verificar la cuenta antes de archivar; puedes descargar la cola sin conexión.');return}
 if(!confirm('Archivar los cambios anteriores SIN enviarlos y continuar con la revisión de la copia restaurada? Se podrá descargar el archivo; no se borrará la copia.'))return;
 const owner=scope,stamp=reviewedRestoreStamp,activeEngine=engine;
 const still=()=>ready&&scope===owner&&engine===activeEngine&&reviewedRestoreStamp===stamp&&restoreIsCurrent()&&restoreUncertified()&&captureGate();
 archiving=true;let done=false,acquired=false;
 try{
  // A click can arrive while a periodic read is still settling. Never silently
  // drop the user's confirmed choice; wait for that read, then revalidate it.
  for(let i=0;working&&i<400&&still();i++)await new Promise(r=>setTimeout(r,50));
  if(working||!still())throw Error('restore review busy or changed');
  working=true;acquired=true;
  await withSyncLock(async()=>{
   if(!still())throw Error('restore scope changed');
   const current=await activeEngine.inspect();
   if(!still()||!fbEqual(current.queue,snapshot.queue)||!fbEqual(pendingSnapshot(),raw))throw Error('restore review changed');
   const entry=await activeEngine.archiveRestoreQueue({stamp,expectedQueue:snapshot.queue,pending:raw,reviewedReceipts,confirmed:true});
   const saved=await activeEngine.inspect();
   if(saved.queue.length||!saved.restoreArchives?.some(a=>fbEqual(a,entry)))throw Error('restore archive not verified');
   // The archive is durable and verified before raw localStorage keys can be removed.
   if(!still()||!fbEqual(pendingSnapshot(),raw))throw Error('restore pending changed; archive retained');
   for(const [k,v] of raw)if(localStorage.getItem(k)===v)localStorage.removeItem(k);
   if(pendingSnapshot().length)throw Error('restore pending changed');
   done=true;restoreViewKey=null;q('aside').replaceChildren();q('#exportRestoreArchive').hidden=false;
  });
 }catch{if(ready&&scope===owner&&engine===activeEngine)status('Restauración pendiente','No se completó el archivo. Se conservan los cambios y cualquier archivo ya guardado; vuelve a revisar.')}
 finally{archiving=false;if(acquired){working=false;if(done||rerun){rerun=false;void sync()}}}
}
q('#exportRestoreArchive').onclick=async()=>{
 if(!ready||!restoreIsCurrent())return;
 const owner=scope,activeEngine=engine;
 try{const s=await activeEngine.inspect();if(ready&&scope===owner&&engine===activeEngine&&restoreIsCurrent()&&Array.isArray(s.restoreArchives))downloadRestore('FestiBolt_cambios_archivados.json',{version:1,archives:s.restoreArchives})}
 catch{if(ready&&scope===owner&&engine===activeEngine)status('Pendiente','No se pudo leer el archivo de cambios anteriores.')}
};
function restoreQueueGate(snapshot){
 if(!restoreIsCurrent())return false;
 q('#exportRestoreArchive').hidden=!snapshot.restoreArchives?.length;
 if(!restoreUncertified())return true;
 const raw=pendingSnapshot();
 if(snapshot.queue.length||raw.length){restoreReview(snapshot,raw);return false}
 // Only certify the empty queue before any restored preference can be reviewed
 // or staged. The marker is bound to this account, epoch and restore stamp.
 localStorage.setItem(restoreQueueKey,reviewedRestoreStamp);restoreViewKey=null;return true;
}
window.fbCloudRestore=async commit=>{
 const reject=()=>{
  status('Copia no restaurada','Hay sincronización o cambios anteriores sin confirmar. Conserva la copia, sincroniza y revisa los cambios antes de volver a restaurarla.');
  q('details').open=true;return false;
 };
 const run=async()=>{
  if(!ready||!engine||!restoreIsCurrent())return reject();
  const owner=scope,activeEngine=engine;let snapshot;
  try{snapshot=await activeEngine.inspect()}catch{return ready&&scope===owner&&engine===activeEngine?reject():false}
  if(!ready||scope!==owner||engine!==activeEngine)return false;
  if(!restoreIsCurrent()||snapshot.queue.length||pending().length||!captureGate())return reject();
  commit();return true;
 };
 // Share the sync lock; a network request already in flight must settle first.
 // On browsers without Web Locks, the post-restore gate remains fail-closed.
 if(navigator.locks){const g=authGeneration;try{return await withSyncLock(run,g)}catch{return ready&&g===authGeneration?reject():false}}
 if(working)return reject();
 return run();
};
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
// A single artist can play several dates or sets. Keep the opaque key as
// fallback for missing shows and as a tie-breaker for identical billing.
function reviewLabel(type,key){
 if(type!=='event_preference')return registry.get(key)?.name||key;
 let pair;
 try{pair=JSON.parse(key)}catch{return key}
 if(!Array.isArray(pair)||pair.length!==2||!knownEvent(...pair))return key;
 const [festivalId,showId]=pair,f=catalog.find(x=>x.id===festivalId);
 const show=f.lineup.find(x=>x.id===showId);
 const describe=x=>[fbPerformanceLabel(x),x.day,x.start,x.stage].filter(Boolean).join(' · ');
 const detail=describe(show);
 const repeated=f.lineup.some(x=>x.id!==showId&&describe(x)===detail);
 return f.name+' · '+detail+(repeated?' · '+showId:'');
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
  const label=reviewLabel(r.kind,r.record_key);
  const names={favorite:'Favorito',wishlist:'Pendiente',listened:'Escuchado',rating:'Valoración',priority:'Prioridad'};
  const show=v=>v===true?'Sí':v===false?'No':v===null?'Sin valorar':FB_PRIORITY[v]||String(v);
  title.textContent=label+' · '+changes.map(c=>names[c.p.at(-1)]+': aquí '+show(c.v)+' / nube '+show(c.remote)).join(' · ');
  aside.append(title);
  for(const local of [false,true]){
   const btn=document.createElement('button');btn.textContent=local?'Conservar y subir mi cambio':'Usar la nube';
   btn.dataset.syncChoice=local?'initial-local':'initial-cloud';btn.disabled=working;
   btn.onclick=async()=>{
    if(working||!ready||!btn.isConnected||!restoreIsCurrent()||!captureGate())return;
    const owner=scope,activeEngine=engine;let current;
    try{current=(await activeEngine.inspect()).remote.find(x=>id(x.kind,x.record_key)===target)}catch{return}
    if(!ready||scope!==owner||engine!==activeEngine||working||!btn.isConnected||!restoreIsCurrent()||!captureGate())return;
    if(current?.revision!==r.revision||JSON.stringify(localDifferences(r))!==JSON.stringify(changes)){void sync();return}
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
 else if(!blocked.size){localStorage.setItem(firstSyncKey,reviewedRestoreStamp);firstReview=false}
}
// Musical profile has its own versioned RPC; older pilot record kinds are unchanged.
let profileKey,profileEpoch,profileReady=false,profileDecision=null,welcomePending=false;
const profileData=p=>fbProfileWireValidate(fbProfileValidate(Object.fromEntries(Object.keys(fbProfileEmpty()).map(k=>[k,fbProfile(p)[k]]))));
const sameProfile=(a,b)=>a===null||b===null?a===b:fbEqual(profileData(a),profileData(b));
function currentProfile(){const current=fbFreshLocal(key,state).fbMusicProfile;return current?.done?profileData(current):null}
function readProfileReceipt(raw,write=false){
 if(!raw||typeof raw.revision!=='string'||!/^(0|[1-9][0-9]*)$/.test(raw.revision)||(raw.revision==='0')!==(raw.data===null))throw Error('profile receipt');
 if(write&&!['applied','conflict'].includes(raw.status))throw Error('profile receipt status');
 if(raw.data!==null&&(!fbObject(raw.data)||raw.data.done!==true||Object.keys(raw.data).length!==6||!Object.keys(fbProfileEmpty()).every(k=>Object.hasOwn(raw.data,k))))throw Error('profile payload');
 return {...raw,data:raw.data===null?null:profileData(raw.data)};
}
async function profileRPC(name,args={}){
 const owner=scope,epoch=profileEpoch;
 const result=await post('rest/v1/rpc/festibolt_music_profile_'+name,{p_account_id:owner.accountId,p_epoch:epoch,...args});
 if(!ready||scope!==owner||!restoreIsCurrent()||!captureGate())throw Error('profile scope changed');
 return readProfileReceipt(result,name==='save')
}
function rememberProfile(r){localStorage.setItem(profileKey,JSON.stringify({revision:r.revision,data:r.data,stamp:reviewedRestoreStamp}))}
let deferredProfileGeneration=null;
function resumeProfileSync(){
 const generation=deferredProfileGeneration;
 deferredProfileGeneration=null;
 // Read again under the normal sync lock. Never replay a buffered response.
 if(generation===authGeneration&&ready&&!closing&&navigator.onLine)void sync()
}
function applyProfile(remote){
 if(sameProfile(currentProfile(),remote))return;
 // Preserve the editor's base and the last common revision until Save or Cancel.
 const editor=document.querySelector('#fb-dialog[open] .fb-onboard');
 if(editor){
  deferredProfileGeneration=authGeneration;
  editor.closest('dialog').addEventListener('close',resumeProfileSync,{once:true});
  fbProfileNotice('editing',editor.querySelector('.fb-edit-notice'));
  throw Error('PROFILE_EDITING')
 }
 applying=true;
 try{if(!fbCommit({},[{p:['fbMusicProfile'],v:remote??fbProfileEmpty()}]))throw Error('profile storage');dirty=true}finally{applying=false}
}
function migrateOnboardingFavorites(local,rows){
 const steps=[];
 for(const k of local.artists){
  if(!registry.has(k)||Object.hasOwn(manualArtists,k))continue;
  const remote=rows.find(r=>r.kind===kind&&r.record_key===k);
  // Never overwrite an explicit library choice or resurrect a deleted cloud record.
  if(Object.hasOwn(state.artists[k]||{},'favorite')||remote?.deleted||Object.hasOwn(remote?.payload||{},'favorite')||pending().some(([key,p])=>key===prefix+id(kind,k)&&Object.hasOwn(p,'favorite')))continue;
  steps.push({p:['artists',k,'favorite'],v:true});
 }
 if(steps.length&&!fbCommit({},steps))throw Error('profile favorites storage');
}
// Only offer a three-way merge from a confirmed common profile. Treat each
// selection list and the location/radius as atomic groups; do not guess intent.
function compatibleProfile(marker,local,remote){
 if(!local||!remote.data||!marker?.data||marker.stamp!==reviewedRestoreStamp||typeof marker.revision!=='string'||!/^[1-9][0-9]*$/.test(marker.revision)||BigInt(marker.revision)>=BigInt(remote.revision))return null;
 try{
  if(marker.data.done!==true)return null;
  const base=profileData(marker.data),merged={...base};
  for(const keys of [['genres'],['artists'],['city','country','radius']]){
   const equal=(a,b)=>keys.every(k=>fbEqual(a[k],b[k]));
   const l=!equal(local,base),r=!equal(remote.data,base);
   if(l&&r&&!equal(local,remote.data))return null;
   const source=l?local:remote.data;
   for(const k of keys)merged[k]=source[k];
  }
  const candidate=profileData(merged);
  return sameProfile(candidate,local)||sameProfile(candidate,remote.data)?null:candidate;
 }catch{return null}
}
// Do not put profile values in DOM attributes. The same action can refer to
// different local edits or a newer cloud revision after a background refresh.
const profileReviews=new WeakMap();
async function syncMusicProfile(rows,aside,blocked){
 let marker;
 try{marker=JSON.parse(localStorage.getItem(profileKey)||'null')}catch{marker=null}
 // A connection can drop during an earlier pull or the profile read.
 // Keep local edits and any pending conflict choice until the next online cycle.
 if(!navigator.onLine)throw Error('offline');
 // An unfinished backup is not an empty device. Never send done:false
 // to the backend or hydrate over it, including during an in-flight read.
 const checkDraft=()=>{
  if(fbProfileDraft(fbFreshLocal(key,state).fbMusicProfile)){
   profileDecision=null;throw Error('PROFILE_DRAFT')
  }
 };
 checkDraft();
 const local=currentProfile(),remote=await profileRPC('get');
 checkDraft();
 if(!navigator.onLine)throw Error('offline');
 if(!sameProfile(currentProfile(),local)){rerun=true;blocked.add('music-profile');return true}
 profileReady=true;
 const save=async(candidate=local)=>{
  if(!captureGate())throw Error('capture pending');
  if(candidate===null)throw Error('profile missing');
  const result=await profileRPC('save',{p_revision:remote.revision,p_data:candidate});
  if(result.status!=='applied'||!sameProfile(result.data,candidate)||BigInt(result.revision)!==BigInt(remote.revision)+1n){rerun=true;return false}
  if(!sameProfile(candidate,local)){
   // Another local edit during this save must not be overwritten or silently
   // turn into a whole-profile replacement of the just-combined cloud version.
   if(!sameProfile(currentProfile(),local)){rerun=true;blocked.add('music-profile');return true}
   applyProfile(result.data);
  }
  rememberProfile(result);return true;
 };
 if(sameProfile(local,remote.data)){rememberProfile(remote);profileDecision=null;return false}
 const merged=compatibleProfile(marker,local,remote);
 const decision=profileDecision;profileDecision=null;
 if(decision&&decision.revision===remote.revision&&sameProfile(decision.local,local)&&sameProfile(decision.remote,remote.data)){
  if(decision.choice==='cloud'){applyProfile(remote.data);rememberProfile(remote);return false}
  if(decision.choice==='local'&&await save())return false;
  if(decision.choice==='merge'&&merged&&sameProfile(decision.merged,merged)&&await save(merged))return false;
 }
 if(!local&&remote.data){applyProfile(remote.data);rememberProfile(remote);return false}
 if(local&&!remote.data&&!marker&&!reviewedRestoreStamp.startsWith('restore:')){
  // Upgrade an old device (not a restored copy needing explicit review): preserve its existing profile and its selected artists.
  // Never reinstate a library favourite explicitly removed by that user.
  migrateOnboardingFavorites(local,rows);
  if(await save())return false;
 }
 if(marker?.stamp===reviewedRestoreStamp&&sameProfile(marker.data,local)){applyProfile(remote.data);rememberProfile(remote);return false}
 if(marker?.stamp===reviewedRestoreStamp&&marker.revision===remote.revision&&sameProfile(marker.data,remote.data)&&local){if(await save())return false}
 const review=JSON.stringify([remote.revision,local,remote.data,merged]);
 const title=document.createElement('small');title.textContent='Tu perfil musical difiere entre dispositivos. Elige cuál conservar.';aside.append(title);
 for(const [label,p] of [['Aquí',local],['Nube',remote.data],...(merged?[['Combinación',merged]]:[])]){const summary=document.createElement('p');summary.textContent=label+': '+(p?[p.genres.map(k=>FB_GENRE_LABELS.get(k)||k).join(', '),p.artists.map(k=>registry.get(k)?.name||k).join(', '),p.city,p.country,p.radius].filter(Boolean).join(' · '):'Sin perfil');aside.append(summary)}
 for(const choice of merged?['merge','cloud','local']:['cloud','local']){
  if(choice==='local'&&!local)continue;
  const b=document.createElement('button');b.textContent=choice==='merge'?'Combinar cambios del perfil':choice==='cloud'?'Usar perfil de la nube':'Conservar y subir mi perfil';
  b.dataset.syncChoice=choice;b.disabled=working;
  profileReviews.set(b,review);
  b.onclick=()=>{if(!ready||working||!b.isConnected||!restoreIsCurrent()||!captureGate())return;profileDecision={choice,revision:remote.revision,local,remote:remote.data,merged};void sync()};aside.append(b)
 }
 blocked.add('music-profile');q('details').open=true;return true;
}
let prefix,working=false,applying=false,rerun=false,dirty=false,ready=false;
const id=(kind,key)=>JSON.stringify([kind,key]);
function pending(){
 return pendingSnapshot().map(([k,v])=>[k,JSON.parse(v)]);
}
// Group only the supported cloud leaves. Local notes, custom artists and
// history never enter this intent or the network queue.
function capturePatches(steps){
 const patches=new Map();
 for(const {p,v,del} of steps){
  const [group,a,b,c]=p;let type,key,patch;
  if(group==='artists'&&p.length===3&&fields.includes(b)&&registry.has(a)&&!Object.hasOwn(manualArtists,a)){
   type=kind;key=a;patch={[b]:del?(b==='rating'?null:false):v};
  }else if(group==='events'&&p.length===4&&c==='priority'&&knownEvent(a,b)){
   type='event_preference';key=JSON.stringify([a,b]);patch={priority:del?'none':v};
  }else continue;
  const k=prefix+id(type,key);patches.set(k,{...patches.get(k),...patch});
 }
 return patches;
}
function makeCaptureIntent(steps){
 if(applying||!ready||!restoreIsCurrent()||restoreUncertified())return null;
 const changes=[];
 for(const [k,patch] of capturePatches(steps)){
  const before=localStorage.getItem(k),old=JSON.parse(before??'{}');
  if(!fbObject(old))throw Error('invalid pending patch');
  changes.push({k,before,after:JSON.stringify({...old,...patch}),patch});
 }
 return changes.length?{version:1,accountId:scope.accountId,epoch:profileEpoch,stamp:reviewedRestoreStamp,changes}:null;
}
function captureIntents(){
 const names=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).filter(k=>k?.startsWith(fbJournalPrefix(key))).sort();
 return names.map(k=>[k,JSON.parse(localStorage.getItem(k)||'null')]).filter(([,op])=>op?.cloudIntent);
}
function intentScope(intent){
 return intent?.version===1&&intent.accountId===scope?.accountId&&intent.epoch===profileEpoch&&intent.stamp===reviewedRestoreStamp&&restoreIsCurrent()&&!restoreUncertified();
}
function transferCapture(journalId,op){
 const intent=op.cloudIntent;
 if(!intentScope(intent)||!Array.isArray(intent.changes)||!intent.changes.length||!fbEqual(captureIntents(),[[journalId,op]])||!intentStillLocal(op))throw Error('capture scope, journal or local value changed');
 // Never overwrite a newer raw patch after a partial capture.
 for(const {k,before,after} of intent.changes){
  const current=localStorage.getItem(k);
  if(!k.startsWith(prefix)||(current!==before&&current!==after))throw Error('raw capture changed');
 }
 for(const {k,before,after} of intent.changes){
  const current=localStorage.getItem(k);
  if(current!==before&&current!==after)throw Error('raw capture changed');
  if(current!==after)localStorage.setItem(k,after);
 }
 if(intent.changes.some(({k,after})=>localStorage.getItem(k)!==after))throw Error('capture not verified');
 if(!fbEqual(JSON.parse(localStorage.getItem(journalId)||'null'),op))throw Error('capture journal changed');
 const {cloudIntent,...committed}=op;
 // Clear only AFTER every target patch has been durably written and checked.
 localStorage.setItem(journalId,JSON.stringify(committed));
}
function intentStillLocal(op){
 const current=fbFreshLocal(key,state);
 return op.cloudIntent.changes.every(({k,patch})=>{
  const [type,target]=JSON.parse(k.slice(prefix.length));
  if(type===kind&&registry.has(target)&&!Object.hasOwn(manualArtists,target))
   return Object.entries(patch).every(([f,v])=>(current.artists?.[target]?.[f]??(f==='rating'?null:false))===v);
  if(type==='event_preference'){const [a,b]=JSON.parse(target);return knownEvent(a,b)&&patch.priority===(current.events?.[a]?.[b]?.priority??'none')}
  return false;
 });
}
let captureViewKey=null,captureRetrying=false;
function captureGate(){
 let intents;
 try{intents=captureIntents()}catch{
  status('Cambios locales protegidos','No se puede leer con seguridad el registro local. Conserva los datos de este navegador: no se aplicará ni enviará la nube.');
  q('details').open=true;return false;
 }
 if(!intents.length){captureViewKey=null;return true}
 const aside=q('aside'),fingerprint=JSON.stringify(intents);
 status('Cambios locales protegidos','La captura en la cola no se confirmó. Se conservan las ediciones; no se enviarán ni se aplicará la nube hasta revisarlas.');
 q('details').open=true;
 if(captureViewKey===fingerprint&&aside.querySelector('[data-capture-review]'))return false;
 captureViewKey=fingerprint;aside.replaceChildren();
 const section=document.createElement('section');section.dataset.captureReview='';
 const title=document.createElement('h3');title.textContent='Protección de cambios locales';section.append(title);
 const info=document.createElement('p');info.textContent=intents.length+' captura(s) pendiente(s). Descarga una copia privada antes de revisar. Si no se puede comprobar la coincidencia exacta, conserva la exportación para revisión manual.';section.append(info);
 const exportBtn=document.createElement('button');exportBtn.textContent='Descargar cambios protegidos';
 exportBtn.onclick=async()=>{
  if(!ready||!exportBtn.isConnected)return;
  const owner=scope,activeEngine=engine;
  try{
   const snapshot=await activeEngine.inspect();
   if(!ready||scope!==owner||engine!==activeEngine||!exportBtn.isConnected)return;
   downloadRestore('FestiBolt_cambios_protegidos.json',{version:1,intents:captureIntents(),pending:pendingSnapshot(),queue:snapshot.queue});
  }catch{if(ready&&scope===owner&&engine===activeEngine)status('Cambios locales protegidos','No se pudo exportar la cola; conserva los datos de este navegador.')}
 };
 section.append(exportBtn);
 // Do not guess which intent wins across restored copies/epochs/multiple
 // interruptions. An exact same-scope retry requires cross-tab exclusion.
 if(navigator.locks&&intents.length===1&&intentScope(intents[0][1].cloudIntent)){
  const retry=document.createElement('button');retry.textContent='Reintentar captura local';
  retry.onclick=async()=>{
   if(!ready||captureRetrying||!retry.isConnected||!confirm('Reintentar la captura de estos cambios locales y continuar la sincronización si coinciden exactamente?'))return;
   const owner=scope,activeEngine=engine;captureRetrying=true;let acquired=false,done=false;
   const still=()=>ready&&scope===owner&&engine===activeEngine&&retry.isConnected;
   try{
    for(let i=0;working&&i<400&&still();i++)await new Promise(r=>setTimeout(r,50));
    if(working||!still())throw Error('capture busy');
    working=true;acquired=true;
    await withSyncLock(async()=>{
     const snapshot=await activeEngine.inspect(),current=captureIntents();
     if(!still()||snapshot.queue.length||JSON.stringify(current)!==fingerprint||!intentScope(current[0][1].cloudIntent)||!intentStillLocal(current[0][1]))throw Error('capture review changed');
     transferCapture(...current[0]);done=true;captureViewKey=null;aside.replaceChildren();
    });
   }catch{if(ready&&scope===owner&&engine===activeEngine)status('Cambios locales protegidos','No se pudo verificar la captura con seguridad. No se ha autorizado su envío; conserva y descarga los cambios.')}
   finally{captureRetrying=false;if(acquired){working=false;if(done||rerun){rerun=false;void sync()}}}
  };section.append(retry);
 }
 aside.append(section);return false;
}
window.fbCloudIntent=makeCaptureIntent;
window.fbCloudJournalCommitted=(journalId,steps,intent)=>{
 if(applying||!ready)return;
 if(intent){
  try{const op=JSON.parse(localStorage.getItem(journalId)||'null');transferCapture(journalId,op);status('Guardando…')}
  catch{captureGate();return}
 }else if(steps.some(({p})=>p[0]==='fbMusicProfile'))status('Guardando…');
 else return;
 // Saving already schedules a fresh read. Only Cancel needs a close-triggered sync.
 if(steps.some(({p})=>p[0]==='fbMusicProfile'))deferredProfileGeneration=null;
 void sync();
};
// Explicit first-device review of an existing local choice (no new journal edit).
function capture(steps){
 if(applying||!ready||!restoreIsCurrent()||restoreUncertified()||!captureGate())return;
 try{
  for(const [k,patch] of capturePatches(steps)){
   if(!restoreIsCurrent()||restoreUncertified()||!captureGate())return;
   const old=JSON.parse(localStorage.getItem(k)||'{}');
   localStorage.setItem(k,JSON.stringify({...old,...patch}));
   status('Guardando…');
  }
  void sync();
 }catch{status('Solo local','No hay espacio para guardar la cola.')}
}
function apply(rows,blocked){
 if(!captureGate())throw Error('capture pending');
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
async function cycle(g,activeEngine){
 const still=()=>ready&&!closing&&g===authGeneration&&engine===activeEngine&&restoreIsCurrent()&&captureGate();
 if(!still())return;
 let s=await activeEngine.inspect();
 if(!still()||!restoreQueueGate(s))return;
 const busy=new Map(s.queue.map(x=>[id(x.kind,x.recordKey),x]));
 for(const [k,raw] of pending()){
  const target=k.slice(prefix.length),[type,key]=JSON.parse(target);
  if(type==='event_preference'&&!knownEvent(...JSON.parse(key)))continue;
  const queued=busy.get(target);
  if(queued){
   if(!['queued','conflict'].includes(queued.status))continue;
   if(!still())return;
   await activeEngine.amendPending(queued.operationId,raw,{confirmed:true});
   if(!still())return;
   if(localStorage.getItem(k)===JSON.stringify(raw))localStorage.removeItem(k);
   continue;
  }
  const base=s.remote.find(r=>r.kind===type&&r.record_key===key);
  if(base?.deleted)continue;
  if(!still())return;
  await activeEngine.stage({kind:type,recordKey:key,payload:{...base?.payload,...raw},reviewedRevision:base?.revision??'0'},{confirmed:true});
  if(!still())return;
  if(localStorage.getItem(k)===JSON.stringify(raw))localStorage.removeItem(k);
 }
 s=await activeEngine.inspect();
 if(!still())return;
 if(!navigator.onLine){status('Sin conexión','Se reintentará al recuperar la conexión.');return}
 for(const op of [...s.queue].sort((a,b)=>Number(b.status==='uncertain')-Number(a.status==='uncertain'))){
  if(!still())return;
  if(op.status==='in_flight'){await activeEngine.recoverInterrupted({confirm:true});if(still())rerun=true;return}
  if(op.status==='conflict')continue;
  const result=op.status==='uncertain'?await activeEngine.retryUncertain(op.operationId):await activeEngine.sendNext();
  if(!still())return;
  if(result.status==='uncertain')throw Error('network');
 }
 for(let i=0;i<201;i++){
  if(!still())return;
  const page=await activeEngine.pullPage(100,(type,key)=>{
   if(localStorage.getItem(prefix+id(type,key))===null)return false;
   return type!=='event_preference'||knownEvent(...JSON.parse(key));
  });
  if(!still())return;
  if(page.status==='local_pending'){rerun=true;return}
  if(page.status!=='pulled'||i===200)throw Error('pull');
  if(!page.hasMore)break;
 }
 s=await activeEngine.inspect();
 if(!still())return;
 const blocked=new Set([...s.queue.map(x=>id(x.kind,x.recordKey)),...pending().map(([k])=>k.slice(prefix.length))]);
 const aside=q('aside');aside.replaceChildren();
 reviewInitial(s,blocked,aside);
 apply(s.remote,blocked);
 for(const op of s.queue.filter(x=>x.status==='conflict')){
  // A second edit may have arrived while the first write was in flight.
  // Refresh its draft before offering any decision on the old payload.
  if(localStorage.getItem(prefix+id(op.kind,op.recordKey))!==null){rerun=true;continue}
  const review=await activeEngine.reviewConflict(op.operationId);
  if(!still())return;
  const title=document.createElement('small');
  title.textContent=reviewLabel(op.kind,op.recordKey)+' · Aquí '+JSON.stringify(review.local)+' · Nube '+JSON.stringify(review.remote);
  aside.append(title);
  // The sync engine can reconcile independent fields using the original base.
  // Show that result explicitly, while preserving manual choice for overlapping edits.
  const canMerge=!review.remoteDeleted&&review.status==='merge_available';
  if(canMerge){
   const names={favorite:'Favorito',wishlist:'Pendiente',listened:'Escuchado',rating:'Valoración',priority:'Prioridad'};
   const show=v=>v===true?'Sí':v===false?'No':v===null?'Sin valorar':FB_PRIORITY[v]||String(v);
   const preview=document.createElement('p');
   preview.textContent='Resultado combinado: '+Object.entries(review.merged).map(([field,value])=>(names[field]||field)+': '+show(value)).join(' · ');
   aside.append(preview);
  }
  for(const choice of review.remoteDeleted?['remote']:canMerge?['merge','remote','local']:['remote','local']){
   const b=document.createElement('button');b.textContent=choice==='merge'?'Combinar cambios compatibles':choice==='remote'?'Aceptar nube':'Conservar mi cambio';
   b.dataset.syncChoice=choice;b.disabled=working;
   b.onclick=async()=>{
    if(working||!b.isConnected||!still())return;
    try{
     if(localStorage.getItem(prefix+id(op.kind,op.recordKey))!==null){void sync();return}
     await activeEngine.resolveConflict(op.operationId,{choice,reviewedRemoteRevision:review.remoteRevision,reviewedLocal:review.local,confirmed:true});
     if(still())void sync()
    }catch{if(still())status('Pendiente','El cambio no se ha resuelto. Vuelve a revisar la cola.')}
   };
   aside.append(b);
  }
 }
 if(!still())return;
 try{await syncMusicProfile(s.remote,aside,blocked);if(still()&&dirty)apply([],new Set())}
 catch(e){
  if(!still())return;
  if(!navigator.onLine||e.message==='offline'){status('Sin conexión','Se reintentará al recuperar la conexión.');return}
  profileReady=false;
  if(e.message==='PROFILE_EDITING'){
   status('Perfil en edición');return
  }
  if(e.message==='PROFILE_DRAFT'){
   status('Perfil pendiente',fbX('Revisa y guarda tu perfil musical en Inicio.','Review and save your music profile on Home.','Vérifiez et enregistrez votre profil musical dans Accueil.','Revisa i desa el perfil musical a Inici.'));
   return
  }
  // Compatibility with deployments that have not installed the optional profile RPC.
  // Never claim full profile synchronization; keep the local onboarding usable.
  if(e.message==='HTTP 404'){
   const local=currentProfile();
   if(local&&!reviewedRestoreStamp.startsWith('restore:'))migrateOnboardingFavorites(local,s.remote);
   if(!still())return;
   if(!blocked.size&&(rerun||pending().length)){status('Guardando…','Quedan cambios locales pendientes de confirmar.');return}
   status(blocked.size?'Revisar cambios':'Perfil local','La sincronización del perfil musical todavía no está disponible. Los favoritos y prioridades siguen su propia sincronización.');
   if(welcomePending&&!blocked.size&&!q('details').open){welcomePending=false;fbWelcomeAfterLogin()}
   return;
  }
  status('Perfil pendiente',e.message==='PROFILE_WIRE_INVALID'?'Perfil local conservado. Reduce la selección o revisa los caracteres antes de sincronizar.':'Preferencias locales conservadas. No se pudo consultar o sincronizar el perfil musical.');return
 }
 // A preference can arrive while a pull/profile RPC is in flight. A scheduled
 // follow-up is not an acknowledgement of that preference; don't certify it yet.
 if(!still())return;
 if(!blocked.size&&(rerun||pending().length)){
  status(navigator.onLine?'Guardando…':'Sin conexión','Quedan cambios locales pendientes de confirmar.');return
 }
 status(blocked.size?'Revisar cambios':'Sincronizado',blocked.size?'Hay cambios pendientes o en conflicto.':'Última consulta · '+new Date().toLocaleTimeString());
 if(welcomePending&&profileReady&&!blocked.size&&!q('details').open){welcomePending=false;fbWelcomeAfterLogin()}
}
// A conflict can render before the profile request finishes. Never offer an
// enabled choice while the sync lock would silently ignore the click.
function setConflictBusy(busy){
 for(const button of q('aside').querySelectorAll('button[data-sync-choice]'))button.disabled=busy;
}
let retrySyncTimer;
async function sync(){
 if(!ready||closing)return;
 if(working){rerun=true;return}
 clearTimeout(retrySyncTimer);
 const g=authGeneration,activeEngine=engine;
 // Disabling the focused button blurs it. Restore only an unchanged
 // review, and never take focus back after the user moves elsewhere.
 const prior=root.activeElement,review=profileReviews.get(prior);
 const watch=review?new AbortController():null;
 if(review){
  for(const type of ['focusin','pointerdown','keydown']){
   document.addEventListener(type,()=>watch.abort(),{capture:true,signal:watch.signal})
  }
 }
 working=true;setConflictBusy(true);
 try{
  const run=()=>cycle(g,activeEngine);
  if(navigator.locks)await withSyncLock(run,g);else await run();
 }catch(e){if(ready&&!closing&&g===authGeneration&&engine===activeEngine&&captureGate())status('Pendiente','Comprueba tu conexión y vuelve a entrar si la sesión ha caducado. Se conserva la cola.')}
 finally{
  working=false;
  if(g===authGeneration&&ready&&!closing){
   // A queued refresh replaces the conflict buttons. Don't let a tap land
   // on a choice that disappears between pointerdown and click.
   if(rerun){
    rerun=false;
    retrySyncTimer=setTimeout(()=>{if(g===authGeneration)void sync()},80)
   }else{
    setConflictBusy(false);
    if(review&&!watch.signal.aborted&&document.activeElement===document.body&&q('details').open){
     const next=[...q('aside').querySelectorAll('button[data-sync-choice]')].find(
      b=>b.dataset.syncChoice===prior.dataset.syncChoice&&profileReviews.get(b)===review);
     next?.focus({preventScroll:true})
    }
   }
  }
  watch?.abort();
 }
}
// Transfer only on an internal document transition. Consume once before
// any network call. Never carry the password or trust cached identity.
const transferKey='fb.navigation.'+projectRef;
let target=null;
function plan(href){
 const u=new URL(href,location.href);
 target=u.origin===location.origin&&u.pathname===location.pathname?u.href:null;
}
addEventListener('fb-internal-navigation',e=>plan(e.detail));
window.navigation?.addEventListener('navigate',e=>{
 // Explicit language reloads and the in-app refresh keep the session.
 // Browser reload and restore still require a fresh sign-in.
 if(target===e.destination.url&&!e.destination.sameDocument)return;
 target=null;
 if(!e.destination.sameDocument&&['push','traverse'].includes(e.navigationType))plan(e.destination.url);
});
addEventListener('pagehide',()=>{
 try{
  sessionStorage.removeItem(transferKey);
  if(target&&ready&&!closing&&refresh&&!refreshFlight&&restoreIsCurrent())
   sessionStorage.setItem(transferKey,JSON.stringify({target,at:Date.now(),credential:refresh,owner:scope.accountId,stamp:reviewStamp()}));
 }catch{}
 if(ready){authGeneration++;ready=false;clearAuth();lock()}
});
addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
function takeTransfer(){
 try{
  const raw=sessionStorage.getItem(transferKey);
  sessionStorage.removeItem(transferKey);
  const x=JSON.parse(raw),age=Date.now()-x?.at;
  if(x?.credential&&x.target===location.href&&age>=0&&age<30000&&x.stamp===reviewStamp())return x;
 }catch{}
 return null;
}
form.onsubmit=e=>{e.preventDefault();return connect(null)};
async function connect(transfer){
 if(form.inert||working||closing||ready)return;
 if(!navigator.onLine){updateLoginNetwork();return}
 loginNetwork.textContent='';
 const g=++authGeneration;clearAuth();rerun=false;
 form.inert=true;form.querySelector('button').disabled=true;status('Conectando…','Conectando…');
 try{

  const address=emailField.value.trim(),pw=form.elements.password,password=pw.value,enabled=saveBox.checked;
  const auth=transfer?await post('auth/v1/token?grant_type=refresh_token',{refresh_token:transfer.credential},g):await post('auth/v1/token?grant_type=password',{email:address,password},g);
  if(transfer&&auth.user?.id!==transfer.owner)throw Error('session');
  remember(auth,g);const owner={projectRef,accountId:auth.user.id};scope=owner;
  store??=await openIndexedDBOutbox({name:'festibolt-private-beta-qa'});
  requireGeneration(g);
  session=createRecoverySession({...owner,store,getActiveScope:()=>g===authGeneration&&!closing&&scope===owner&&restoreIsCurrent()?owner:null,supabase:{rpc:async(name,args)=>({data:await post('rest/v1/rpc/'+name,args,g)})}});
  const s=await session.status();requireGeneration(g);
  if(s.status==='recovery_required')throw Error('restore');
  const allowed=await store.transact('qa-profile-owner',previous=>({next:previous??owner.accountId,result:!previous||previous===owner.accountId}));
  requireGeneration(g);if(!allowed)throw Error('profile');
  if(s.status==='uninitialized')await session.initialize({confirmed:true});
  requireGeneration(g);const currentEngine=await session.current();requireGeneration(g);engine=currentEngine;
  prefix='fb.pending.'+owner.accountId+'.'+s.remote+'.';
  firstSyncKey='fb.reviewed.v1.'+owner.accountId+'.'+s.remote;
  restoreQueueKey='fb.restore.queue.v1.'+owner.accountId+'.'+s.remote;
  profileEpoch=s.remote;profileKey='fb.music.profile.v1.'+owner.accountId+'.'+s.remote;profileReady=false;profileDecision=null;welcomePending=true;
  reviewedRestoreStamp=reviewStamp();
  firstReview=localStorage.getItem(firstSyncKey)!==reviewedRestoreStamp;
  q('#exportRestoreArchive').hidden=true;restoreViewKey=null;unlock();ready=true;form.hidden=true;q('div').hidden=false;q('details').open=false;
  if(!transfer)saveChoice(address,password,enabled);pw.value='';
  await sync();
  // Initial inline navigation can precede the deferred ShowRadar script.
  // Mount after profile hydration, but never interrupt a concert editor/draft.
  if(g===authGeneration&&ready&&!closing&&area==='concerts'&&typeof mountShowRadar==='function'&&!document.querySelector('#fb-showradar')&&!document.querySelector('#concert-page form')){try{renderConcerts()}catch(err){console.warn('ShowRadar no disponible',err)}}
 }catch(e){
  if(g===authGeneration&&!closing){authGeneration++;cancelLockWaiters();ready=false;rerun=false;clearAuth();lock();form.hidden=false;q('div').hidden=true;q('aside').replaceChildren();status('Sin conectar',e.message==='restore'?'Restauración pendiente de revisión.':e.message==='profile'?'Este navegador pertenece a otra cuenta.':'Revisa tus credenciales y el acceso a la beta privada.')}
 }
 finally{if(!closing){form.inert=false;form.elements.password.value='';updateLoginNetwork()}}
};
const transfer=takeTransfer();
if(transfer)void connect(transfer).finally(()=>{transfer.credential=null});
q('div button').onclick=async()=>{
 if(!ready||closing)return;
 // Stop every old engine/REST response now, before waiting for a send
 // already on the wire. That write may have committed; its UUID stays in
 // the durable outbox as uncertain when the response is no longer usable.
 closing=true;const g=++authGeneration;cancelLockWaiters();ready=false;rerun=false;scope=session=engine=null;refreshFlight=null;
 lock();form.hidden=false;form.inert=true;form.querySelector('button').disabled=true;q('div').hidden=true;q('aside').replaceChildren();status('Cerrando…','Cerrando sesión…');
 while(working)await new Promise(r=>setTimeout(r,80));
 let ok=true;try{await post('auth/v1/logout?scope=local',{},g)}catch{ok=false}
 clearAuth();form.reset();restoreChoice();closing=false;form.inert=false;updateLoginNetwork();form.hidden=false;q('div').hidden=true;q('aside').replaceChildren();status('Iniciar sesión',ok?'Sesión cerrada':'Salida local. Revocación pendiente.');
};
// A periodic read is not a new edit. If a slow cycle spans the interval,
// skip this tick rather than setting rerun and blocking the welcome forever.
setInterval(()=>{if(!working&&!document.hidden&&navigator.onLine)void sync()},8000);
addEventListener('offline',()=>{
 if(ready&&!closing&&q('span').textContent==='Sincronizado')status('Sin conexión','Se reintentará al recuperar la conexión.');
});
addEventListener('online',sync);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void sync()});
