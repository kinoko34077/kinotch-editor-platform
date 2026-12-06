/** Chrome real GrapesJS iframe hierarchy + model single-owner test. */
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {startViteServer} from './vite-server.mjs';
const vite=await startViteServer(5178);
let browser;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try{
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:1200,height:850}});
 const errors=[];page.on('pageerror',err=>errors.push(err.message));
 await page.goto('http://127.0.0.1:5178/tree-bind.html',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelector('#tree-bind-status')?.textContent?.startsWith('TREE_BOUND_')&&
   !document.querySelector('#tree-bind-status')?.textContent?.includes('initializing'),null,{timeout:60000});
 assert.match(await page.locator('#tree-bind-status').textContent(),/^TREE_BOUND_READY/);
 const candidates=await Promise.all(page.frames().filter(f=>f!==page.mainFrame())
   .map(async f=>({frame:f,url:f.url(),count:await f.locator('[data-tree-node-id]').count()})));
 const found=candidates.find(x=>x.count===5);
 assert(found,'Expected GrapesJS iframe with 5 nodes: '+JSON.stringify(candidates.map(x=>({url:x.url,count:x.count}))));
 const target=found.frame;
 await target.locator('[data-tree-node-id]').first().waitFor({state:'attached'});
 const item=id=>target.locator('[data-tree-node-id="'+id+'"]');
 assert.equal(await target.locator('[data-tree-node-id]').count(),5,'GrapesJS actual DOM node count');
 assert.equal(await item('card-a').locator('strong').count(),0,'Rendered text must not be parsed HTML');
 assert((await item('card-a').textContent()).includes('<strong>safe</strong>'),'literal text lost');
 // GrapesJS, not the transient iframe DOM, must own exportable text and metadata.
 const grapeshot=await page.evaluate(()=>{
   const editor=window.__treeBinding.editor;
   const cmp=editor.getWrapper().find('[data-tree-node-id="card-a"]')[0];
   return {
     text:cmp.components().at(0).components().at(0).get('content'),
     style:cmp.getStyle(),attributes:cmp.getAttributes(),
     projectJSON:JSON.stringify(editor.getProjectData()),html:editor.getHtml()
   };
 });
 assert.equal(grapeshot.text,'literal <strong>safe</strong>','text missing from GrapesJS model');
 assert.equal(grapeshot.style.padding,'4px','spacing missing from GrapesJS model');
 assert.equal(grapeshot.attributes['data-tree-origin'],'type','provenance missing from model');
 assert.equal(grapeshot.attributes['data-tree-source-id'],'card','source ID missing from model');
 assert(grapeshot.projectJSON.includes('literal <strong>safe</strong>'),'project save omits literal text');
 assert(!grapeshot.html.includes('<strong>safe</strong>'),'literal text exported as active markup');
 // Updating an existing text component must remain literal in the live frame,
 // GrapesJS model/export, and the later project reload.
 const updatedLiteral='updated </span><img src=x onerror=1> & literal';
 await page.locator('[data-tree-cmd="set-text"]').click();
 assert.match(await page.locator('#tree-bind-status').textContent(),/^TREE_BOUND_READY/);
 assert((await item('card-a').textContent()).includes(updatedLiteral),'updated literal text did not reach the live frame');
 assert.equal(await item('card-a').locator('img').count(),0,'updated literal text became active markup');
 const updatedExport=await page.evaluate(()=>{
   const editor=window.__treeBinding.editor;
   const cmp=editor.getWrapper().find('[data-tree-node-id="card-a"]')[0];
   return {text:cmp.components().at(0).components().at(0).get('content'),
     projectJSON:JSON.stringify(editor.getProjectData()),html:editor.getHtml()};
 });
 assert.equal(updatedExport.text,updatedLiteral,'updated literal text missing from GrapesJS model');
 assert(updatedExport.projectJSON.includes(updatedLiteral),'updated literal text missing from saved project');
 assert(!updatedExport.html.includes('<img src=x onerror=1>'),'updated literal text exported as active markup');
 const nestedBefore=await item('card-a').evaluate(el=>el.parentElement?.dataset?.treeNodeId);
 assert.equal(nestedBefore,'section-b','Card A should physically nest inside Section B');
 const padding=id=>item(id).evaluate(el=>parseFloat(getComputedStyle(el).paddingLeft));
 assert.equal(await padding('card-a'),4,'type default projected');
 await page.locator('[data-tree-cmd="set-parent"]').click();
 assert.equal(await padding('card-a'),18,'nearest ancestor should propagate into CSS');
 await page.locator('[data-tree-cmd="set-child"]').click();
 assert.equal(await padding('card-a'),31,'local override projected into CSS');
 await page.locator('[data-tree-cmd="set-near"]').click();
 assert.equal(await padding('card-a'),31,'local override should survive ancestor change');
 await page.locator('[data-tree-cmd="reset-child"]').click();
 assert.equal(await padding('card-a'),77,'local reset should reveal closer parent');
 assert.equal(await item('card-a').getAttribute('data-tree-source-id'),'section-b','effective source must be visible');
 await page.locator('[data-tree-cmd="move"]').click();
 assert.equal(await item('card-a').evaluate(el=>el.parentElement?.dataset?.treeNodeId),'section-a',
   'GrapesJS actual DOM parent must move with canonical document');
 assert.equal(await padding('card-a'),18,'parent move must update inherited CSS');
 await page.locator('[data-tree-cmd="undo"]').click();
 assert.equal(await item('card-a').evaluate(el=>el.parentElement?.dataset?.treeNodeId),'section-b',
   'Undo must restore actual GrapesJS nested parent');
 assert.equal(await padding('card-a'),77,'Undo must restore computed ancestor value');
 const beforeFailure=await page.evaluate(()=>window.__treeBinding.model.exportJSON());
 await page.locator('[data-tree-cmd="out-of-range"]').click();
 assert.match(await page.locator('#tree-bind-status').textContent(),/^ROLLED_BACK:/);
 assert.equal(await page.evaluate(()=>window.__treeBinding.model.exportJSON()),beforeFailure,
   'projection failure left canonical state advanced');
 assert.equal(await padding('card-a'),77,'projection failure changed visible DOM');
 const modelPadding=await page.evaluate(()=>{
   const editor=window.__treeBinding.editor;
   return editor.getWrapper().find('[data-tree-node-id="card-a"]')[0].getStyle().padding;
 });
 assert.equal(modelPadding,'77px','GrapesJS style model did not retain inherited value');
 const before=await page.evaluate(()=>window.__treeBinding.model.revision);
 await page.locator('[data-tree-cmd="invalid"]').click();
 assert.match(await page.locator('#tree-bind-status').textContent(),/^REJECTED:/);
 assert.equal(await page.evaluate(()=>window.__treeBinding.model.revision),before,'invalid move wrote to canonical state');
 assert.equal(await item('card-a').evaluate(el=>el.parentElement?.dataset?.treeNodeId),'section-b',
   'invalid move changed DOM');
 // Simulate actual project serialization/reload, not only live DOM appearance.
 await page.evaluate(async()=>{
   const editor=window.__treeBinding.editor;
   const saved=JSON.parse(JSON.stringify(editor.getProjectData()));
   await editor.loadProjectData(saved);
 });
 // loadProjectData replaces the editor canvas iframe. The previous Frame is
 // detached by design; rediscover the actual new GrapesJS rendered frame.
 let reloadFrame;
 for(let attempt=0;attempt<40&&!reloadFrame;attempt++){
   for(const frame of page.frames().filter(x=>x!==page.mainFrame())){
     const count=await frame.locator('[data-tree-node-id]').count().catch(()=>0);
     if(count===5){reloadFrame=frame;break;}
   }
   if(!reloadFrame)await pause(100);
 }
 assert(reloadFrame,'project reload did not create a new GrapesJS hierarchy');
 const reloadItem=id=>reloadFrame.locator('[data-tree-node-id="'+id+'"]');
 assert.equal(await reloadFrame.locator('[data-tree-node-id]').count(),5,'model reload lost elements');
 assert((await reloadItem('card-a').textContent()).includes(updatedLiteral),
   'model reload lost the current rendered text');
 assert.equal(await reloadItem('card-a').locator('img').count(),0,
   'project reload activated updated literal markup');
 const reloadedExport=await page.evaluate(()=>({
   projectJSON:JSON.stringify(window.__treeBinding.editor.getProjectData()),
   html:window.__treeBinding.editor.getHtml()
 }));
 assert(reloadedExport.projectJSON.includes(updatedLiteral),'reloaded project lost updated literal text');
 assert(!reloadedExport.html.includes('<img src=x onerror=1>'),
   'reloaded project exported updated literal text as active markup');
 assert.equal(await reloadItem('card-a').evaluate(el=>parseFloat(getComputedStyle(el).paddingLeft)),
   77,'model reload lost projected spacing');
 assert.equal(await reloadItem('card-a').getAttribute('data-tree-source-id'),'section-b',
   'model reload lost provenance');

 // Continued editing must project into the loaded component tree without
 // duplicating the serialized nodes or mutating detached pre-reload models.
 await page.locator('[data-tree-cmd="after-reload"]').click();
 assert.match(await page.locator('#tree-bind-status').textContent(),/^TREE_BOUND_READY/,
   'projection did not rebind after project reload');
 assert.equal(await reloadFrame.locator('[data-tree-node-id]').count(),5,
   'post-reload edit duplicated or removed GrapesJS nodes');
 assert.equal(await reloadItem('card-a').evaluate(el=>parseFloat(getComputedStyle(el).paddingLeft)),
   24,'post-reload edit did not update the loaded GrapesJS tree');
 assert.equal(await page.evaluate(()=>window.__treeBinding.model.effective('card-a','spacing').value),24,
   'post-reload edit did not commit to the canonical tree model');

 assert.deepEqual(errors,[],'uncaught browser errors');
 console.log('TREE_GRAPES_BIND_PASS '+JSON.stringify({nodes:5,depth:4,physicalParentMove:true,
   dynamicCSSInheritance:true,undo:true,unsafeHTMLInert:true}));
}finally{
 if(browser)await browser.close();
 await vite.stop();
}
