import {createSessionController} from "../auth-profile.mjs";
import {createDemoAuth} from "./demo-auth.mjs";
const adapter=createDemoAuth(),controller=createSessionController(adapter);
const $=id=>document.getElementById(id);
const status=(message,error=false)=>{$("status").textContent=message;$("status").classList.toggle("error",error)};
const busy=value=>{document.querySelectorAll("button, #account").forEach(el=>el.disabled=value)};
function render(){
  const s=controller.state(),show=["ready","saving","profile_conflict","profile_uncertain"].includes(s.phase);
  $("access").hidden=show;$("profile").hidden=!show;
  if(show){
    $("identity").textContent=s.accountId?"Cuenta ficticia · "+s.accountId.slice(0,8):"Sesión pendiente de verificar";
    $("display-name").value=s.profile?.displayName??"";
    $("locale").value=s.profile?.locale??"es";$("visibility").value=s.profile?.visibility??"private";
    $("save").disabled=s.phase!=="ready";
    $("refresh").hidden=!["profile_conflict","profile_uncertain"].includes(s.phase);
    const messages={profile_saved:"Perfil de prueba guardado.",review_before_saving:"Se detectó un conflicto. Vuelve a cargar el perfil antes de editar.",refresh_before_saving:"No se pudo confirmar el guardado. Vuelve a cargar el perfil."};
    status(messages[s.notice]??"",s.phase!=="ready");
  }else{
    $("profile-form").reset();$("identity").textContent="";
    status(s.notice==="sign_in_failed"?"No se pudo acceder.":s.phase==="locked"?"Acceso no verificado.":"",s.phase==="locked"||!!s.notice);
  }
}
async function run(action){busy(true);try{await action();busy(false);render()}catch{busy(false);render();status("No se pudo completar la operación. Revisa los datos de prueba.",true)}}
$("signin").addEventListener("submit",e=>{e.preventDefault();run(()=>controller.signIn($("account").value,"festibolt-demo"))});
$("register").addEventListener("click",async()=>{await adapter.requestRegistration();status("Alta real cerrada: el piloto será solo por invitación.")});
$("reset").addEventListener("click",async()=>{await adapter.requestReset($("account").value);status("Recuperación simulada: no se ha enviado ningún correo.")});
$("profile-form").addEventListener("submit",e=>{e.preventDefault();run(()=>controller.saveProfile({displayName:$("display-name").value.trim(),locale:$("locale").value,visibility:$("visibility").value}))});
$("refresh").addEventListener("click",()=>run(()=>controller.refresh()));
$("logout").addEventListener("click",()=>run(()=>controller.signOut()));
render();
