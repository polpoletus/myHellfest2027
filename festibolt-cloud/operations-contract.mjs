// LAB domain validation only; this client contract is not an authorization boundary.
import {object,canonical} from "./backup-import.mjs";
export const genres=Object.freeze(["rock","metal","pop","indie","electronic","hip-hop","jazz","folk","flamenco","classical","other"]);
export const kinds=Object.freeze(["artist","edition","appearance"]);
export const isId=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
export const decimal=v=>typeof v==="string"&&/^(0|[1-9][0-9]*)$/.test(v)&&v.length<=19&&BigInt(v)<=9223372036854775807n;
const bad=/[\x00-\x1f\x7f]|[\uD800-\uDFFF]/u;
const text=(v,max)=>typeof v==="string"&&v===v.trim()&&[...v].length>=1&&[...v].length<=max&&!bad.test(v);
const country=v=>v===null||(typeof v==="string"&&/^[A-Z]{2}$/.test(v));
const exact=(v,keys)=>object(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const assert=(ok,error="INVALID_OPERATIONS")=>{if(!ok)throw Error(error)};
function instant(v){
  if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v))return false;
  const d=new Date(v);return Number.isFinite(+d)&&d.toISOString()===v.replace("Z",".000Z");
}
function source(v){
  if(!text(v,1000)||!v.startsWith("https://")||/\s/.test(v))return false;
  try{const u=new URL(v);return u.protocol==="https:"&&!!u.hostname&&!u.username&&!u.password&&!v.includes("\\")}catch{return false}
}
function validZone(v){if(!text(v,80)||!(/^(UTC|[A-Za-z_]+\/[A-Za-z0-9_+/-]+)$/.test(v)))return false;try{new Intl.DateTimeFormat("en",{timeZone:v});return true}catch{return false}}
export function validateCatalogChange(v){
  assert(exact(v,["kind","id","expectedRevision","data","sourceUrl"])&&kinds.includes(v.kind)&&isId(v.id)&&decimal(v.expectedRevision)&&source(v.sourceUrl));
  const d=v.data;
  if(v.kind==="artist")assert(exact(d,["name","country","genre"])&&text(d.name,200)&&country(d.country)&&(d.genre===null||genres.includes(d.genre)));
  if(v.kind==="edition")assert(exact(d,["festivalKey","year","name","country","timezone"])&&text(d.festivalKey,160)&&Number.isInteger(d.year)&&d.year>=2020&&d.year<=2100&&text(d.name,200)&&country(d.country)&&validZone(d.timezone));
  if(v.kind==="appearance")assert(exact(d,["editionId","artistId","legacyKey","stage","startsAt","endsAt","status"])&&isId(d.editionId)&&isId(d.artistId)&&text(d.legacyKey,300)&&(d.stage===null||text(d.stage,100))&&["confirmed","cancelled"].includes(d.status)&&((d.startsAt===null&&d.endsAt===null)||(instant(d.startsAt)&&instant(d.endsAt)&&d.endsAt>d.startsAt)));
  return structuredClone(v);
}
export function normalizeProposal(changes){
  assert(Array.isArray(changes)&&changes.length>=1&&changes.length<=100);
  const items=changes.map(validateCatalogChange),ids=new Set();
  for(const item of items){const key=JSON.stringify([item.kind,item.id]);assert(!ids.has(key),"DUPLICATE_CATALOG_CHANGE");ids.add(key)}
  assert(new TextEncoder().encode(JSON.stringify(items)).length<=350000,"CATALOG_BATCH_TOO_LARGE");
  return items;
}
// Preflight is not a publish. It works against an explicitly loaded coherent snapshot.
export function previewCatalogChanges({generation,rows},expectedGeneration,changes){
  assert(decimal(generation)&&generation===expectedGeneration&&Array.isArray(rows),"CATALOG_GENERATION_CHANGED");
  const map=new Map();
  for(const r of rows){
    validateCatalogChange({kind:r.kind,id:r.id,expectedRevision:r.revision,data:r.data,sourceUrl:r.sourceUrl});
    assert(r.revision!=="0");const key=JSON.stringify([r.kind,r.id]);assert(!map.has(key));map.set(key,r);
  }
  const normalized=normalizeProposal(changes),plan=[];
  for(const ch of normalized){
    const key=JSON.stringify([ch.kind,ch.id]),old=map.get(key);
    assert(ch.expectedRevision===(old?.revision??"0"),"CATALOG_REVISION_CONFLICT");
    if(old&&ch.kind==="edition")assert(old.data.festivalKey===ch.data.festivalKey&&old.data.year===ch.data.year,"IMMUTABLE_CATALOG_IDENTITY");
    if(old&&ch.kind==="appearance")assert(["editionId","artistId","legacyKey"].every(k=>old.data[k]===ch.data[k]),"IMMUTABLE_CATALOG_IDENTITY");
    plan.push({...ch,action:old?(canonical(old.data)===canonical(ch.data)&&old.sourceUrl===ch.sourceUrl?"unchanged":"update"):"create"});
    map.set(key,{...ch,revision:String(BigInt(ch.expectedRevision)+1n)});
  }
  const aliases=new Set();
  for(const r of map.values()){
    const d=r.data;
    const alias=r.kind==="edition"?JSON.stringify(["edition",d.festivalKey,d.year]):r.kind==="appearance"?JSON.stringify(["appearance",d.editionId,d.legacyKey]):null;
    if(alias){assert(!aliases.has(alias),"DUPLICATE_CATALOG_IDENTITY");aliases.add(alias)}
    if(r.kind==="appearance")assert(map.has(JSON.stringify(["edition",d.editionId]))&&map.has(JSON.stringify(["artist",d.artistId])),"MISSING_CATALOG_REFERENCE");
  }
  return plan;
}
export function validateOnboarding(v){
  assert(exact(v,["genres","artistIds","country","recommendations"])&&Array.isArray(v.genres)&&v.genres.length<=5&&v.genres.every(g=>genres.includes(g))&&new Set(v.genres).size===v.genres.length&&Array.isArray(v.artistIds)&&v.artistIds.length<=5&&v.artistIds.every(isId)&&new Set(v.artistIds).size===v.artistIds.length&&country(v.country)&&typeof v.recommendations==="boolean");
  return structuredClone(v);
}
const emptyOnboarding=()=>({genres:[],artistIds:[],country:null,recommendations:false});
export function createOperationsClient(client,{accountId,projectRef,isCurrent}={}){
  assert(isId(accountId)&&typeof projectRef==="string"&&/^[a-z0-9-]{1,80}$/.test(projectRef)&&typeof client?.rpc==="function"&&typeof isCurrent==="function");
  const check=()=>assert(isCurrent(accountId,projectRef)===true,"OPERATIONS_SESSION_CHANGED");
  async function rpc(name,args={}){
    check();const {data,error}=await client.rpc(name,{p_account_id:accountId,...args});check();if(error)throw Error("OPERATIONS_RPC_UNAVAILABLE");return data;
  }
  function parseProposal(d){assert(d&&isId(d.id)&&decimal(d.baseGeneration)&&["submitted","published","rejected","stale"].includes(d.status));return {id:d.id,baseGeneration:d.baseGeneration,status:d.status}}
  function privacyRow(d){assert(d&&isId(d.id)&&["export","delete"].includes(d.kind)&&["pending","in_review","cancelled"].includes(d.status));return {id:d.id,kind:d.kind,status:d.status}}
  return Object.freeze({
    async catalogPage({generation=null,cursor=null,limit=100}={}){
      assert((generation===null||decimal(generation))&&(cursor===null||(generation!==null&&exact(cursor,["kind","id"])&&kinds.includes(cursor.kind)&&isId(cursor.id)))&&Number.isInteger(limit)&&limit>=1&&limit<=200);
      const d=await rpc("festibolt_catalog_page",{p_generation:generation,p_after_kind:cursor?.kind??null,p_after_id:cursor?.id??null,p_limit:limit});
      assert(d&&decimal(d.generation)&&["ok","restart_required"].includes(d.status));
      if(d.status==="restart_required"){assert(generation!==null&&generation!==d.generation);return {status:d.status,generation:d.generation,items:[],next:null}}
      assert((generation===null||generation===d.generation)&&Array.isArray(d.items)&&d.items.length<=limit&&typeof d.hasMore==="boolean"&&(!d.hasMore||d.items.length===limit));
      const items=d.items.map(r=>{const c=validateCatalogChange({kind:r.kind,id:r.id,expectedRevision:r.revision,data:r.data,sourceUrl:r.sourceUrl});assert(c.expectedRevision!=="0");return {kind:c.kind,id:c.id,revision:c.expectedRevision,data:c.data,sourceUrl:c.sourceUrl}});
      let last=cursor?cursor.kind+"|"+cursor.id:"";
      for(const row of items){const key=row.kind+"|"+row.id;assert(key>last,"INVALID_CATALOG_ORDER");last=key}
      const tail=items.at(-1);return {status:"ok",generation:d.generation,items,next:d.hasMore?{kind:tail.kind,id:tail.id}:null};
    },
    async submit(id,baseGeneration,changes){assert(isId(id)&&decimal(baseGeneration));const d=parseProposal(await rpc("festibolt_catalog_submit",{p_proposal_id:id,p_base_generation:baseGeneration,p_changes:normalizeProposal(changes)}));assert(d.id===id&&d.baseGeneration===baseGeneration);return d},
    async proposals({after=null,limit=10}={}){assert((after===null||isId(after))&&Number.isInteger(limit)&&limit>=1&&limit<=10);const d=await rpc("festibolt_catalog_proposals",{p_after:after,p_limit:limit});assert(Array.isArray(d?.items)&&d.items.length<=limit&&typeof d.hasMore==="boolean"&&(!d.hasMore||d.items.length===limit));let last=after??"";const rows=d.items.map(r=>{const p=parseProposal(r);assert(p.id>last);last=p.id;return {...p,changes:normalizeProposal(r.changes)}});return {items:rows,next:d.hasMore?rows.at(-1).id:null}},
    async decide(id,decision){assert(isId(id)&&["publish","reject"].includes(decision));const d=parseProposal(await rpc("festibolt_catalog_decide",{p_proposal_id:id,p_decision:decision}));assert(d.id===id);return d},
    async onboarding(){const d=await rpc("festibolt_onboarding_get");if(d===null)return {revision:"0",data:emptyOnboarding()};assert(decimal(d.revision)&&d.revision!=="0");return {revision:d.revision,data:validateOnboarding(d.data)}},
    async saveOnboarding(revision,data){assert(decimal(revision));const requested=validateOnboarding(data);const d=await rpc("festibolt_onboarding_save",{p_revision:revision,p_data:requested});assert(d&&["applied","conflict"].includes(d.status)&&decimal(d.revision));const record=validateOnboarding(d.data);if(d.status==="applied")assert(BigInt(d.revision)===BigInt(revision)+1n&&canonical(record)===canonical(requested));return {status:d.status,revision:d.revision,data:record}},
    async privacyRequests(){const d=await rpc("festibolt_privacy_list");assert(Array.isArray(d)&&d.length<=20);return d.map(privacyRow)},
    async privacyRequest(id,kind){assert(isId(id)&&["export","delete"].includes(kind));return privacyRow(await rpc("festibolt_privacy_request",{p_request_id:id,p_kind:kind}))},
    async cancelPrivacy(id){assert(isId(id));const d=privacyRow(await rpc("festibolt_privacy_cancel",{p_request_id:id}));assert(d.id===id&&d.status==="cancelled");return d},
    async privacyQueue(){const d=await rpc("festibolt_privacy_queue");assert(Array.isArray(d)&&d.length<=50);return d.map(privacyRow)},
    async acknowledgePrivacy(id){assert(isId(id));const d=privacyRow(await rpc("festibolt_privacy_ack",{p_request_id:id}));assert(d.id===id&&d.status==="in_review");return d}
  });
}
export async function fetchCatalogSnapshot(api,{limit=100,maxPages=500,maxRows=50000}={}){
  const items=[];let cursor=null,generation=null;
  for(let i=0;i<maxPages;i++){
    const p=await api.catalogPage({generation,cursor,limit});
    assert(p.status==="ok","CATALOG_GENERATION_CHANGED");generation=p.generation;items.push(...p.items);
    assert(items.length<=maxRows,"CATALOG_TOO_LARGE");cursor=p.next;if(cursor===null)return {generation,rows:items};
  }
  throw Error("CATALOG_PAGE_LIMIT");
}
