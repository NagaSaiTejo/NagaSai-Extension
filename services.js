// Worker-only services. Never return keys, tab markup or provider responses in diagnostics.
export async function loadKeys() {
  const { deviceKeys } = await chrome.storage.local.get('deviceKeys');
  return deviceKeys ?? (await chrome.storage.sync.get('_s4'))._s4 ?? {};
}

export async function storeKeys(keys, sync) {
  if (sync) {
    await chrome.storage.sync.set({ _s4: keys });
    await chrome.storage.local.remove('deviceKeys');
  } else {
    await chrome.storage.local.set({ deviceKeys: keys });
    await chrome.storage.sync.remove('_s4');
  }
  await chrome.storage.local.set({ nsCatalog: {}, nsKeyChange: Date.now() });
}

const endpoints = {
  google: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
  groq: 'https://api.groq.com/openai/v1/models',
  openai: 'https://api.openai.com/v1/models',
  openrouter: 'https://openrouter.ai/api/v1/models',
  anthropic: 'https://api.anthropic.com/v1/models',
  nvidia: 'https://integrate.api.nvidia.com/v1/models'
};
let checking;
async function catalogs(force) {
  const keys = await loadKeys();
  const { nsCatalog: result = {}, nsKeyChange } = await chrome.storage.local.get(['nsCatalog','nsKeyChange']);
  const now = Date.now();
  await Promise.all(Object.entries(endpoints).map(async ([name,url]) => {
    const key = keys[name]?.split(',').map(k => k.trim()).find(Boolean);
    if (!key) { delete result[name]; return; }
    if (!force && now - result[name]?.time < 6 * 3600000) return;
    const headers = name === 'google' ? { 'x-goog-api-key': key } :
      name === 'anthropic' ? { 'x-api-key': key, 'anthropic-version':'2023-06-01', 'anthropic-dangerous-direct-browser-access':'true' } :
      { Authorization: 'Bearer ' + key };
    try {
      const response = await fetch(url, { headers, redirect:'error', signal:AbortSignal.timeout(9000) });
      if (!response.ok) throw Error('HTTP ' + response.status);
      const data = await response.json();
      const ids = (data.models || data.data).map(m => (m.id || m.name).replace(/^models\//,''));
      result[name] = {time:now, ids, partial:!!(data.has_more || data.nextPageToken), status:'Catalog loaded'};
    } catch (e) {
      result[name] = {time:now, status:/^HTTP \d+$/.test(e.message) ? e.message : 'Catalog unavailable'};
    }
  }));
  if ((await chrome.storage.local.get('nsKeyChange')).nsKeyChange === nsKeyChange)
    await chrome.storage.local.set({nsCatalog:result});
  return result;
}

let queue = Promise.resolve();
export function recordUsage(provider, model, messages, answer, error, usage={}) {
  queue = queue.catch(()=>{}).then(async () => {
    const day = new Date().toLocaleDateString('en-CA');
    let { nsUsage } = await chrome.storage.local.get('nsUsage');
    if (nsUsage?.day !== day) nsUsage = { day, rows:{} };
    const row = nsUsage.rows[provider + '/' + model] ||= {requests:0,tokens:0,images:0};
    row.requests++;
    row.lastTotal=usage.total ?? null;
    row.lastInput=usage.input ?? null;
    row.lastOutput=usage.output ?? null;
    if(Number.isSafeInteger(usage.total)){
      row.reported=(row.reported||0)+usage.total;
    }else if(!error)row.tokens += Math.ceil((messages.reduce((n,m)=>n+(m.content?.length||0),0)+(answer?.length||0))/4);
    row.images += messages.filter(m=>m.image).length;
    row.status = error ? (error.message.match(/HTTP \d{3}/)?.[0] || 'Failed') : 'OK';
    row.time = Date.now();
    row.retryAt = error?.retryAt || 0;
    row.reset = error?.reset || '';
    await chrome.storage.local.set({nsUsage});
  });
  return queue;
}

async function active(sender) {
  return sender.tab || (await chrome.tabs.query({currentWindow:true,active:true}))[0];
}
async function serve(msg,sender) {
  if (msg.type === 'NS_CATALOG') {
    checking ||= catalogs(msg.force).finally(()=>{ checking = null; });
    return checking;
  }
  if (msg.type === 'NS_BINDING') return (await chrome.commands.getAll()).find(c=>c.name==='toggle-chat')?.shortcut || '';
  if (msg.type === 'NS_SHORTCUTS') return chrome.tabs.create({url:'chrome://extensions/shortcuts'});
  if (msg.type === 'NS_TABS') {
    const current = await active(sender);
    return (await chrome.tabs.query({windowId:current.windowId})).filter(t=>t.id!==current.id && /^https?:/.test(t.url))
      .map(t=>({id:t.id,title:t.title,url:t.url}));
  }
  if (msg.type === 'NS_READ_TAB') {
    const current = await active(sender);
    const tab = await chrome.tabs.get(msg.id);
    if (tab.windowId !== current.windowId || tab.url !== msg.url) throw Error('Selected tab changed. Select it again.');
    const page = await chrome.tabs.sendMessage(tab.id,{type:'_ra',visuals:false},{frameId:0});
    if (!page?.content || page.url !== msg.url || page.blocked) throw Error('Cannot read the selected tab.');
    return {title:page.title,content:page.content.slice(0,6000)};
  }
  if (msg.type === 'NS_CAPTURE') {
    const tab = await active(sender);
    if (!tab?.active || !/^https?:/.test(tab.url) || (msg.tabId && tab.id!==msg.tabId)) throw Error('Select a normal webpage first.');
    const shot = await chrome.tabs.captureVisibleTab(tab.windowId, {format:'jpeg',quality:90});
    const after = await chrome.tabs.get(tab.id);
    if (!after.active || after.url!==tab.url) throw Error('Tab changed. Capture again.');
    return {shot};
  }
  if (msg.type === 'NS_SCOPE') {
    const tab = await active(sender);
    if (!tab?.id) throw Error('No active tab.');
    const key = 'nsScope'+tab.id;
    let state = (await chrome.storage.session.get(key))[key];
    const url = tab.url?.split('#')[0];
    if (state?.url !== url || !state || msg.fresh) {
      state = {url,id:crypto.randomUUID()};
      await chrome.storage.session.set({[key]:state});
    }
    return {scope:state.id,tabId:tab.id,url};
  }
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  if (!['NS_CATALOG','NS_BINDING','NS_SHORTCUTS','NS_TABS','NS_READ_TAB','NS_CAPTURE','NS_SCOPE'].includes(msg.type)) return;
  serve(msg,sender).then(respond,e=>respond({error:e.message}));
  return true;
});
chrome.tabs.onRemoved.addListener(id=>chrome.storage.session.remove('nsScope'+id));

function registerMenu() {
  chrome.contextMenus.removeAll(()=>{
    chrome.contextMenus.create({id:'ns-selection',title:'Ask NagaSai AI about selection',contexts:['selection'],documentUrlPatterns:['https://*/*','http://*/*']});
  });
}
chrome.runtime.onInstalled.addListener(registerMenu);
chrome.contextMenus.onClicked.addListener((info,tab)=>{
  if (info.menuItemId==='ns-selection' && info.selectionText)
    chrome.tabs.sendMessage(tab.id,{type:'NS_ASK',text:info.selectionText.slice(0,8000)},{frameId:0}).catch(()=>{});
});
