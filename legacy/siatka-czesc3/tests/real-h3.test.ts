import {test} from "node:test";
import assert from "node:assert/strict";
import * as h3 from "h3-js";
import {CoverageIndex} from "../src/coverage.ts";
test("actual H3 logical hierarchy: 49 leaves, union and aggregate",()=>{
 const leaf=h3.latLngToCell(52.31842,20.78511,12), root=h3.cellToParent(leaf,10), middle=h3.cellToParent(leaf,11);
 const index=new CoverageIndex(h3), leaves=h3.cellToChildren(root,12);
 assert.equal(leaves.length,49);
 index.visit(leaf);index.visit(leaf);
 assert.equal(index.get(middle).visited,1);
 assert.equal(index.get(middle).total,7);
 assert.equal(index.get(root).visited,1);
 index.merge(leaves);assert.equal(index.get(root).percent,100);
 assert.equal(index.get(root).color,"#000000");
 assert.ok(h3.cellToBoundary(leaf).length>=6);
});
