import {test} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {createRoomApi} from "../server/room-api.mjs";
import * as h3 from "h3-js";
import {CoverageIndex} from "../src/coverage.ts";
test("two rescuers join one room, union their coverage, receive positions, reject other room",async()=>{
 const api=createRoomApi();
 const server=createServer((req,res)=>void api(req,res,()=>{res.statusCode=404;res.end();}));
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const address=server.address();if(typeof address==="string"||!address)throw new Error("No port");
 const base="http://127.0.0.1:"+address.port;
 async function post(path:string,body:object,token?:string){
  const r=await fetch(base+path,{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body)});
  return {status:r.status,json:await r.json()};
 }
 try{
  const a=await post("/api/rooms",{name:"Test",nickname:"Ania",originLat:52.31842,originLng:20.78511,simulation:true});assert.equal(a.status,201);
  const room=a.json.session.room;
  const b=await post("/api/rooms/join",{code:room.joinCode,nickname:"Bartek",simulation:true});assert.equal(b.status,200);assert.notEqual(a.json.session.userId,b.json.session.userId);
  const invalid=await post("/api/rooms/join",{code:"!!!!!!",nickname:"Test",simulation:true});assert.equal(invalid.status,404);
  const wrongMode=await post("/api/rooms/join",{code:room.joinCode,nickname:"Test",simulation:false});assert.equal(wrongMode.status,404);
  const leaves=h3.cellToChildren(h3.latLngToCell(52.31842,20.78511,10),12),now=Date.now();
  const make=(userId:number,offset:number)=>leaves.slice(offset,offset+14).map((leaf,i)=>{
   const [lat,lng]=h3.cellToLatLng(leaf);return {id:`${userId}-${i}`,roomId:room.id,userId,timestamp:now+i,priority:0,kind:"OBSERVATION",position:{lat,lng,accuracy:5,timestamp:now+i},h3:h3.cellToParent(leaf,11),leafH3:leaf,publishPosition:true};
  });
  const aa=make(a.json.session.userId,0),bb=make(b.json.session.userId,10);
  const syncA=await post("/api/sync",{roomId:room.id,cursor:0,events:aa},a.json.token);assert.equal(syncA.status,200);assert.equal(syncA.json.acknowledged.length,14);
  const syncB=await post("/api/sync",{roomId:room.id,cursor:0,events:bb},b.json.token);assert.equal(syncB.status,200);assert.equal(syncB.json.users.length,2);assert.equal(syncB.json.events.length,28);
  const c=new CoverageIndex(h3);c.merge(syncB.json.events.map((e:any)=>e.leafH3));assert.equal(c.snapshot().length,24);
  assert.ok(syncB.json.users.every((u:any)=>u.position!==null));
  const delta=await post("/api/sync",{roomId:room.id,cursor:syncA.json.cursor,events:aa},a.json.token);assert.equal(delta.json.events.length,14);assert.equal(delta.json.cursor,28);
  const reject=await post("/api/sync",{roomId:room.id,cursor:0,events:bb},a.json.token);assert.equal(reject.status,400);
  const forbidden=await post("/api/sync",{roomId:"other-room",cursor:0,events:[]},a.json.token);assert.equal(forbidden.status,400);
  const noToken=await post("/api/sync",{roomId:room.id,cursor:0,events:[]});assert.equal(noToken.status,401);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
