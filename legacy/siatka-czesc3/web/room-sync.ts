import type {Event,Outbox,RoomGateway,Session,SessionStore,Position} from "../src/types.ts";
import {getEvents,saveEvent} from "./storage.ts";
export type Member={userId:number;nickname:string;lastSeenAt:number;position:Position|null};
type Auth={session:Session;token:string};
type SyncReply={acknowledged:string[];events:Event[];cursor:number;hasMore:boolean;users:Member[]};
export function createRoomClient(simulation:boolean,onLocal:(e:Event)=>void,onSync:(reply:SyncReply)=>void,onStatus:(message:string)=>void){
 const key="siatka-room-v4-"+(simulation?"demo":"real");
 let auth:Auth|null=null,cursor=0,busy=false;
 const acknowledged=new Set<string>();
 function readAuth(){try{return JSON.parse(sessionStorage.getItem(key)??"null") as Auth|null;}catch{return null;}}
 async function post<T>(path:string,body:unknown,token?:string):Promise<T>{
  const response=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  const json=await response.json();if(!response.ok)throw new Error(json.error??("HTTP "+response.status));return json;
 }
 async function connect(path:string,body:object):Promise<Session>{
  auth=await post<Auth>(path,{...body,simulation});
  cursor=0;acknowledged.clear();return auth.session;
 }
 const rooms:RoomGateway={
  create:input=>connect("/api/rooms",input),
  join:(code,nickname)=>connect("/api/rooms/join",{code,nickname}),
  joinInvitation:async()=>{throw new Error("Zaproszenie QR offline dostarczy osoba 4.");}
 };
 const sessions:SessionStore={
  async read(){auth=readAuth();return auth?.session??null;},
  async save(s){if(!auth||auth.session.room.id!==s.room.id)throw new Error("Brak sesji");sessionStorage.setItem(key,JSON.stringify(auth));},
  async clear(){sessionStorage.removeItem(key);auth=null;acknowledged.clear();cursor=0;}
 };
 async function sync(){
  if(!auth||busy)return;
  const current=auth;busy=true;
  try{
   const saved=await getEvents(current.session.room.id);
   const pending=saved.filter(e=>e.userId===current.session.userId&&!acknowledged.has(e.id)).sort((a,b)=>b.priority-a.priority||a.timestamp-b.timestamp);
   let batch=pending.slice(0,100);
   for(let round=0;round<5;round++){
    const reply=await post<SyncReply>("/api/sync",{roomId:current.session.room.id,cursor,events:batch},current.token);
    if(auth!==current)return;
    for(const e of reply.events)await saveEvent(e);
    if(auth!==current)return;
    for(const id of reply.acknowledged)acknowledged.add(id);
    cursor=reply.cursor;onSync(reply);
    if(!reply.hasMore&&pending.length<=100*(round+1))break;
    batch=pending.slice(100*(round+1),100*(round+2));
   }
   onStatus("Połączono z serwerem • dane zsynchronizowane do ostatniej odpowiedzi");
  }catch(e){if(auth===current)onStatus("Brak potwierdzenia synchronizacji: "+(e instanceof Error?e.message:String(e))+" • zapis lokalny pozostaje.");}
  finally{busy=false;}
 }
 const outbox:Outbox={async enqueue(e){await saveEvent(e);onLocal(e);},requestSync:sync};
 return {rooms,sessions,outbox,sync};
}
