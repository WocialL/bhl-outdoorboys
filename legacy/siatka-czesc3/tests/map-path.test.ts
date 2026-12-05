import {test} from "node:test";
import assert from "node:assert/strict";
import * as h3 from "h3-js";
import {viewportCells} from "../web/viewport-grid.ts";
import {sampleTestPath,cellsOnTestPath,distanceMeters} from "../web/test-path.ts";
import {CoverageIndex} from "../src/coverage.ts";
test("viewport contains fixed geographic H3 cells across panning and manual zoom",()=>{
 const a={south:52.31,north:52.32,west:20.77,east:20.79};
 const b={south:52.314,north:52.324,west:20.78,east:20.80};
 const target=h3.latLngToCell(52.317,20.785,11);
 const first=viewportCells(a,11),second=viewportCells(b,11);
 assert.equal(first.overflow,false);assert.equal(second.overflow,false);
 assert.ok(first.cells.includes(target));assert.ok(second.cells.includes(target));
 assert.ok(first.cells.length>100);assert.equal(new Set(first.cells).size,first.cells.length);
 const larger=viewportCells(a,10);assert.ok(larger.cells.includes(h3.cellToParent(target,10)));
 assert.equal(viewportCells({south:40,north:60,west:0,east:40},12).overflow,true);
});
test("viewport at high zoom includes containing leaf even when viewport is smaller than leaf",()=>{
 const b={south:52.318419,north:52.318421,west:20.785109,east:20.785111};
 const cell=h3.latLngToCell(52.31842,20.78511,12);
 assert.ok(viewportCells(b,12).cells.includes(cell));
});
test("drawn test route inserts intermediate positions and covers both users' union",()=>{
 const a:[number,number]=[52.31842,20.78511],b:[number,number]=[52.31892,20.78561],c:[number,number]=[52.31942,20.78611];
 const path=sampleTestPath([a,b,c]);assert.ok(path.length>10);
 assert.deepEqual(path[0],a);assert.ok(distanceMeters(path.at(-1)!,c)<0.01);
 for(let i=1;i<path.length;i++)assert.ok(distanceMeters(path[i-1],path[i])<6.1);
 const ca=cellsOnTestPath([a,b]),cb=cellsOnTestPath([b,c]),union=new Set([...ca,...cb]);
 assert.ok(union.size>ca.size&&union.size>cb.size);
 const index=new CoverageIndex(h3);index.merge(ca);index.merge(cb);assert.equal(index.snapshot().length,union.size);
 assert.throws(()=>sampleTestPath([a]));assert.throws(()=>sampleTestPath([a,[53,21]]));
});
