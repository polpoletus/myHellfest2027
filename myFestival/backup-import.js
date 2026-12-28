// LAB-only. Reads an explicit exported backup; never reads/writes localStorage or uploads.
// Only a typed subset of data is eligible. The original backup remains authoritative.
export const KINDS = new Set(["artist_preference", "event_preference", "concert"]);
const priorities = new Set(["none","no","maybe","yes","must"]);
const concertStatuses = new Set(["planned","going","discarded","ticket","attended","cancelled"]);
const own = (o,k) => Object.hasOwn(o,k);
export const object = v => v !== null && typeof v === "object" && !Array.isArray(v)
  && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const badKeys = new Set(["__proto__","prototype","constructor"]);
const bytes = v => new TextEncoder().encode(v).length;
const text = (s,max,min=0) => typeof s === "string" && !/\u0000|[\uD800-\uDFFF]/u.test(s)
  && [...s].length >= min && [...s].length <= max;
export const validKey = s => text(s,200,1) && !badKeys.has(s);
const rating = v => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10);
const date = v => {
  if(typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v+"T00:00:00Z");
  return Number.isFinite(+d) && d.toISOString().slice(0,10) === v;
};
const stringList = v => Array.isArray(v) && v.length <= 200 && v.every(x=>text(x,300,1));
const checks = {
  artist_preference: {favorite:v=>typeof v==="boolean", wishlist:v=>typeof v==="boolean", seen:v=>typeof v==="boolean",
    listened:v=>typeof v==="boolean", rating, songs:stringList, albums:stringList},
  event_preference: {priority:v=>priorities.has(v)},
  concert: {title:v=>text(v,300,1), date, artists:v=>Array.isArray(v)&&v.length>0&&v.length<=200&&v.every(validKey),
    venue:v=>text(v,300),city:v=>text(v,300),status:v=>concertStatuses.has(v),rating}
};
export const canonical = v => {
  if (Array.isArray(v)) return "["+v.map(canonical).join(",")+"]";
  if (object(v)) return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}";
  return JSON.stringify(v);
};
export const recordIdentity = (kind,key) => JSON.stringify([kind,key]);
export function validateRecord(row) {
  if (!object(row)||!KINDS.has(row.kind)||!validKey(row.recordKey)||!object(row.payload)) return false;
  const c=checks[row.kind], keys=Object.keys(row.payload);
  if (!keys.length || keys.some(k=>!own(c,k)||!c[k](row.payload[k]))) return false;
  if (row.kind==="concert" && !["title","date","artists"].every(k=>own(row.payload,k))) return false;
  if (row.kind==="event_preference") {
    let ids; try {ids=JSON.parse(row.recordKey)} catch{return false}
    if (!Array.isArray(ids)||ids.length!==2||!ids.every(validKey)||JSON.stringify(ids)!==row.recordKey) return false;
  }
  return bytes(JSON.stringify(row.payload))<=16384;
}

function count(v){return Array.isArray(v)?v.length:object(v)?Object.keys(v).length:v==null?0:1}
export function prepareBackupImport(raw) {
  if (typeof raw!=="string"||raw.length>20*1024*1024||bytes(raw)>20*1024*1024) throw Error("BACKUP_TOO_LARGE_OR_INVALID");
  let b; try{b=JSON.parse(raw)}catch{throw Error("BACKUP_INVALID_JSON")}
  if(!object(b)||b.schema!=="myFestival.backup.v1"||!object(b.preferences)||!object(b.preferences.artists)||
     !object(b.preferences.events)||!object(b.catalog)||!Array.isArray(b.concerts??[])||
     (b.manualArtists!=null&&!object(b.manualArtists))) throw Error("BACKUP_UNSUPPORTED_FORMAT");
  const records=[], rejected=[], skipped=[], omitted={};
  let seen=0;
  const report=(kind,key,reason)=>({kind,recordKey:key,reason});
  const project=(kind,key,v)=>{
    if(++seen>20000) throw Error("BACKUP_RECORD_LIMIT");
    if(!validKey(key)||!object(v)){rejected.push(report(kind,key,"invalid_key_or_record"));return}
    const payload={};const c=checks[kind];let excluded=0;
    for(const k of Object.keys(v)) {
      if(kind==="concert"&&k==="id") continue;
      if(!own(c,k)){excluded++;continue}
      if(!c[k](v[k])){rejected.push(report(kind,key,"invalid_field:"+k));return}
      payload[k]=v[k];
    }
    if(excluded) omitted[kind]=(omitted[kind]||0)+excluded;
    if(!Object.keys(payload).length){skipped.push(report(kind,key,"no_supported_fields"));return}
    const row={kind,recordKey:key,payload};
    if(!validateRecord(row)){rejected.push(report(kind,key,"invalid_or_oversized_payload"));return}
    records.push(row);
  };
  for(const [k,v] of Object.entries(b.preferences.artists)) project("artist_preference",k,v);
  for(const [fid,events] of Object.entries(b.preferences.events)){
    if(!validKey(fid)||!object(events)){rejected.push(report("event_preference",fid,"invalid_festival"));continue}
    for(const [appearance,v] of Object.entries(events)){
      if(!validKey(appearance)){rejected.push(report("event_preference",JSON.stringify([fid,appearance]),"invalid_appearance"));continue}
      project("event_preference",JSON.stringify([fid,appearance]),v);
    }
  }
  // Reject *all* rows with the same concert ID, rather than deciding which to keep.
  const concertCounts=new Map();
  for(const c of b.concerts??[]) if(object(c)&&typeof c.id==="string") concertCounts.set(c.id,(concertCounts.get(c.id)||0)+1);
  for(const c of b.concerts??[]){
    if(!object(c)||!validKey(c.id)||concertCounts.get(c.id)!==1){
      if(++seen>20000)throw Error("BACKUP_RECORD_LIMIT");
      rejected.push(report("concert",object(c)&&typeof c.id==="string"?c.id:null,"invalid_or_duplicate_concert_id"));
      continue;
    }
    project("concert",c.id,c);
  }
  // Unknown sections are kept in the source backup, never incorporated into cloud payloads.
  const excludedSections = Object.fromEntries(
    Object.entries(b.preferences).filter(([k])=>!["artists","events"].includes(k)).map(([k,v])=>["preferences."+k,count(v)]));
  for (const [k,v] of Object.entries(b)) if(!["schema","createdAt","preferences","concerts"].includes(k)) excludedSections["backup."+k]=count(v);
  return {schema:"festibolt.import.preview.v1",records,rejected,skipped,omittedFields:omitted,excludedSections};
}

const decimal = v=>typeof v==="string"&&/^(0|[1-9]\d*)$/.test(v)&&v.length<=19&&BigInt(v)<=9223372036854775807n;
export function validateRemote(row) {
  return object(row)&&KINDS.has(row.kind)&&validKey(row.record_key)&&decimal(row.revision)&&row.revision!=="0"
    &&decimal(row.seq)&&row.seq!=="0"&&typeof row.deleted==="boolean"
    &&(row.deleted?row.payload===null:object(row.payload));
}
export function classifyImport(preview, inventory) {
  if(preview?.schema!=="festibolt.import.preview.v1"||!Array.isArray(preview.records)||!Array.isArray(inventory)) throw Error("INVALID_PREVIEW");
  const cloud=new Map();
  for(const row of inventory){
    if(!validateRemote(row))throw Error("INVALID_REMOTE_RECORD");
    const id=recordIdentity(row.kind,row.record_key);
    if(cloud.has(id))throw Error("DUPLICATE_REMOTE_RECORD");
    cloud.set(id,row);
  }
  const ids=new Set();
  return preview.records.map(row=>{
    if(!validateRecord(row))throw Error("INVALID_PREVIEW_RECORD");
    const id=recordIdentity(row.kind,row.recordKey);
    if(ids.has(id))throw Error("DUPLICATE_PREVIEW_RECORD");
    ids.add(id);
    const remote=cloud.get(id);
    const eligibility=!remote?"new":remote.deleted?"deleted_remotely":
      canonical(remote.payload)===canonical(row.payload)?"identical":"conflict";
    return {...structuredClone(row),eligibility,remoteRevision:remote?.revision??"0"};
  });
}

// Full inventory through the existing paginated RPC; returns no partial result on failure.
// A concurrent mutation can move a record to a later page. Keep last seq per identity.
// This is a preview, not a transactional snapshot; creation still uses expectedRevision=0.
export async function pullInventory(transport,{limit=100,maxPages=250,maxRecords=20000}={}) {
  if(typeof transport?.pull!=="function"||!Number.isInteger(limit)||limit<1||limit>200||
     !Number.isInteger(maxPages)||maxPages<1||!Number.isInteger(maxRecords)||maxRecords<1)throw Error("INVALID_PULL_OPTIONS");
  let cursor="0";const rows=new Map();
  for(let n=0;n<maxPages;n++){
    const p=await transport.pull(cursor,limit);
    if(!object(p)||!Array.isArray(p.items)||p.items.length>limit||!decimal(p.next_cursor)||
       typeof p.has_more!=="boolean"||BigInt(p.next_cursor)<BigInt(cursor)||
       (p.has_more&&(p.items.length!==limit||p.next_cursor===cursor)))throw Error("INVALID_REMOTE_PAGE");
    let last=BigInt(cursor);
    for(const r of p.items){
      if(!validateRemote(r)||BigInt(r.seq)<=last||BigInt(r.seq)>BigInt(p.next_cursor))throw Error("INVALID_REMOTE_SEQUENCE");
      last=BigInt(r.seq);
      rows.set(recordIdentity(r.kind,r.record_key),structuredClone(r));
      if(rows.size>maxRecords)throw Error("REMOTE_RECORD_LIMIT");
    }
    if(p.has_more&&last!==BigInt(p.next_cursor))throw Error("INVALID_REMOTE_CURSOR");
    cursor=p.next_cursor;
    if(!p.has_more)return [...rows.values()];
  }
  throw Error("REMOTE_PAGE_LIMIT");
}

