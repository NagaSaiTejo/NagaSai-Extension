import {spawn} from 'node:child_process';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import assert from 'node:assert/strict';

const profile=await mkdtemp(join(tmpdir(),'nagasai-test-'));
const chrome=spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless','--disable-background-networking','--no-first-run','--remote-debugging-pipe','--user-data-dir='+profile,
    ...(process.argv[2]?['--enable-unsafe-extension-debugging','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']:[]),'about:blank'],
  {stdio:['ignore','ignore','ignore','pipe','pipe'],windowsHide:true});
await once(chrome,'spawn');
let buffer='',next=0;
const pending=new Map();
chrome.stdio[4].setEncoding('utf8').on('data',chunk=>{
  const parts=(buffer+chunk).split('\0');
  buffer=parts.pop();
  for(const part of parts){
    const msg=JSON.parse(part);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  }
});
function call(method,params={},sessionId){
  const id=++next;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error(method+' timed out')),15000);
    pending.set(id,msg=>{
      clearTimeout(timer);
      if(msg.error) reject(Error(msg.error.message));
      else resolve(msg.result);
    });
    chrome.stdio[3].write(JSON.stringify({method,params,sessionId,id})+'\0');
  });
}
try{
  if(process.argv[2])await (await import('./upgrade.mjs')).testUpgrade(call,process.argv[2],process.argv[3]);
  for(const name of ['features','page','themes']){
    const {targetId}=await call('Target.createTarget',{url:new URL(name+'.html',import.meta.url).href});
    const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
    let result;
    for(let i=0;i<100;i++){
      await new Promise(r=>setTimeout(r,100));
      result=(await call('Runtime.evaluate',{expression:'document.body?.innerText'},sessionId)).result.value;
      if(/^(PASS|FAIL)/.test(result))break;
    }
    console.log(name,result?.slice(0,350));
    assert.equal(result?.trim(),'PASS',name);
  }
}finally{
  await call('Browser.close').catch(()=>chrome.kill());
}
