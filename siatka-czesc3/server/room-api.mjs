import {randomUUID,randomInt,randomBytes} from "node:crypto";
import * as h3 from "h3-js";
const MAX_BODY=256000, MAX_EVENTS=20000, MAX_USERS=100;
const text=(x,max)=>typeof x==="string"?x.trim().slice(0,max):"";
const coords=(p)=>p && typeof p.lat==="number"&&Math.abs(p.lat)<=90&&typeof p.lng==="number"&&Math.abs(p.lng)<=180&&Number.isFinite(p.accuracy)&&p.accuracy>=0&&Number.isFinite(p.timestamp);
function send(res,status,data){res.statusCode=status;res.setHeader("Content-Type","application/json; charset=utf-8");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(data));}
async function body(req){let total=0,parts=[];for await(const x of req){total+=x.length;if(total>MAX_BODY)throw new Error("Za duże żądanie");parts.push(x);}return JSON.parse(Buffer.concat(parts).toString("utf8")||"{}");}
function validCell(cell,res){return typeof cell==="string"&&h3.isValidCell(cell)&&(res===undefined||h3.getResolution(cell)===res);}
function validateEvent(e,room,user){
 if(!e||typeof e.id!=="string"||e.id.length>80||e.roomId!==room.id||e.userId!==user.userId||!Number.isFinite(e.timestamp))return false;
 if(e.kind==="OBSERVATION"){
  if(e.priority!==0||!coords(e.position)||!validCell(e.h3,11)||typeof e.publishPosition!=="boolean")return false;
  if(e.leafH3===null)return true;
  return validCell(e.leafH3,12)&&e.position.accuracy<=12&&h3.latLngToCell(e.position.lat,e.position.lng,12)===e.leafH3&&h3.cellToParent(e.leafH3,11)===e.h3;
 }
 if(e.kind==="ALERT")return ["TRACE_FOUND","PERSON_FOUND","RESCUER_SOS"].includes(e.alertType)&&e.priority===({TRACE_FOUND:1,PERSON_FOUND:2,RESCUER_SOS:3}[e.alertType])&&(e.position===null||coords(e.position))&&(e.h3===null||validCell(e.h3,11))&&typeof e.note==="string"&&e.note.length<=140&&["FRESH","STALE","UNKNOWN"].includes(e.locationStatus);
 if(e.kind==="MANUAL")return e.priority===0&&validCell(e.h3)&&[10,11,12].includes(h3.getResolution(e.h3))&&["CONFIRMED","RECHECK","INACCESSIBLE","AUTO"].includes(e.mode);
 return false;
}
export function createRoomApi(){
 const rooms=new Map(),codes=new Map(),tokens=new Map();
 function makeCode(){const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";let c;do{c=Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join("");}while(codes.has(c));return c;}
 function newUser(r,nickname){
  if(r.users.size>=MAX_USERS)throw new Error("Pokój jest pełny");
  const user={userId:r.users.size+1,nickname,lastSeenAt:Date.now(),position:null};
  const token=randomBytes(24).toString("hex");r.users.set(user.userId,user);tokens.set(token,{r,user});
  return {session:{room:r.room,userId:user.userId,nickname},token};
 }
 return async function(req,res,next){
  const path=(req.url??"").split("?")[0];
  if(!path.startsWith("/api/"))return next?.();
  try{
   if(req.method!=="POST"){send(res,405,{error:"Wymagany POST"});return;}
   const input=await body(req);
   if(path==="/api/rooms"){
    const name=text(input.name,80),nickname=text(input.nickname,40),simulation=input.simulation===true;
    if(!name||!nickname||!Number.isFinite(input.originLat)||Math.abs(input.originLat)>90||!Number.isFinite(input.originLng)||Math.abs(input.originLng)>180){send(res,400,{error:"Nieprawidłowe dane pokoju"});return;}
    const room={id:randomUUID(),joinCode:makeCode(),name,originLat:input.originLat,originLng:input.originLng,h3Resolution:11,simulation};
    const r={room,users:new Map(),events:[],ids:new Map()};rooms.set(room.id,r);codes.set(room.joinCode,r);
    send(res,201,newUser(r,nickname));return;
   }
   if(path==="/api/rooms/join"){
    const r=codes.get(text(input.code,6).toUpperCase()),nickname=text(input.nickname,40);
    if(!r||r.room.simulation!==(input.simulation===true)){send(res,404,{error:"Nie znaleziono pokoju w tym trybie"});return;}
    if(!nickname){send(res,400,{error:"Podaj nick"});return;}
    send(res,200,newUser(r,nickname));return;
   }
   if(path==="/api/sync"){
    const token=(req.headers.authorization??"").replace(/^Bearer /,""),auth=tokens.get(token);
    if(!auth){send(res,401,{error:"Sesja wygasła lub serwer został zrestartowany. Dołącz ponownie."});return;}
    const {r,user}=auth;
    if(input.roomId!==r.room.id||!Array.isArray(input.events)||input.events.length>100||!Number.isInteger(input.cursor)||input.cursor<0||input.cursor>r.events.length){send(res,400,{error:"Nieprawidłowa synchronizacja"});return;}
    const batch=input.events;
    if(!batch.every(e=>validateEvent(e,r.room,user))){send(res,400,{error:"Nieprawidłowe zdarzenie lub uczestnik"});return;}
    if(batch.some(e=>r.ids.has(e.id)&&r.ids.get(e.id)!==user.userId)){send(res,409,{error:"Kolizja identyfikatora zdarzenia"});return;}
    if(r.events.length+new Set(batch.filter(e=>!r.ids.has(e.id)).map(e=>e.id)).size>MAX_EVENTS){send(res,507,{error:"Limit prototypu: 20 tys. zdarzeń"});return;}
    const acknowledged=[];
    for(const e of batch){
     if(!r.ids.has(e.id)){r.ids.set(e.id,user.userId);r.events.push(e);}
     if(e.kind==="OBSERVATION"&&(!user.position||e.position.timestamp>user.position.timestamp))user.position=e.position;
     acknowledged.push(e.id);
    }
    user.lastSeenAt=Date.now();
    const delta=r.events.slice(input.cursor,input.cursor+500);
    send(res,200,{acknowledged,events:delta,cursor:input.cursor+delta.length,hasMore:input.cursor+delta.length<r.events.length,users:[...r.users.values()].map(u=>({userId:u.userId,nickname:u.nickname,lastSeenAt:u.lastSeenAt,position:u.position}))});return;
   }
   send(res,404,{error:"Nieznany endpoint"});
  }catch(e){if(!res.headersSent)send(res,400,{error:e instanceof Error?e.message:"Nieprawidłowe żądanie"});}
 };
}
