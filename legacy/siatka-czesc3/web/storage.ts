import type { Event, Outbox } from "../src/types.ts";

const NAME="siatka-tracks-v3";
function openDb():Promise<IDBDatabase>{
 return new Promise((resolve,reject)=>{
  const r=indexedDB.open(NAME,1);
  r.onupgradeneeded=()=>{const s=r.result.createObjectStore("events",{keyPath:"id"});s.createIndex("room","roomId");};
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
 });
}
export async function getEvents(roomId:string):Promise<Event[]>{
 const db=await openDb();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction("events","readonly");const r=tx.objectStore("events").index("room").getAll(roomId);
  tx.oncomplete=()=>{db.close();resolve((r.result as Event[]).sort((a,b)=>a.timestamp-b.timestamp));};
  tx.onerror=()=>{db.close();reject(tx.error);};tx.onabort=()=>{db.close();reject(tx.error);};
 });
}
export async function saveEvent(e:Event){
 const db=await openDb();
 return new Promise<void>((resolve,reject)=>{
  const tx=db.transaction("events","readwrite");tx.objectStore("events").put(e);
  tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};tx.onabort=()=>{db.close();reject(tx.error);};
 });
}
export function localOutbox(onSaved:(e:Event)=>void):Outbox{
 return {async enqueue(e){await saveEvent(e);onSaved(e);},async requestSync(){/* Demo: brak zewnętrznego transportu. */}};
}
