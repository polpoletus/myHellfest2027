// LAB RPC adapter. Inject reviewed Supabase client; no automatic sending or account persistence.
export const kinds=Object.freeze({
  lineup:"Carteles", favorite_artist:"Artistas favoritos", schedule:"Horarios", friend_request:"Amistades",
  prediction:"Porras", forum_reply:"Respuestas del foro", group_expense:"Gastos compartidos", recommendation:"Recomendaciones", release:"Lanzamientos"
});
export const reasons=Object.freeze({spam:"Spam",harassment:"Acoso",unsafe:"Contenido peligroso",off_topic:"Fuera de tema",other:"Otro motivo"});
const own=(o,k)=>Object.hasOwn(o,k),id=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const decimal=x=>typeof x==="string"&&/^(0|[1-9][0-9]*)$/.test(x)&&x.length<=19&&BigInt(x)<=9223372036854775807n;
const timestamp=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(x)&&Number.isFinite(Date.parse(x));
const text=(x,max)=>typeof x==="string"&&x.trim().length>0&&[...x].length<=max;
const exact=(x,allowed)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).every(k=>allowed.includes(k));
const must=(v,message="INVALID_COMMUNITY_REQUEST")=>{if(!v)throw Error(message)};
const fail=v=>must(v,"INVALID_COMMUNITY_RESPONSE");
const cleanText=(x,max,title=false)=>{must(typeof x==="string");x=x.trim();must(text(x,max)&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|[\uD800-\uDFFF]/u.test(x)&&(!title||!/[\r\n\t]/.test(x)));return x};
export const defaultNotice=kind=>own(kinds,kind)&&!["recommendation","release"].includes(kind);
export function forumPayload(action,value){
  must(value&&typeof value==="object");
  if(action==="thread"){must(exact(value,["title","body"]));return {title:cleanText(value.title,120,true),body:cleanText(value.body,4000)}}
  if(action==="reply"){must(exact(value,["threadId","body"])&&id(value.threadId));return {threadId:value.threadId,body:cleanText(value.body,4000)}}
  if(action==="report"){must(exact(value,["threadId","postId","reason"])&&id(value.threadId)&&(value.postId==null||id(value.postId))&&own(reasons,value.reason));return {threadId:value.threadId,postId:value.postId??null,reason:value.reason}}
  if(action==="moderate"){must(exact(value,["reportId","decision"])&&id(value.reportId)&&["dismiss","hide"].includes(value.decision));return {reportId:value.reportId,decision:value.decision}}
  throw Error("INVALID_COMMUNITY_REQUEST");
}
function pageArgs(cursor,limit){
  must(Number.isSafeInteger(limit)&&limit>=1&&limit<=50);
  must(cursor===null||(exact(cursor,["createdAt","id"])&&timestamp(cursor.createdAt)&&id(cursor.id)));
  return {p_before:cursor?.createdAt??null,p_before_id:cursor?.id??null,p_limit:limit};
}
function parsePage(data,limit,parse,cursorMode="time"){
  fail(data&&Array.isArray(data.items)&&data.items.length<=limit&&typeof data.hasMore==="boolean"&&(!data.hasMore||data.items.length===limit));
  const items=data.items.map(parse);fail(new Set(items.map(x=>x.id)).size===items.length);
  const last=items.at(-1),next=data.hasMore?(cursorMode==="id"?last.id:{createdAt:last.createdAt,id:last.id}):null;
  return {items,hasMore:data.hasMore,next};
}
function baseRow(row){fail(row&&id(row.id)&&timestamp(row.createdAt));return {id:row.id,createdAt:row.createdAt}}
function noticeRow(row){
  const base=baseRow(row);
  fail(own(kinds,row.kind)&&(row.readAt===null||timestamp(row.readAt)));
  fail(row.kind==="forum_reply"?id(row.groupId)&&id(row.threadId):row.kind==="group_expense"?id(row.groupId)&&row.threadId===null:row.groupId===null&&row.threadId===null);
  return {...base,kind:row.kind,groupId:row.groupId,threadId:row.threadId,readAt:row.readAt};
}
function preference(row){fail(row&&own(kinds,row.kind)&&typeof row.enabled==="boolean"&&decimal(row.revision));return {kind:row.kind,enabled:row.enabled,revision:row.revision}}
function thread(row){const base=baseRow(row);fail(text(row.title,120)&&typeof row.mine==="boolean");return {...base,title:row.title,mine:row.mine}}
function post(row){const base=baseRow(row);fail(text(row.body,4000)&&typeof row.mine==="boolean");return {...base,body:row.body,mine:row.mine}}
function report(row){const base=baseRow(row);fail(id(row.threadId)&&(row.postId===null||id(row.postId))&&own(reasons,row.reason)&&(row.excerpt===null||(typeof row.excerpt==="string"&&[...row.excerpt].length<=300)));return {...base,threadId:row.threadId,postId:row.postId,reason:row.reason,excerpt:row.excerpt}}
export function createCommunityClient(client,{accountId,projectRef,isCurrent}={}){
  must(id(accountId)&&typeof projectRef==="string"&&/^[a-z0-9-]{1,80}$/.test(projectRef)&&typeof client?.rpc==="function"&&typeof isCurrent==="function");
  const check=()=>must(isCurrent(accountId,projectRef)===true,"COMMUNITY_SESSION_CHANGED");
  async function rpc(name,args={}){
    check();const {data,error}=await client.rpc(name,{p_account_id:accountId,...args});check();
    if(error)throw Error("COMMUNITY_RPC_UNAVAILABLE");return data;
  }
  return Object.freeze({
    async preferences(){
      const d=await rpc("festibolt_notification_preferences");fail(Array.isArray(d)&&d.length===Object.keys(kinds).length);
      const rows=d.map(preference);fail(new Set(rows.map(r=>r.kind)).size===rows.length);return rows;
    },
    async setPreference(kind,enabled,revision){
      must(own(kinds,kind)&&typeof enabled==="boolean"&&decimal(revision));
      const d=await rpc("festibolt_notification_preference_set",{p_kind:kind,p_enabled:enabled,p_revision:revision});
      const p=preference(d);fail(p.kind===kind&&["applied","conflict"].includes(d.status));
      if(d.status==="applied")fail(p.enabled===enabled&&BigInt(p.revision)===BigInt(revision)+1n);
      return {...p,status:d.status};
    },
    async notices({cursor=null,limit=20,unreadOnly=false}={}){
      must(typeof unreadOnly==="boolean");const d=await rpc("festibolt_notifications_list",{...pageArgs(cursor,limit),p_unread_only:unreadOnly});
      const p=parsePage(d,limit,noticeRow);fail(decimal(d.unread));if(unreadOnly)fail(p.items.every(r=>r.readAt===null));return {...p,unread:d.unread};
    },
    async markRead(notificationId){
      must(id(notificationId));const d=await rpc("festibolt_notification_read",{p_notification_id:notificationId});
      fail(d&&((d.status==="applied"&&timestamp(d.readAt))||(d.status==="not_found"&&d.readAt===null)));return {status:d.status,readAt:d.readAt};
    },
    async groups({after=null,limit=20}={}){
      must((after===null||id(after))&&Number.isInteger(limit)&&limit>=1&&limit<=50);
      return parsePage(await rpc("festibolt_forum_groups",{p_after:after,p_limit:limit}),limit,r=>{
        fail(r&&id(r.id)&&text(r.name,80)&&["owner","moderator","member"].includes(r.role));return {id:r.id,name:r.name,role:r.role};
      },"id");
    },
    async forumPage(groupId,{threadId=null,cursor=null,limit=20}={}){
      must(id(groupId)&&(threadId===null||id(threadId)));
      return parsePage(await rpc("festibolt_forum_page",{p_group_id:groupId,p_thread_id:threadId,...pageArgs(cursor,limit)}),limit,threadId===null?thread:post);
    },
    async reports(groupId,{cursor=null,limit=20}={}){
      must(id(groupId));return parsePage(await rpc("festibolt_forum_reports",{p_group_id:groupId,...pageArgs(cursor,limit)}),limit,report);
    },
    async write(groupId,operationId,action,payload){
      must(id(groupId)&&id(operationId));const p=forumPayload(action,payload);
      const d=await rpc("festibolt_forum_write",{p_group_id:groupId,p_operation_id:operationId,p_action:action,p_payload:p});
      fail(d&&typeof d==="object");
      if(action==="thread"||action==="reply"){
        fail(d.status==="applied"&&id(d.threadId)&&id(d.postId)&&(action!=="reply"||d.threadId===p.threadId));
        return {status:d.status,threadId:d.threadId,postId:d.postId};
      }
      fail((action==="report"?["applied","duplicate"]:["applied","conflict"]).includes(d.status));return {status:d.status};
    }
  });
}
