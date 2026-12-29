import test from 'node:test';
import assert from 'node:assert/strict';
import {createLayoutModel} from '../src/layout-model.mjs';
const geom={x:1,y:2,width:30,height:40};
const seed=[{id:'block-a',label:'A',geometry:geom},{id:'block-b',label:'B',geometry:geom}];
test('missing identical reorder target is invalid while valid self reorder preserves redo',()=>{
 const m=createLayoutModel(seed);m.reorder('block-b','block-a');m.undo();const before=m.exportJSON();
 assert.throws(()=>m.reorder('missing','missing'),/unknown/);
 assert.equal(m.reorder('block-a','block-a'),false);
 assert.equal(m.exportJSON(),before);assert.equal(m.redo(),true);
 assert.deepEqual(m.elements.map(e=>e.id),['block-b','block-a']);
});
