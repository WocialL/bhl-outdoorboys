import { test } from "node:test";
import assert from "node:assert/strict";
import { SearchController } from "../src/controller.ts";
import type { Event, Position, Session } from "../src/types.ts";
function fixture(){
 let now=1_800_000_000_000, n=0, saved:Session|null=null, onPosition:(p:Position)=>void=()=>{}, syncs=0;
 const events:Event[]=[];
 const session:Session={room:{id:"room-1",joinCode:"KMP842",name:"Kampinos",originLat:52.3,originLng:20.7,h3Resolution:11},userId:14,nickname:"Ania"};
 const controller=new SearchController({
   rooms:{create:async()=>session,join:async()=>session,joinInvitation:async()=>session},
   sessions:{read:async()=>saved,save:async s=>{saved=s;},clear:async()=>{saved=null;}},
   outbox:{enqueue:async e=>{events.push(e);},requestSync:async()=>{syncs++;}},
   gps:{watch(f){onPosition=f;return ()=>{};}},
   cell:(_lat,_lng,res)=>"mock-"+res,grid:{isValidCell:c=>c.startsWith("mock-"),getResolution:c=>Number(c.split("-")[1]),cellToParent:(_c,r)=>"mock-"+r,cellToChildrenSize:(_c,r)=>r===12?7:1},now:()=>now,id:()=>String(++n),online:false
 });
 return {controller,events,session,advance(ms:number){now+=ms;},fix(accuracy=10){onPosition({lat:52.3,lng:20.7,accuracy,timestamp:now});},syncs:()=>syncs};
}
test("join, store, leave",async()=>{const f=fixture();await f.controller.joinRoom(" kmp842 ","Ania");assert.equal(f.controller.getSnapshot().session?.userId,14);await f.controller.leaveRoom();assert.equal(f.controller.getSnapshot().session,null);});
test("invalid code rejected",()=>{const f=fixture();assert.throws(()=>f.controller.joinRoom("123","Ania"));});
test("create and QR invitation",async()=>{const f=fixture();await f.controller.createRoom("Kampinos","Ania",52.3,20.7);await f.controller.leaveRoom();await f.controller.joinInvitation("validated-in-adapter","Ania");assert.equal(f.controller.getSnapshot().session?.room.id,"room-1");});
test("offline GPS, dedup and 60s publication",async()=>{const f=fixture();await f.controller.joinRoom("KMP842","Ania");f.controller.startTracking();try{f.fix();await f.controller.sampleNow();f.advance(10000);await f.controller.sampleNow();assert.equal(f.events.length,1);f.fix();await f.controller.sampleNow();f.advance(50000);f.fix();await f.controller.sampleNow();assert.deepEqual(f.events.map(e=>e.kind==="OBSERVATION"&&e.publishPosition),[true,false,true]);assert.equal(f.controller.getSnapshot().network,"OFFLINE");}finally{f.controller.destroy();}});
test("bad accuracy not coverage; SOS still queued",async()=>{const f=fixture();await f.controller.joinRoom("KMP842","Ania");f.controller.startTracking();try{f.fix(100);await f.controller.sampleNow();const e=await f.controller.alert("RESCUER_SOS");assert.equal(f.events.length,2);assert.equal(f.events[0].kind==="OBSERVATION"&&f.events[0].leafH3,null);assert.equal(e.priority,3);assert.equal(e.locationStatus,"STALE");}finally{f.controller.destroy();}});
test("SOS without GPS, unique IDs and acknowledgment",async()=>{const f=fixture();await f.controller.joinRoom("KMP842","Ania");const e=await f.controller.alert("RESCUER_SOS");assert.equal(e.position,null);assert.equal(e.locationStatus,"UNKNOWN");assert.equal(f.controller.getSnapshot().localPending.length,1);f.controller.acknowledge("wrong-room",[e.id]);assert.equal(f.controller.getSnapshot().localPending.length,1);f.controller.acknowledge("room-1",[e.id]);assert.equal(f.controller.getSnapshot().localPending.length,0);});
test("manual override and alert dedup",async()=>{const f=fixture();await f.controller.joinRoom("KMP842","Ania");await f.controller.manual("mock-h3","RECHECK");const e=await f.controller.alert("TRACE_FOUND","Kurtka");f.controller.receiveAlert(e);assert.equal(f.controller.getSnapshot().alerts.length,1);assert.equal(f.events[0].kind,"MANUAL");});
test("ignores stale and foreign peer positions",async()=>{const f=fixture();await f.controller.joinRoom("KMP842","Ania");const peer={userId:15,nickname:"Ola",position:{lat:52.3,lng:20.7,accuracy:10,timestamp:1000},via:"P2P" as const};f.controller.receivePeer("wrong",peer);assert.equal(Object.keys(f.controller.getSnapshot().peers).length,0);f.controller.receivePeer("room-1",peer);f.controller.receivePeer("room-1",{...peer,position:{...peer.position,timestamp:500}});assert.equal(f.controller.getSnapshot().peers[15].position.timestamp,1000);});
test("network return triggers synchronization",()=>{const f=fixture();f.controller.setOnlineHint(true);assert.equal(f.syncs(),1);});
test("precise GPS updates hierarchy and coarse GPS does not count as a leaf",async()=>{
 const f=fixture();await f.controller.joinRoom("KMP842","Ania");f.controller.startTracking();
 try{
 f.fix(25);await f.controller.sampleNow();
 assert.equal(f.controller.getVisitedLeaves().length,0);
 assert.equal(f.events[0].kind==="OBSERVATION"&&f.events[0].leafH3,null);
 f.advance(10000);f.fix(8);await f.controller.sampleNow();
 assert.deepEqual(f.controller.getVisitedLeaves(),["mock-12"]);
 assert.equal(f.controller.getSectorCoverage("mock-11").visited,1);
 f.controller.receiveCoverage("room-1",["mock-12"]);
 assert.equal(f.controller.getSectorCoverage("mock-11").visited,1);
 }finally{f.controller.destroy();}
});
test("first accurate stationary GPS fix is saved immediately without moving or waiting 10s",async()=>{
 const f=fixture();await f.controller.joinRoom("KMP842","Ania");f.controller.startTracking();
 try{f.fix(8);await new Promise<void>(resolve=>setImmediate(resolve));
 assert.equal(f.events.length,1);assert.deepEqual(f.controller.getVisitedLeaves(),["mock-12"]);
 assert.equal(f.controller.getSectorCoverage("mock-12").percent,100);
 f.advance(10000);await f.controller.sampleNow();assert.equal(f.events.length,1);
 }finally{f.controller.destroy();}
});
