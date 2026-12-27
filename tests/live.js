const output=document.querySelector('main');
function line(value){
  const el=document.createElement('p');el.textContent=value;output.append(el);return el;
}
async function read(url,visuals){
  const tab=(await chrome.tabs.query({currentWindow:true})).find(t=>t.url===url);
  if(!tab)throw Error('Missing '+url);
  const page=await chrome.tabs.sendMessage(tab.id,{type:'_ra',visuals},{frameId:0});
  if(page.url!==url || !(visuals?page.image:page.content))throw Error('Reload '+url);
  return page;
}
async function check(provider,model,message,pattern){
  try{
    const r=await chrome.runtime.sendMessage({type:'_r6',payload:{provider,model,testStream:true,messages:[{role:'user',...message}]}});
    if(!r.success)return r.error.match(/HTTP \d+|timeout|timed out|failed to fetch|unsupported|no endpoints|empty/i)?.[0]||'Error';
    return pattern.test(r.response)?'Pass':'Mismatch';
  }catch{return 'Disconnected';}
}
document.querySelector('#run').onclick=async e=>{
  e.target.disabled=true;
  try{
    const text=await read('https://example.com/',false);
    const photo=await read('https://www.w3schools.com/html/pic_trulli.jpg',true);
    const {keys}=await chrome.runtime.sendMessage({type:'_r4'});
    const excerpt=text.content.match(/This domain is for use in documentation examples[^.]*\./i)?.[0];
    if(!excerpt)throw Error('Unexpected excerpt');
    await Promise.all(Object.entries(NagaSaiShared.PROVIDERS).map(async ([provider,p])=>{
      if(!(provider==='custom'?keys.customUrl:keys[provider]))return line('SKIP '+provider);
      const retry=location.hash==='#retry';
      const candidates=NagaSaiShared.candidates[provider]||[];
      for(const [model,label] of [...p.models,...candidates]){
        const candidate=candidates.some(([m])=>m===model);
        if(location.hash.startsWith('#only=')&&!location.hash.slice(6).split(',').includes(model))continue;
        if(retry&&!candidate&&!['qwen/qwen3.8-27b','openrouter/free','nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free'].includes(model))continue;
        const row=line('QA '+provider+' '+label+' pending');
        const a=retry&&!candidate?'Retest':await check(provider,model,{content:'Repeat just the first two words of this excerpt.\n'+excerpt},/this domain/i);
        row.textContent='QA '+provider+' '+label+' '+a+' / pending';
        const b=await check(provider,model,{content:retry?'Look at the stone roofs in the photograph. Choose their shape from flat, conical or rectangular. Reply only with the shape.':'Look at the white houses. What shape are their gray roofs? Reply with one word.',image:photo.image},/con(e|ical)/i);
        row.textContent='QA '+provider+' '+label+' '+a+' / '+b;
      }
    }));
    line('Finished checks');
  }catch(err){line('Problem '+err.message);}
};
