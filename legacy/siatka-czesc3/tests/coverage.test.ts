import {test} from "node:test";
import assert from "node:assert/strict";
import {CoverageIndex,coverageColor,displayCoverage} from "../src/coverage.ts";
// Hierarchia logiczna demonstracyjna: L, L/0..6, L/0/0..6.
const grid={
  getResolution:(c:string)=>9+c.split("/").length,
  isValidCell:(c:string)=>/^L(?:\/[0-6]){0,2}$/.test(c),
  cellToParent:(c:string,r:number)=>c.split("/").slice(0,r-9).join("/"),
  cellToChildrenSize:(c:string,r:number)=>7**(r-(9+c.split("/").length))
};
test("three levels, dedup and percentage",()=>{
  const c=new CoverageIndex(grid);
  assert.equal(c.get("L").percent,0);
  c.merge(["L/0/0","L/0/1","L/0/2","L/0/0"]);
  assert.equal(c.get("L/0/0").percent,100);
  assert.equal(c.get("L/0").visited,3);
  assert.equal(c.get("L/0").percent,100*3/7);
  assert.equal(c.get("L").percent,100*3/49);
  assert.equal(c.get("L/1").percent,0);
});
test("full parent and snapshot merging",()=>{
  const a=new CoverageIndex(grid),b=new CoverageIndex(grid);
  for(let i=0;i<7;i++)for(let j=0;j<7;j++)(i<3?a:b).visit(`L/${i}/${j}`);
  a.merge(b.snapshot());b.merge(a.snapshot());
  assert.equal(a.get("L").percent,100);
  assert.deepEqual(a.snapshot(),b.snapshot());
  assert.equal(a.get("L").color,"#000000");
});
test("gradient, endpoints and manual states",()=>{
  assert.equal(coverageColor(0),"#75f520");
  assert.equal(coverageColor(25),"#196935");
  assert.equal(coverageColor(60),"#f59e0b");
  assert.equal(coverageColor(100),"#000000");
  assert.notEqual(coverageColor(10),coverageColor(11));
  const c=new CoverageIndex(grid);
  assert.equal(displayCoverage(c.get("L"),"CONFIRMED").displayPercent,100);
  assert.equal(c.get("L").percent,0);
  assert.equal(displayCoverage(c.get("L"),"INACCESSIBLE").displayPercent,null);
});
test("invalid or coarse cell does not change coverage",()=>{
  const c=new CoverageIndex(grid);
  assert.equal(c.visit("L/1"),false);
  assert.equal(c.visit("bad"),false);
  assert.equal(c.get("L").visited,0);
});
