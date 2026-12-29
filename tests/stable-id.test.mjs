import test from 'node:test';
import assert from 'node:assert/strict';
import {createLayoutModel,parseLayoutSnapshotJSON} from '../src/layout-model.mjs';
const geom={x:0,y:0,width:10,height:10};
test('constructor rejects missing and non-string stable IDs, matching snapshot contract',()=>{
 for(const id of [undefined,null,new String('block-a')]) {
   assert.throws(()=>createLayoutModel([{id,label:'A',geometry:geom}]),/invalid or duplicate stable id/);
 }
 const model=createLayoutModel([{id:'block-a',label:'A',geometry:geom}]);
 assert.deepEqual(parseLayoutSnapshotJSON(model.exportJSON()).elements,model.elements);
});
