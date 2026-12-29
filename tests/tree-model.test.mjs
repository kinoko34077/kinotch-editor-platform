import test from 'node:test';
import assert from 'node:assert/strict';
import {createTreeModel,parseTreeSnapshotJSON} from '../src/tree-model.mjs';
const registry={
  rootTypes:['page'],
  allowMultipleRoots:false,
  types:{
    page:{allowedChildren:['section'],defaults:{}},
    section:{allowedChildren:['section','card'],defaults:{spacing:12}},
    card:{allowedChildren:[],defaults:{spacing:4}}
  },
  properties:{
    spacing:{type:'number',inheritable:true},
    emphasis:{type:'boolean',inheritable:false}
  },
  globalDefaults:{spacing:0,emphasis:false}
};
const node=(id,typeId,parentId,layerName=id)=>({
  id,typeId,parentId,componentLabel:typeId,layerName,renderedText:layerName,local:{}
});
const fixture=[
  node('root','page',null),
  node('section-a','section','root','duplicate'),
  node('section-b','section','section-a','duplicate'),
  node('card-a','card','section-b','duplicate'),
  node('card-b','card','section-a','duplicate')
];
test('stable ID and component alias, layer name, rendered text remain separate',()=>{
  const m=createTreeModel(fixture,registry);
  m.rename('card-a','layerName','new layer');
  m.rename('card-a','componentLabel','unique alias');
  m.rename('card-a','renderedText','visible literal <strong>tag</strong>');
  assert.equal(m.getNode('card-a').id,'card-a');
  assert.equal(m.getNode('card-b').layerName,'duplicate');
  assert.equal(m.getNode('card-a').componentLabel,'unique alias');
  assert.equal(m.getNode('card-a').renderedText,'visible literal <strong>tag</strong>');
  m.undo();assert.equal(m.getNode('card-a').renderedText,'duplicate');
  m.redo();assert.equal(m.getNode('card-a').renderedText,'visible literal <strong>tag</strong>');
});
test('nearest inherited ancestor, override and reset track provenance at 4 levels',()=>{
  const m=createTreeModel(fixture,registry);
  assert.deepEqual(m.effective('card-a','spacing'),{value:4,origin:'type',sourceId:'card'});
  m.setOverride('section-a','spacing',18);
  assert.deepEqual(m.effective('card-a','spacing'),{value:18,origin:'ancestor',sourceId:'section-a'});
  m.setOverride('section-b','spacing',24);
  assert.equal(m.effective('card-a','spacing').sourceId,'section-b');
  m.setOverride('card-a','spacing',32);
  m.setOverride('section-b','spacing',40);
  assert.deepEqual(m.effective('card-a','spacing'),{value:32,origin:'local',sourceId:'card-a'});
  m.resetOverride('card-a','spacing');
  assert.deepEqual(m.effective('card-a','spacing'),{value:40,origin:'ancestor',sourceId:'section-b'});
  m.undo();assert.equal(m.effective('card-a','spacing').value,32);
  m.redo();assert.equal(m.effective('card-a','spacing').value,40);
  assert.deepEqual(m.effective('card-a','emphasis'),{value:false,origin:'global',sourceId:null});
});
test('valid container move changes inheritance dynamically, invalid cycles/parent reject without revision',()=>{
  const m=createTreeModel(fixture,registry);
  m.setOverride('section-a','spacing',18);
  m.setOverride('section-b','spacing',25);
  m.move('card-a','section-a','card-b');
  assert.equal(m.getNode('card-a').parentId,'section-a');
  assert.deepEqual(m.children('section-a').map(n=>n.id),['section-b','card-a','card-b']);
  assert.deepEqual(m.effective('card-a','spacing'),{value:18,origin:'ancestor',sourceId:'section-a'});
  const last=m.revision,save=m.nodes;
  assert.throws(()=>m.move('section-a','section-b'),/tree cycle/);
  assert.throws(()=>m.move('section-a','card-a'),/invalid drop container/);
  assert.throws(()=>m.move('card-a','section-b','card-b'),/invalid insertion sibling/);
  assert.equal(m.revision,last);
  assert.deepEqual(m.nodes,save);
  m.undo();assert.equal(m.getNode('card-a').parentId,'section-b');
});
test('strict snapshot roundtrip and reject duplicate, script-field or corrupt hierarchy',()=>{
  const m=createTreeModel(fixture,registry);
  m.setOverride('section-a','spacing',18);
  m.move('card-a','section-a','card-b');
  const doc=parseTreeSnapshotJSON(m.exportJSON(),registry);
  const restored=createTreeModel(doc.nodes,registry);
  assert.deepEqual(restored.nodes,m.nodes);
  assert.deepEqual(restored.effective('card-a','spacing'),m.effective('card-a','spacing'));
  const bad=JSON.parse(m.exportJSON());
  bad.html='<img src=x onerror=alert(1)>';
  assert.throws(()=>parseTreeSnapshotJSON(JSON.stringify(bad),registry),/snapshot/);
  delete bad.html;
  bad.nodes[0].local.spacing=Infinity;
  assert.throws(()=>parseTreeSnapshotJSON(JSON.stringify(bad),registry),/incompatible/);
  bad.nodes[0].local={};
  bad.nodes[4].id=bad.nodes[3].id;
  assert.throws(()=>parseTreeSnapshotJSON(JSON.stringify(bad),registry),/invalid tree node/);
  const invalid=structuredClone(fixture);
  invalid[1].parentId='section-b';
  assert.throws(()=>createTreeModel(invalid,registry),/tree cycle/);
});


test('root policy prohibits orphan/card roots, multiple roots and unnest-to-root',()=>{
  const m=createTreeModel(fixture,registry);
  const rev=m.revision;
  assert.throws(()=>m.move('card-a',null),/invalid root move/);
  const cardRoot=structuredClone(fixture);cardRoot[3].parentId=null;
  assert.throws(()=>createTreeModel(cardRoot,registry),/invalid document roots/);
  const secondPage=[...structuredClone(fixture),node('other-root','page',null)];
  assert.throws(()=>createTreeModel(secondPage,registry),/invalid document roots/);
  assert.equal(m.revision,rev);
});
test('caller registry mutation cannot alter existing inheritance or container policy',()=>{
  const supplied=structuredClone(registry);
  const m=createTreeModel(fixture,supplied);
  supplied.globalDefaults.emphasis=true;
  supplied.types.section.allowedChildren.push('page');
  supplied.types.section.defaults.spacing=999;
  delete supplied.types.card;
  assert.deepEqual(m.effective('card-a','emphasis'),{value:false,origin:'global',sourceId:null});
  assert.equal(m.effective('card-a','spacing').value,4);
  assert.throws(()=>m.move('root','section-b'),/invalid drop container/);
  assert.deepEqual(m.getNode('card-a'),fixture[3]);
});
test('invalid property name, numeric value, real sibling reorder, and total source length',()=>{
  const m=createTreeModel(fixture,registry);
  assert.throws(()=>m.effective('card-a','constructor'),/unsupported field/);
  assert.throws(()=>m.setOverride('card-a','spacing',Infinity),/incompatible property/);
  assert.throws(()=>m.setOverride('card-a','spacing',NaN),/incompatible property/);
  assert.deepEqual(m.children('section-a').map(n=>n.id),['section-b','card-b']);
  m.move('card-b','section-a','section-b');
  assert.deepEqual(m.children('section-a').map(n=>n.id),['card-b','section-b']);
  m.undo();
  assert.deepEqual(m.children('section-a').map(n=>n.id),['section-b','card-b']);
  const huge=structuredClone(fixture);
  for(let i=0;i<150;i++)huge.push(node('bulk-'+String(i),'card','section-a'));
  for(const n of huge)n.renderedText='x'.repeat(18000);
  assert.throws(()=>createTreeModel(huge,registry),/too large/);
});

test('projection failure restores canonical revision and Undo/Redo history',()=>{
  const m=createTreeModel(fixture,registry);
  m.setOverride('section-a','spacing',18);
  const baseline=m.exportJSON(),rev=m.revision;
  let projectionCalls=0;
  assert.throws(()=>m.transact(
    ()=>m.setOverride('section-a','spacing',9999),
    ()=>{
      projectionCalls++;
      if(m.effective('section-a','spacing').value>500)throw new RangeError('projection display range');
    }
  ),error=>error.projectionRollback===true);
  assert.equal(projectionCalls,2,'failed projection and recovered projection must both run');
  assert.equal(m.exportJSON(),baseline,'rejected projection changed canonical snapshot');
  assert.equal(m.revision,rev,'failed projection advanced model revision');
  assert.equal(m.effective('card-a','spacing').value,18);
  m.undo();
  assert.equal(m.effective('card-a','spacing').value,4,'rollback damaged prior undo');
  m.redo();
  assert.equal(m.effective('card-a','spacing').value,18,'rollback damaged prior redo');
  assert.throws(()=>m.transact(()=>m.move('section-a','card-a'),()=>{}),/invalid drop container/);
  assert.equal(m.effective('card-a','spacing').value,18,'invalid model mutation changed state');
  const current=m.exportJSON();
  assert.throws(()=>m.transact(()=>{
    m.setOverride('card-a','spacing',32);
    m.move('section-a','card-a'); // invalid after the first valid edit
  },()=>{}),/invalid drop container/);
  assert.equal(m.exportJSON(),current,'multi-step rejected mutation partially committed');

});

test('failed view recovery is distinguished from a rolled-back successful view',()=>{
  const m=createTreeModel(fixture,registry);
  const snapshot=m.exportJSON();
  assert.throws(()=>m.transact(
    ()=>m.setOverride('section-a','spacing',18),
    ()=>{throw new Error('synthetic view outage');}
  ),error=>error.recoveryFailed===true);
  assert.equal(m.exportJSON(),snapshot,'model is not restored on a view recovery failure');
});


test('committed history and current indexes stay isolated across edits, undo, redo and rollback',()=>{
  const input=structuredClone(fixture);
  const m=createTreeModel(input,registry);
  input[1].local.spacing=999;
  input[3].parentId='root';
  const mutateReads=()=>{
    m.nodes[1].local.spacing=999;
    m.getNode('card-a').parentId='root';
    const children=m.children('section-a');
    children[0].local.spacing=999;
    children.reverse();
  };
  const original=m.nodes;
  mutateReads();
  assert.deepEqual(m.nodes,original);
  m.setOverride('section-a','spacing',18);
  m.move('card-a','section-a','card-b');
  const committed=m.nodes;
  mutateReads();
  assert.deepEqual(m.children('section-a').map(n=>n.id),['section-b','card-a','card-b']);
  assert.deepEqual(m.effective('card-a','spacing'),{value:18,origin:'ancestor',sourceId:'section-a'});
  assert.equal(m.undo(),true);
  assert.equal(m.getNode('card-a').parentId,'section-b');
  assert.deepEqual(m.children('section-b').map(n=>n.id),['card-a']);
  const before=m.exportJSON();
  assert.throws(()=>m.transact(()=>{
    m.redo();
    m.setOverride('section-a','spacing',31);
  },()=>{if(m.effective('card-a','spacing').value===31)throw Error('projection');}),
  e=>e.projectionRollback===true);
  assert.equal(m.exportJSON(),before);
  assert.equal(m.getNode('card-a').parentId,'section-b');
  assert.deepEqual(m.children('section-b').map(n=>n.id),['card-a']);
  assert.equal(m.redo(),true);
  assert.deepEqual(m.nodes,committed);
  mutateReads();
  assert.deepEqual(m.nodes,committed);
  assert.equal(m.undo(),true);
  assert.equal(m.undo(),true);
  assert.deepEqual(m.nodes,original);
  assert.deepEqual(m.children('missing'),[]);
});

test('history retains only 50 edits and resets redo after a new edit',()=>{
  const m=createTreeModel(fixture,registry);
  for(let i=1;i<=55;i++)assert.equal(m.setOverride('section-a','spacing',i),true);
  for(let i=0;i<50;i++)assert.equal(m.undo(),true);
  assert.equal(m.undo(),false);
  assert.equal(m.effective('card-a','spacing').value,5);
  assert.equal(m.redo(),true);
  assert.equal(m.effective('card-a','spacing').value,6);
  m.rename('card-a','layerName','new branch');
  assert.equal(m.redo(),false);
});

test('3000-node generated tree lookup and child order match independent linear reference',()=>{
  const nodes=[node('root','page',null),node('section-a','section','root'),node('section-b','section','section-a')];
  nodes[1].local.spacing=18;
  nodes[2].local.spacing=24;
  for(let i=0;i<2997;i++){
    const card=node('card-'+i,'card',i%2?'section-a':'section-b');
    if(i%7===0)card.local.spacing=i;
    nodes.push(card);
  }
  const m=createTreeModel(nodes,registry);
  const check=()=>{
    const snap=m.nodes;
    for(const row of snap){
      const parents=snap.filter(x=>x.parentId===row.id);
      assert.deepEqual(m.children(row.id),parents);
      assert.deepEqual(m.getNode(row.id),row);
      let p=row,expected;
      while(p){
        if(Object.hasOwn(p.local,'spacing')){
          expected={value:p.local.spacing,origin:p===row?'local':'ancestor',sourceId:p.id};
          break;
        }
        p=snap.find(x=>x.id===p.parentId);
      }
      expected??=Object.hasOwn(registry.types[row.typeId].defaults,'spacing')?
        {value:registry.types[row.typeId].defaults.spacing,origin:'type',sourceId:row.typeId}:
        {value:0,origin:'global',sourceId:null};
      assert.deepEqual(m.effective(row.id,'spacing'),expected);
    }
  };
  check();
  m.move('card-0','section-a','card-1');check();
  m.undo();check();
  m.redo();check();
});


test('same-parent no-op reorder does not change serialized snapshot or Undo history',()=>{
  const m=createTreeModel(fixture,registry);
  m.setOverride('card-a','spacing',9);
  const baseline=m.exportJSON(),revision=m.revision;
  assert.equal(m.move('card-a','section-b'),false);
  assert.equal(m.move('section-b','section-a','card-b'),false);
  assert.equal(m.exportJSON(),baseline);
  assert.equal(m.revision,revision);
  assert.equal(m.undo(),true);
  assert.equal(m.effective('card-a','spacing').value,4);
});

test('multiple roots reorder to end, then identical end move is a no-op',()=>{
  const roots=structuredClone(registry);
  roots.allowMultipleRoots=true;
  const m=createTreeModel([...structuredClone(fixture),node('other-root','page',null)],roots);
  assert.equal(m.move('root',null),true);
  assert.deepEqual(m.children(null).map(n=>n.id),['other-root','root']);
  const baseline=m.exportJSON(),revision=m.revision;
  assert.equal(m.move('root',null),false);
  assert.equal(m.exportJSON(),baseline);
  assert.equal(m.revision,revision);
  assert.equal(m.undo(),true);
  assert.deepEqual(m.children(null).map(n=>n.id),['root','other-root']);
});

test('no-op reorder after undo preserves redo and root self-before remains invalid',()=>{
  const m=createTreeModel(fixture,registry);
  m.setOverride('card-a','spacing',9);
  assert.equal(m.undo(),true);
  const baseline=m.exportJSON(),revision=m.revision;
  assert.equal(m.move('card-a','section-b'),false);
  assert.throws(()=>m.move('root',null,'root'),/invalid insertion sibling/);
  assert.equal(m.exportJSON(),baseline);
  assert.equal(m.revision,revision);
  assert.equal(m.redo(),true);
  assert.equal(m.effective('card-a','spacing').value,9);
});
