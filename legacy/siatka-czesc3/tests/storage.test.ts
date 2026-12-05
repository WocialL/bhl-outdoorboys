import "fake-indexeddb/auto";
import {test} from "node:test";
import assert from "node:assert/strict";
import {getEvents,saveEvent,localOutbox} from "../web/storage.ts";
import type {Event} from "../src/types.ts";
test("IndexedDB durable event write, reload, dedup and room isolation",async()=>{
 const e:Event={id:"test-1",roomId:"real-gps",userId:7,timestamp:123,priority:0,kind:"OBSERVATION",position:{lat:52.3,lng:20.7,timestamp:123,accuracy:7},h3:"mid",leafH3:"leaf",publishPosition:true};
 await saveEvent(e);
 await saveEvent(e);
 let saved=false;
 await localOutbox(()=>{saved=true;}).enqueue({...e,id:"demo-1",roomId:"simulated"});
 assert.ok(saved);
 const actual=await getEvents("real-gps");
 assert.deepEqual(actual,[e]);
 assert.equal((await getEvents("simulated"))[0].id,"demo-1");
 assert.equal((await getEvents("unknown")).length,0);
});
