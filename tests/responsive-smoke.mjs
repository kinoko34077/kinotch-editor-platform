// Simulated touch/viewport proof in desktop Chrome. NOT physical iPhone Safari.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {startViteServer} from './vite-server.mjs';

const port=5176,origin='http://127.0.0.1:'+port+'/';
const vite=await startViteServer(port);
function within(promise,ms,phase){
  let timer;
  return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Mobile viewport timeout: '+phase)),ms);})])
    .finally(()=>clearTimeout(timer));
}

let browser;
try{
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const widths=[320,375,390,430,768];
  const measured=[];
  for(const width of widths){
    console.log('M0_MOBILE_WIDTH_START '+width);
    const ctx=await browser.newContext({viewport:{width,height:850},deviceScaleFactor:2,
      hasTouch:true,isMobile:true});
    try{
      const page=await ctx.newPage();
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.setDefaultTimeout(10000);
      await within(page.goto(origin,{waitUntil:'domcontentloaded',timeout:15000}),18000,'navigate '+width);
      await within(page.waitForFunction(()=>document.querySelector('#status')?.textContent?.includes('M0実験画面'),
        null,{timeout:12000}),15000,'editor-load '+width);
      const rect=await page.evaluate(()=>{
        const canvas=document.querySelector('#canvas'),sidebar=document.querySelector('aside');
        const r=el=>{const x=el.getBoundingClientRect();return {width:x.width,height:x.height,left:x.left,right:x.right}};
        return {viewport:innerWidth,docScrollWidth:document.documentElement.scrollWidth,
          canvas:r(canvas),sidebar:r(sidebar),main:r(document.querySelector('main'))};
      });
      assert.equal(rect.viewport,width,'mobile simulated viewport width must be exact');
      assert(rect.docScrollWidth<=width+2,
        'Horizontal overflow at '+width+' px: '+JSON.stringify(rect));
      assert(rect.canvas.width>0&&rect.canvas.height>=300,'canvas unusable '+width+': '+JSON.stringify(rect));
      assert(rect.sidebar.width>0,'layer navigator collapsed at '+width);
      for(const key of ['main','canvas','sidebar']){
        assert(rect[key].left>=-1&&rect[key].right<=width+1,
          key+' extends outside simulated viewport at '+width+': '+JSON.stringify(rect));
      }
      assert.equal(await page.locator('#layers [data-select-id]').count(),3);
      // Playwright tap dispatches actual Chrome touch input, unlike click() in
      // a hasTouch-enabled context. Record pointerType to distinguish them.
      await page.evaluate(()=>{
        document.querySelector('#layers').addEventListener('pointerdown',ev=>{
          document.querySelector('#layers').dataset.lastInputType=ev.pointerType;
        },{capture:true});
      });
      await within(page.locator('#layers [data-select-id="block-a"]').tap(),10000,'touch-tap '+width);
      assert.equal(await page.locator('#layers').getAttribute('data-last-input-type'),'touch',
        'Chrome tap did not produce touch pointer type at '+width);
      assert.equal(await page.locator('#canvas').getAttribute('data-selected-ids'),'block-a',
        'real Chrome touch tap failed selection at '+width);
      if(width===390){
        // Chrome CDP touch swipe over layer text must not accidentally edit the
        // document, while a dnd-kit drag HANDLE remains a separate gesture.
        await page.getByRole('button',{name:'JSONを表示'}).click();
        const beforeTouch=JSON.parse(await page.locator('#dump').textContent());
        const box=await page.locator('#layers [data-select-id="block-a"]').boundingBox();
        assert(box,'layer tap target has no box');
        const x=box.x+box.width/2,y=box.y+box.height/2;
        const cdp=await ctx.newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
        for(let i=1;i<=6;i++){
          await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-i*18}]});
        }
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await cdp.detach();
        await page.getByRole('button',{name:'JSONを表示'}).click();
        const afterTouch=JSON.parse(await page.locator('#dump').textContent());
        assert.deepEqual(afterTouch.elements,beforeTouch.elements,
          'Touch swipe over layer label changed model data');
        assert.equal(afterTouch.revision,beforeTouch.revision,
          'Touch swipe accidentally committed an edit revision');

        // Exercise the distinct dnd-kit reorder handle with real Chrome touch
        // input; the label swipe above only proves that scrolling gestures do
        // not accidentally edit the document.
        await page.evaluate(()=>{
          window.__dndPointerCancels=0;
          document.addEventListener('pointercancel',()=>window.__dndPointerCancels++,{capture:true});
          document.querySelector('#layers').addEventListener('pointerdown',ev=>{
            if(ev.target.closest('li[data-id="block-c"] > button'))
              ev.currentTarget.dataset.lastReorderPointerType=ev.pointerType;
          },{capture:true});
        });
        await page.getByRole('button',{name:'JSONを表示'}).click();
        const beforeReorder=JSON.parse(await page.locator('#dump').textContent());
        const beforeLayerOrder=await page.locator('#layers > li').evaluateAll(items=>items.map(item=>item.dataset.id));
        const beforeCanvasOrder=await page.frameLocator('#canvas iframe').locator('[data-spike-id]')
          .evaluateAll(items=>items.map(item=>item.getAttribute('data-spike-id')));
        const handle=await page.locator('#layers > li[data-id="block-c"] > button').first().boundingBox();
        const target=await page.locator('#layers > li[data-id="block-a"] [data-select-id="block-a"]').boundingBox();
        assert(handle&&target,'touch reorder source handle or target is not visible');
        const start={x:handle.x+handle.width/2,y:handle.y+handle.height/2};
        const end={x:target.x+target.width/2,y:target.y+target.height/2};
        await page.evaluate(()=>{
          window.__dndPointerTrace=[];
          for(const type of ['pointerdown','pointermove','pointerup','pointercancel']){
            document.addEventListener(type,event=>{
              const item=event.target?.closest?.('#layers li[data-id]');
              window.__dndPointerTrace.push({type,pointerType:event.pointerType,pointerId:event.pointerId,
                buttons:event.buttons,x:event.clientX,y:event.clientY,item:item?.dataset.id||null});
            },true);
          }
        });
        const drag=await ctx.newCDPSession(page);
        try{
          await drag.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...start,id:1}]});
          // Wait for the configured dnd-kit accessibility state to confirm
          // activation; a fixed sleep can be too short on a loaded CI runner.
          await page.waitForFunction(()=>[...document.querySelectorAll('#layers .layer-drag-handle')]
            .some(handle=>handle.getAttribute('aria-pressed')==='true'),null,{timeout:5000});
          for(let step=1;step<=8;step++){
            await drag.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{
              x:start.x+(end.x-start.x)*step/8,y:start.y+(end.y-start.y)*step/8,id:1
            }]});
            await new Promise(resolve=>setTimeout(resolve,25));
          }
          await drag.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        }finally{await drag.detach();}
        const expectedOrder=['block-c','block-a','block-b'];
        try{
          await within(page.waitForFunction(expected=>{
            const status=document.querySelector('#status')?.textContent||'';
            const order=[...document.querySelectorAll('#layers > li')].map(item=>item.dataset.id);
            return status.includes('dnd-kit:')&&order.length===expected.length&&
              order.every((id,index)=>id===expected[index]);
          },expectedOrder,{timeout:8000}),9000,'touch-reorder-settled');
        }catch(error){
          const diagnostic=await page.evaluate(()=>({
            status:document.querySelector('#status')?.textContent||'',
            order:[...document.querySelectorAll('#layers > li')].map(item=>item.dataset.id),
            pressed:[...document.querySelectorAll('#layers .layer-drag-handle')].map(handle=>handle.getAttribute('aria-pressed')),
            liveRegions:[...document.querySelectorAll('[aria-live]')].map(region=>region.textContent),
            pointerCancels:window.__dndPointerCancels,
            pointerTrace:window.__dndPointerTrace,
            activeElement:document.activeElement?.outerHTML?.slice(0,300)||null
          }));
          throw new Error(error.message+'; touch-reorder-diagnostic='+JSON.stringify(diagnostic));
        }
        assert.equal(await page.locator('#layers').getAttribute('data-last-reorder-pointer-type'),'touch',
          'reorder handle did not receive a real Chrome touch pointer');
        assert.equal(await page.evaluate(()=>window.__dndPointerCancels),0,
          'browser canceled the deliberate handle drag');
        await page.getByRole('button',{name:'JSONを表示'}).click();
        const afterReorder=JSON.parse(await page.locator('#dump').textContent());
        assert.deepEqual(afterReorder.elements.map(item=>item.id),expectedOrder,
          'touch reorder did not update the canonical layout model');
        assert.equal(afterReorder.revision,beforeReorder.revision+1,
          'touch reorder must commit one model revision');
        assert.deepEqual(await page.locator('#layers > li').evaluateAll(items=>items.map(item=>item.dataset.id)),
          expectedOrder,'touch reorder did not update layer order');
        assert.deepEqual(await page.frameLocator('#canvas iframe').locator('[data-spike-id]')
          .evaluateAll(items=>items.map(item=>item.getAttribute('data-spike-id'))),expectedOrder,
        'touch reorder did not update GrapesJS component order');

        await page.locator('#undo').click();
        await page.getByRole('button',{name:'JSONを表示'}).click();
        const afterUndo=JSON.parse(await page.locator('#dump').textContent());
        assert.deepEqual(afterUndo.elements.map(item=>item.id),beforeReorder.elements.map(item=>item.id),
          'Undo after touch reorder did not restore canonical order');
        assert.equal(afterUndo.revision,beforeReorder.revision+2,
          'Undo after touch reorder must commit one new revision');
        assert.deepEqual(await page.locator('#layers > li').evaluateAll(items=>items.map(item=>item.dataset.id)),
          beforeLayerOrder,'Undo after touch reorder did not restore layer order');
        assert.deepEqual(await page.frameLocator('#canvas iframe').locator('[data-spike-id]')
          .evaluateAll(items=>items.map(item=>item.getAttribute('data-spike-id'))),beforeCanvasOrder,
        'Undo after touch reorder did not restore GrapesJS component order');
      }
      assert.deepEqual(errors,[],'runtime exceptions on simulated mobile '+width+': '+errors.join('; '));
      measured.push({width,scrollWidth:rect.docScrollWidth,canvasWidth:Math.round(rect.canvas.width),
        sidebarWidth:Math.round(rect.sidebar.width)});
      console.log('M0_MOBILE_WIDTH_PASS '+width+' '+JSON.stringify(rect));
    }finally{await within(ctx.close(),15000,'context-close '+width);}
  }
  console.log('M0_MOBILE_VIEWPORT_CHROME_SIMULATION_PASS '+JSON.stringify(measured));
}finally{
  if(browser)await within(browser.close(),15000,'browser-close');
  await vite.stop();
}
