import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {cp} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

async function exerciseCapture(call,evaluate){
  let imageLoads=0;
  const server=createServer((req,res)=>{
    if(req.method==='POST' && req.url==='/slow'){
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.write(': waiting\n\n');
      setTimeout(()=>res.end('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n'),65000);
      return;
    }
    if(req.url==='/worksheet.png'){
      imageLoads++;
      assert.equal(req.headers.cookie,undefined);
      assert.equal(req.headers.referer,undefined);
      res.writeHead(200,{'Content-Type':'image/png'});
      res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'));
      return;
    }
    res.setHeader('Set-Cookie','fixture=test; Path=/');
    res.setHeader('Content-Type','text/html');
    res.end('<!doctype html><style>body{margin:0;height:250vh;background:linear-gradient(red 40%,lime 40% 80%,blue 80%)}</style><body>Top<div style="height:210vh"></div>Bottom question <canvas></canvas> Options <img width="340" height="330" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E" data-src="/worksheet.png" alt="worksheet"><script>scrollTo(0,87);setTimeout(()=>{window.moves=0;addEventListener("scroll",()=>moves++)},350)</script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/';
  const {targetId}=await call('Target.createTarget',{url});
  try {
    const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
    await delay(1200);
    assert.equal((await call('Runtime.evaluate',{expression:"location.href+' '+!!document.getElementById('__pr_root__')"},sessionId)).result.value,url+' true');
    const result=await evaluate(`(async()=>{
      const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
      const response=await chrome.tabs.sendMessage(tab.id,{type:'_ra',visuals:true},{frameId:0});
      return [response.content,!!response.image,typeof NagaSaiShared.pageSections];
    })()`);
    assert.deepEqual(result,['Top Bottom question [Image 1] Options [Image 2] worksheet',true,'function']);
    assert.equal(imageLoads,1);
    assert.equal((await call('Runtime.evaluate',{expression:'window.moves'},sessionId)).result.value,0);
    assert.equal((await call('Runtime.evaluate',{expression:'scrollY'},sessionId)).result.value,87);
    const message=await evaluate(`NagaSaiShared.streamReply({provider:'test_invalid',model:'fixture',messages:[]},new AbortController().signal,()=>{}).catch(e=>e.message)`);
    assert.match(message,/provider/i);
    const previous=await evaluate("chrome.storage.local.get('deviceKeys')");
    try {
      await evaluate("chrome.storage.local.set({deviceKeys:{customUrl:'"+url+"slow'}})");
      await evaluate("window.slowResult='';NagaSaiShared.streamReply({provider:'custom',model:'fixture',messages:[{role:'user',content:'test',image:'data:image/png;base64,AA=='}]},new AbortController().signal,()=>{}).then(r=>window.slowResult=r,e=>window.slowResult=e.message);true");
      for(let i=0;i<78 && !await evaluate('window.slowResult');i++)await delay(1000);
      assert.equal(await evaluate('window.slowResult'),'OK');
      console.log('65-second quiet image stream survived in Chrome');
    }finally{
      await evaluate(previous.deviceKeys?'chrome.storage.local.set('+JSON.stringify(previous)+')':"chrome.storage.local.remove('deviceKeys')");
    }
    console.log('Chrome worker handshake, offscreen image and zero scroll events passed');
  } finally {
    await call('Target.closeTarget',{targetId});
    server.close();
  }
}

// Only use disposable profiles created by browser.mjs, with external DNS disabled.
export async function testUpgrade(call,path,next){
  const {id}=await call('Extensions.loadUnpacked',{path});
  const url='chrome-extension://'+id+'/sidepanel.html';
  async function open(){
    const {targetId}=await call('Target.createTarget',{url});
    const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
    await delay(800);
    return async expression=>{
      const response=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);
      if(response.exceptionDetails)throw Error(response.exceptionDetails.exception?.description||'Evaluation failed');
      return response.result.value;
    };
  }
  const old=await open();
  assert.equal(await old('chrome.runtime.getManifest().version'),'1.0.1');
  const keys={google:'AIza-fake-one,AIza-fake-two',groq:'gsk_test_only',openai:'sk-test-only',anthropic:'sk-ant-test-only',openrouter:'sk-or-fake',nvidia:'nvapi-demo',customUrl:'http://localhost:1',customModel:'test',customKey:'local-test'};
  const settings={_c1:[{role:'user',content:'Upgrade 🌏',attachmentName:'sample.pdf'},{role:'assistant',content:'Old reply'}],_c2:'sidepanel',_c3:true,_c4:'groq',_c5:'openai/gpt-oss-20b'};
  const send=(type,payload)=>'chrome.runtime.sendMessage('+JSON.stringify({type,payload})+')';
  assert.equal((await old(send('_r5',keys))).success,true);
  await old("localStorage.setItem('_xt','light'); chrome.storage.local.set("+JSON.stringify(settings)+")");
  assert.deepEqual(await old("chrome.storage.sync.get('_s4')"),{_s4:keys});
  console.log('1.0.1 storage seeded');
  await cp(next,path,{recursive:true,force:true});
  assert.equal((await call('Extensions.loadUnpacked',{path})).id,id);
  await delay(1200);
  for(let pass=0;pass<2;pass++){
    const evaluate=await open();
    assert.equal(await evaluate('chrome.runtime.getManifest().version'),'1.1.4');
    for(let i=0;i<50;i++){
      if(await evaluate("document.querySelector('#nagasai-model-select')?.value"))break;
      await delay(100);
    }
    assert.equal(await evaluate("document.querySelector('#nagasai-model-select').value"),settings._c5);
    assert.equal(await evaluate("document.querySelector('#nagasai-root').classList.contains('ns-light-theme')"),true);
    assert.equal((await evaluate(send('_r4'))).syncKeys,true);
    await evaluate("document.querySelector('[data-history]').click()");
    await delay(200);
    assert.ok(await evaluate("document.querySelector('.ns-drawer').innerText.includes('Earlier conversations')"));
    await evaluate("Array.from(document.querySelectorAll('.ns-drawer button')).find(b=>b.textContent==='Earlier conversations').click()");
    await delay(200);
    assert.ok(await evaluate("document.querySelector('#nagasai-messages').innerText.includes('Old reply')"));
    assert.deepEqual(await evaluate('chrome.storage.local.get('+JSON.stringify(Object.keys(settings))+')'),settings);
    assert.deepEqual(await evaluate("chrome.storage.sync.get('_s4')"),{_s4:keys});
    console.log('1.1.4 upgrade pass',pass+1);
    if(!pass){
      assert.equal((await call('Extensions.loadUnpacked',{path})).id,id);
      await delay(1200);
    }else{
      await exerciseCapture(call,evaluate);
      const baseline=await evaluate(send('_r4'));
      await evaluate("document.querySelector('#nagasai-settings-btn').click();document.querySelector('#nagasai-save-keys-btn').click()");
      await delay(500);
      assert.deepEqual(await evaluate("chrome.storage.sync.get('_s4')"),{_s4:keys});
      assert.ok(await evaluate("document.querySelector('#nagasai-keys-msg').textContent.includes('saved')"));
      const save=(base,syncKeys,payload)=>'chrome.runtime.sendMessage('+JSON.stringify({type:'_r5',baseline:base,payload,syncKeys})+')';
      const changed={...keys,groq:'gsk_replacement'};
      assert.ok((await evaluate(save(baseline,true,{groq:changed.groq}))).success);
      assert.ok((await evaluate(save(baseline,false,{groq:''}))).conflict);
      assert.deepEqual(await evaluate("chrome.storage.sync.get('_s4')"),{_s4:changed});
      const now=await evaluate(send('_r4'));
      assert.ok((await evaluate(save(now,false,now.keys))).success);
      assert.deepEqual(await evaluate("chrome.storage.local.get('deviceKeys')"),{deviceKeys:changed});
      const device=await evaluate(send('_r4'));
      assert.ok((await evaluate(save(device,true,device.keys))).success);
      assert.deepEqual(await evaluate("chrome.storage.sync.get('_s4')"),{_s4:changed});
      console.log('Settings save, stale write rejection, device and sync round trip passed');
      await evaluate("chrome.storage.local.set({_c4:'pollinations',_c5:'mistral'})");
      const retired=await open();
      assert.equal(await retired("document.querySelector('#nagasai-provider-select').value"),'');
      await retired("chrome.storage.local.set({_c4:'openrouter',_c5:'liquid/lfm-2.5-2.6b:free'})");
      const removed=await open();
      assert.equal(await removed("document.querySelector('#nagasai-provider-select').value"),'openrouter');
      assert.equal(await removed("document.querySelector('#nagasai-model-select').value"),'');
      await removed("document.querySelector('#nagasai-input').value='preserve draft';document.querySelector('#nagasai-send-btn').click()");
      assert.equal(await removed("document.querySelector('#nagasai-input').value"),'preserve draft');
      assert.equal(await removed("(async()=> (await chrome.storage.local.get('_c5'))._c5)()"),'liquid/lfm-2.5-2.6b:free');
      console.log('Retired provider and retired model require explicit reselection');
      await removed("chrome.storage.local.set({_c1:[{role:'user',content:'Large history '+ 'a'.repeat(6*1024*1024)}],fixturePadding:'b'.repeat(3*1024*1024)})");
      const large=await open();
      await large("document.querySelector('[data-history]').click()");
      for(let i=0;i<30;i++){
        if(await large("document.querySelector('.ns-drawer').innerText.includes('Earlier conversations')"))break;
        await delay(100);
      }
      assert.ok(await large("document.querySelector('.ns-drawer').innerText.includes('Earlier conversations')"));
      assert.equal(await large("(async()=> (await chrome.storage.local.get('_c1'))._c1[0].content.length)()"),6*1024*1024+14);
      assert.ok(await large("(async()=> (await chrome.storage.local.getBytesInUse(null)) < 10*1024*1024)()"));
      console.log('6 MiB history with 3 MiB additional local data retained without duplication');
    }
  }
}
