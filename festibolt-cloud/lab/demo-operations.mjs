// Synthetic in-memory operator and user workflow. Never a real authorization boundary.
import {normalizeProposal,previewCatalogChanges,validateOnboarding} from "../operations-contract.mjs";
import {canonical} from "../backup-import.mjs";
const uuid=n=>"71000000-0000-4000-8000-"+String(n).padStart(12,"0");
export const demoPeople=Object.freeze({
 editor:{id:uuid(1),label:"Editor del catálogo"},reviewer:{id:uuid(2),label:"Revisor independiente"},
 user:{id:uuid(3),label:"Usuario de prueba"},privacy:{id:uuid(4),label:"Operador de privacidad"}
});
export const fixtureArtist=uuid(10),fixtureEdition=uuid(11),fixtureAppearance=uuid(12);
const sourceUrl="https://example.invalid/fixture";
export function createDemoOperations(){
 let generation="1";
 let rows=[
  {kind:"artist",id:fixtureArtist,revision:"1",data:{name:"Aurora Sintética",country:"ES",genre:"metal"},sourceUrl},
  {kind:"edition",id:fixtureEdition,revision:"1",data:{festivalKey:"fixture-festival",year:2027,name:"Festival de ejemplo 2027",country:"ES",timezone:"Europe/Madrid"},sourceUrl},
  {kind:"appearance",id:fixtureAppearance,revision:"1",data:{editionId:fixtureEdition,artistId:fixtureArtist,legacyKey:"fixture-act",stage:"Escenario A",startsAt:null,endsAt:null,status:"confirmed"},sourceUrl}
 ];
 const proposals=new Map(),onboard=new Map(),privacy=new Map(),active=new Set(Object.values(demoPeople).map(x=>x.id));
 const isRole=(actor,role)=>demoPeople[role].id===actor;
 const assert=ok=>{if(!ok)throw Error("denied")};
 const key=x=>x.kind+"|"+x.id,publicProposal=r=>({id:r.id,baseGeneration:r.baseGeneration,status:r.status});
 const publicPrivacy=r=>({id:r.id,kind:r.kind,status:r.status});
 const empty=()=>({revision:"0",data:{genres:[],artistIds:[],country:null,recommendations:false}});
 function execute(actor,name,p){
   assert(active.has(actor)&&p.p_account_id===actor);
   if(name==="festibolt_catalog_page"){
     if(p.p_generation!==null&&p.p_generation!==generation)return {status:"restart_required",generation};
     const after=p.p_after_kind===null?"":p.p_after_kind+"|"+p.p_after_id;
     const found=rows.filter(r=>key(r)>after).sort((a,b)=>key(a)<key(b)?-1:1);
     return {status:"ok",generation,items:found.slice(0,p.p_limit),hasMore:found.length>p.p_limit};
   }
   if(name==="festibolt_catalog_submit"){
     assert(isRole(actor,"editor"));const changes=normalizeProposal(p.p_changes);
     const old=proposals.get(p.p_proposal_id);
     if(old){assert(old.author===actor&&old.baseGeneration===p.p_base_generation&&canonical(old.changes)===canonical(changes));return publicProposal(old)}
     assert(p.p_base_generation===generation);
     const r={id:p.p_proposal_id,author:actor,baseGeneration:generation,status:"submitted",changes};proposals.set(r.id,r);return publicProposal(r);
   }
   if(name==="festibolt_catalog_proposals"){
     assert(isRole(actor,"editor")||isRole(actor,"reviewer"));
     const list=[...proposals.values()].filter(r=>(isRole(actor,"reviewer")||r.author===actor)&&(p.p_after===null||r.id>p.p_after)).sort((a,b)=>a.id<b.id?-1:1);
     return {items:list.slice(0,p.p_limit).map(r=>({...publicProposal(r),changes:r.changes})),hasMore:list.length>p.p_limit};
   }
   if(name==="festibolt_catalog_decide"){
     assert(isRole(actor,"reviewer"));const r=proposals.get(p.p_proposal_id);assert(r&&r.author!==actor);
     if(r.status!=="submitted")return publicProposal(r);
     if(p.p_decision==="reject")r.status="rejected";
     else if(r.baseGeneration!==generation)r.status="stale";
     else{
       const changes=previewCatalogChanges({generation,rows},r.baseGeneration,r.changes);
       const m=new Map(rows.map(x=>[key(x),x]));
       for(const c of changes)m.set(key(c),{kind:c.kind,id:c.id,revision:String(BigInt(c.expectedRevision)+1n),data:c.data,sourceUrl:c.sourceUrl});
       rows=[...m.values()];generation=String(BigInt(generation)+1n);r.status="published";
     }
     return publicProposal(r);
   }
   if(name==="festibolt_onboarding_get")return onboard.get(actor)??null;
   if(name==="festibolt_onboarding_save"){
     const data=validateOnboarding(p.p_data);assert(data.artistIds.every(a=>rows.some(r=>r.kind==="artist"&&r.id===a)));
     const old=onboard.get(actor)??empty();
     if(p.p_revision!==old.revision)return {...old,status:"conflict"};
     const r={revision:String(BigInt(old.revision)+1n),data};onboard.set(actor,r);return {...r,status:"applied"};
   }
   if(name==="festibolt_privacy_list")return [...privacy.values()].filter(r=>r.owner===actor).slice(-20).reverse().map(publicPrivacy);
   if(name==="festibolt_privacy_request"){
     let r=privacy.get(p.p_request_id);
     if(r)assert(r.owner===actor&&r.kind===p.p_kind);
     else{
       r=[...privacy.values()].find(x=>x.owner===actor&&x.kind===p.p_kind&&x.status!=="cancelled");
       if(!r){assert([...privacy.values()].filter(x=>x.owner===actor).length<5);r={id:p.p_request_id,owner:actor,kind:p.p_kind,status:"pending",reviewer:null};privacy.set(r.id,r)}
     }
     return publicPrivacy(r);
   }
   if(name==="festibolt_privacy_cancel"){const r=privacy.get(p.p_request_id);assert(r&&r.owner===actor);r.status="cancelled";return publicPrivacy(r)}
   if(name==="festibolt_privacy_queue"){assert(isRole(actor,"privacy"));return [...privacy.values()].filter(r=>r.status!=="cancelled").slice(0,50).map(publicPrivacy)}
   if(name==="festibolt_privacy_ack"){assert(isRole(actor,"privacy"));const r=privacy.get(p.p_request_id);assert(r&&r.owner!==actor&&(r.status==="pending"||(r.status==="in_review"&&r.reviewer===actor)));r.status="in_review";r.reviewer=actor;return publicPrivacy(r)}
   throw Error("unknown RPC");
 }
 return {client:actor=>({async rpc(name,p){try{return {data:structuredClone(execute(actor,name,p)),error:null}}catch{return {data:null,error:{message:"LAB denied"}}}}}),revoke:actor=>active.delete(actor)};
}
