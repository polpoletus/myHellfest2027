// In-memory synthetic fixtures only. Not a database or authorization implementation.
import {kinds,defaultNotice,forumPayload} from "../community-client.mjs";
import {groupPermissions} from "../social-contract.mjs";
const uuid=n=>"90000000-0000-4000-8000-"+String(n).padStart(12,"0");
export const demoPeople=Object.freeze({
  alex:{id:uuid(1),label:"Alex · propietario"},sam:{id:uuid(2),label:"Sam · miembro"},
  jo:{id:uuid(3),label:"Jo · moderador"},noa:{id:uuid(4),label:"Noa · sin acceso"}
});
export const demoGroup=uuid(10),otherGroup=uuid(11),initialThread=uuid(20),initialPost=uuid(21);
const clone=x=>structuredClone(x);
export function createDemoCommunity({now=()=>Date.now()}={}){
  const A=demoPeople.alex.id,B=demoPeople.sam.id,C=demoPeople.jo.id,D=demoPeople.noa.id;
  const admitted=new Set([A,B,C,D]);
  const groups=[{id:demoGroup,name:"Viaje al festival · 2027",ownerId:A,archived:false},{id:otherGroup,name:"Grupo privado de Noa",ownerId:D,archived:false}];
  const members=[{groupId:demoGroup,accountId:B,role:"member",status:"active"},{groupId:demoGroup,accountId:C,role:"moderator",status:"active"}];
  let seq=100,clock=Date.parse("2026-12-28T09:00:00Z");
  const stamp=()=>new Date(++clock).toISOString(),next=()=>uuid(++seq);
  const threads=[{id:initialThread,groupId:demoGroup,authorId:A,title:"¿Cómo organizamos el viaje?",createdAt:stamp(),hidden:false}];
  const posts=[{id:initialPost,threadId:initialThread,authorId:A,body:"¿Compartimos el transporte y organizamos un punto de encuentro?",createdAt:stamp(),hidden:false}];
  const notices=["lineup","schedule","prediction"].map(kind=>({id:next(),accountId:A,kind,groupId:null,threadId:null,createdAt:stamp(),readAt:null}));
  const prefs=new Map(),reports=[],audit=[],receipts=new Map();
  const access=(actor,gid)=>groupPermissions(actor,groups.find(g=>g.id===gid),members,admitted);
  const role=(actor,gid)=>{const a=access(actor,gid);return a.manageMembers?"owner":a.moderate?"moderator":a.read?"member":null};
  const visible=(actor,n)=>n.accountId===actor&&(n.groupId===null||(
    access(actor,n.groupId).read&&(n.threadId===null||threads.some(t=>t.id===n.threadId&&t.groupId===n.groupId&&!t.hidden))));
  const preference=(actor,kind)=>prefs.get(actor+"|"+kind)??{kind,enabled:defaultNotice(kind),revision:"0"};
  const demand=(ok,error="denied")=>{if(!ok)throw Error(error)};
  const list=(items,args,filter)=>{const rows=items.filter(filter).filter(r=>args.p_before===null||r.createdAt<args.p_before||(r.createdAt===args.p_before&&r.id<args.p_before_id))
    .sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id));return {items:rows.slice(0,args.p_limit),hasMore:rows.length>args.p_limit}};
  function emitReply(actor,t,p){
    if(t.authorId===actor||!access(t.authorId,t.groupId).read||!preference(t.authorId,"forum_reply").enabled)return;
    notices.push({id:next(),accountId:t.authorId,kind:"forum_reply",groupId:t.groupId,threadId:t.id,createdAt:stamp(),readAt:null,eventKey:p.id});
  }
  function execute(actor,name,a){
    demand(admitted.has(actor)&&a.p_account_id===actor);
    if(name==="festibolt_notification_preferences")return Object.keys(kinds).map(k=>preference(actor,k));
    if(name==="festibolt_notification_preference_set"){
      const p=preference(actor,a.p_kind);demand(Object.hasOwn(kinds,a.p_kind));
      if(a.p_revision!==p.revision)return {...p,status:"conflict"};
      const updated={kind:a.p_kind,enabled:a.p_enabled,revision:String(BigInt(p.revision)+1n)};
      prefs.set(actor+"|"+a.p_kind,updated);return {...updated,status:"applied"};
    }
    if(name==="festibolt_notifications_list"){
      const n=notices.filter(r=>visible(actor,r)),page=list(n,a,r=>!a.p_unread_only||r.readAt===null);
      return {...page,unread:String(n.filter(r=>r.readAt===null).length)};
    }
    if(name==="festibolt_notification_read"){
      const n=notices.find(x=>x.id===a.p_notification_id&&visible(actor,x));if(!n)return {status:"not_found",readAt:null};
      n.readAt??=stamp();return {status:"applied",readAt:n.readAt};
    }
    if(name==="festibolt_forum_groups"){
      const g=groups.filter(g=>access(actor,g.id).read&&(a.p_after===null||g.id>a.p_after)).sort((a,b)=>a.id.localeCompare(b.id));
      return {items:g.slice(0,a.p_limit).map(g=>({id:g.id,name:g.name,role:role(actor,g.id)})),hasMore:g.length>a.p_limit};
    }
    const gid=a.p_group_id,auth=access(actor,gid);demand(auth.read);
    const getThread=t=>{const found=threads.find(x=>x.id===t&&x.groupId===gid&&!x.hidden);demand(found);return found};
    if(name==="festibolt_forum_page"){
      if(a.p_thread_id===null){
        const p=list(threads,a,t=>t.groupId===gid&&!t.hidden);return {...p,items:p.items.map(t=>({id:t.id,title:t.title,createdAt:t.createdAt,mine:t.authorId===actor}))};
      }
      getThread(a.p_thread_id);const p=list(posts,a,x=>x.threadId===a.p_thread_id&&!x.hidden);
      return {...p,items:p.items.map(t=>({id:t.id,body:t.body,createdAt:t.createdAt,mine:t.authorId===actor}))};
    }
    if(name==="festibolt_forum_reports"){
      demand(auth.moderate);const p=list(reports,a,r=>r.groupId===gid&&r.status==="open");
      return {...p,items:p.items.map(r=>{const t=threads.find(t=>t.id===r.threadId),p=posts.find(p=>p.id===r.postId);
        return {id:r.id,threadId:r.threadId,postId:r.postId,reason:r.reason,createdAt:r.createdAt,excerpt:t.hidden||p?.hidden?null:[...(p?.body??t.title)].slice(0,300).join("")}})};
    }
    demand(name==="festibolt_forum_write"&&auth.post);
    const action=a.p_action,p=forumPayload(action,a.p_payload);if(action==="moderate")demand(auth.moderate);
    const key=actor+"|"+a.p_operation_id,digest=JSON.stringify([gid,action,p]),old=receipts.get(key);
    if(old){demand(old.digest===digest,"operation reused");return old.result}
    const time=now();demand([...receipts.values()].filter(r=>r.actor===actor&&r.time>time-60000).length<12,"rate limit");
    let result={status:"applied"};
    if(action==="thread"){
      const t={id:next(),groupId:gid,authorId:actor,title:p.title,createdAt:stamp(),hidden:false};threads.push(t);
      const post={id:next(),threadId:t.id,authorId:actor,body:p.body,createdAt:stamp(),hidden:false};posts.push(post);result={...result,threadId:t.id,postId:post.id};
    }else if(action==="reply"){
      const t=getThread(p.threadId),post={id:next(),threadId:t.id,authorId:actor,body:p.body,createdAt:stamp(),hidden:false};posts.push(post);emitReply(actor,t,post);result={...result,threadId:t.id,postId:post.id};
    }else if(action==="report"){
      const t=getThread(p.threadId);if(p.postId!==null)demand(posts.some(x=>x.id===p.postId&&x.threadId===t.id&&!x.hidden));
      if(reports.some(r=>r.reporter===actor&&r.threadId===p.threadId&&r.postId===p.postId))result={status:"duplicate"};
      else reports.push({id:next(),groupId:gid,threadId:t.id,postId:p.postId,reporter:actor,reason:p.reason,status:"open",createdAt:stamp()});
    }else if(action==="moderate"){
      const r=reports.find(r=>r.id===p.reportId&&r.groupId===gid);demand(r);
      if(r.status!=="open")result={status:"conflict"};
      else {
        r.status=p.decision==="hide"?"hidden":"dismissed";
        if(p.decision==="hide"){const target=r.postId===null?threads.find(t=>t.id===r.threadId):posts.find(p=>p.id===r.postId);target.hidden=true}
        audit.push({reportId:r.id,moderatorId:actor,decision:p.decision,createdAt:stamp()});
      }
    }
    receipts.set(key,{actor,digest,result,time});return result;
  }
  return Object.freeze({
    client(actor){return {async rpc(name,args){try{return {data:clone(execute(actor,name,args)),error:null}}catch{return {data:null,error:{message:"LAB denied"}}}}}},
    revokeMembership(actor,gid){const m=members.find(m=>m.accountId===actor&&m.groupId===gid);if(m)m.status="revoked"},
    revokeAdmission(actor){admitted.delete(actor)}
  });
}
