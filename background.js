import { loadKeys, storeKeys, recordUsage } from './services.js';
// Service Worker — NagaSai AI Extension
import { callLLM } from './llm_manager.js';

// ── Obfuscated message type map (must match content.js) ──────────
const T = {
  SIGN_IN: '_r1',
  SIGN_OUT: '_r2',
  GET_AUTH_STATE: '_r3',
  GET_API_KEYS: '_r4',
  SAVE_API_KEYS: '_r5',
  LLM_REQUEST: '_r6',
  CAPTURE_SCREENSHOT: '_r7',
  OPEN_SIDEPANEL: '_r10',
  GET_SIDEPANEL_STATE: '_r11',
  PULL_PAGE_CONTENT: '_ra',
  SIDEPANEL_STATE: '_rb',
  OPEN_FLOATING: '_rc',
  TOGGLE_PRIVACY: '_rd',   // privacy mode: hide/show all extension UI
  START_GENERATION: 'START_GENERATION',
  STOP_GENERATION: 'STOP_GENERATION',
};

const K = {
  USER: '_s1',
  API_KEYS: '_s4',
};

// ── Port name (must match content.js) ────────────────────────────
const PORT_NAME = '_p0rt_sp';

let sidePanelOpen = false;
let sidePanelWindowId = null;
let sidePanelPort = null;  // stored so we can message sidepanel.js directly

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === PORT_NAME) {
    sidePanelOpen = true;
    sidePanelPort = port;  // keep reference so privacy mode can FORCE_CLOSE it
    broadcastSidePanelState(true);
    port.onDisconnect.addListener(() => {
      sidePanelOpen = false;
      sidePanelPort = null;
      broadcastSidePanelState(false);
      sidePanelWindowId = null;
    });
  }
});

// Bug #7 Fix: Only broadcast to tabs in the window that owns the side panel.
function broadcastSidePanelState(isOpen) {
  const query = sidePanelWindowId ? { windowId: sidePanelWindowId } : {};
  chrome.tabs.query(query, (tabs) => {
    for (const tab of tabs) {
      chrome.tabs.sendMessage(tab.id, { type: T.SIDEPANEL_STATE, isOpen }).catch(() => { });
    }
  });
}

// ── Message Router ────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { type } = message;

  if (type === T.SIGN_IN) { sendResponse({ success: true, user: { name: 'User' }, token: 'free-mode' }); return true; }
  if (type === T.SIGN_OUT) { sendResponse({ success: true }); return true; }
  if (type === T.GET_AUTH_STATE) { getAuthState(sendResponse); return true; }
  if (type === T.GET_API_KEYS) { getApiKeys(sendResponse); return true; }
  if (type === T.SAVE_API_KEYS) {
    keyWrites=keyWrites.then(()=>saveApiKeys(message,sendResponse)).catch(()=>{});
    return true;
  }
  if (type === T.LLM_REQUEST) { handleLLMRequest(message.payload, sendResponse); return true; }
  if (type === T.CAPTURE_SCREENSHOT) { handleScreenshot(sender, sendResponse); return true; }
  if (type === T.GET_SIDEPANEL_STATE) { sendResponse({ isOpen: sidePanelOpen }); return true; }

  if (type === T.OPEN_SIDEPANEL) {
    // Bug #7 Fix: Capture the window ID of the tab that requested the side panel.
    if (!sender.tab || !chrome.sidePanel?.open) {
      sendResponse({ success: false });
      return false;
    }
    chrome.sidePanel.open({ tabId: sender.tab.id }).then(() => {
      sidePanelWindowId = sender.tab.windowId;
      sendResponse({ success: true });
    }, () => sendResponse({ success: false }));
    return true;
  }
});

// ── Auth State (Always Free/Signed In) ────────────────────────────
async function getAuthState(sendResponse) {
  sendResponse({
    signedIn: true,
    user: { name: 'User', picture: '' },
    token: 'free-mode'
  });
}

// ── API Keys ──────────────────────────────────────────────────────
function maskKey(key) {
  if (!key) return '';
  return key.slice(0, 4) + '****' + key.slice(-4);
}

let keyWrites=Promise.resolve();
function masked(realKeys) {
    return {
      google: maskKey(realKeys.google),
      groq: maskKey(realKeys.groq),
      openai: maskKey(realKeys.openai),
      anthropic: maskKey(realKeys.anthropic),
      openrouter: maskKey(realKeys.openrouter),
      nvidia: maskKey(realKeys.nvidia),
      customKey: maskKey(realKeys.customKey),
      customUrl: realKeys.customUrl || '',
      customModel: realKeys.customModel || ''
    };
}
async function keyState(){
  const {deviceKeys}=await chrome.storage.local.get('deviceKeys');
  if(deviceKeys!=null)return {keys:deviceKeys,syncKeys:false};
  const {_s4}=await chrome.storage.sync.get('_s4');
  return {keys:_s4??{},syncKeys:_s4!=null};
}
async function getApiKeys(sendResponse) {
  try {
    const {keys,syncKeys}=await keyState();
    sendResponse({keys:masked(keys),syncKeys});
  } catch (_) {
    sendResponse({ error:'Unable to read saved keys. Reload before saving.' });
  }
}

async function saveApiKeys({payload:newKeys,syncKeys,baseline}, sendResponse) {
  try {
    const {keys:existingKeys,syncKeys:wasSynced}=await keyState();
    const current=masked(existingKeys);
    if(typeof syncKeys!=='boolean'||baseline?.syncKeys!==wasSynced||
       Object.keys(current).some(k=>baseline?.keys?.[k]!==current[k])){
      sendResponse({success:false,conflict:true});
      return;
    }
    
    // Only update keys that do not contain the mask '****'
    const finalKeys = { ...existingKeys };
    for (const [k, v] of Object.entries(newKeys)) {
      if (!Object.hasOwn(current,k) || typeof v!=='string' || v===current[k] || v.includes('****')) {
        continue; // retain existing key
      }
      finalKeys[k] = v;
    }

    if (['google', 'openrouter', 'nvidia'].some(p => existingKeys[p] !== finalKeys[p])) {
      await chrome.storage.local.remove('visionChecks');
    }
    await storeKeys(finalKeys, !!syncKeys);
    sendResponse({ success: true });
  } catch (err) {
    sendResponse({ success: false, error: err.message });
  }
}

let activeControllers = new Map(); // Port -> AbortController

// Handle LLM Requests via one-off messages (non-streaming legacy fallback if needed)
async function handleLLMRequest(payload, sendResponse) {
  try {
    const { provider, model, messages } = payload;
    const apiKeys = await loadKeys();
    const response = await callLLM({ provider, model, messages, apiKeys,
      ...(payload.testStream ? { onChunk: () => {}, signal: AbortSignal.timeout(60000) } : {})
    });
    sendResponse({ success: true, response });
  } catch (err) {
    sendResponse({ success: false, error: err.message });
  }
}

// Handle LLM Requests via Ports (Streaming)
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'llm_stream') return;

  port.onMessage.addListener(async (msg) => {
    if (msg.type === T.STOP_GENERATION) {
      const controller = activeControllers.get(port);
      if (controller) {
        controller.abort();
        activeControllers.delete(port);
      }
      return;
    }

    if (msg.type === T.START_GENERATION) {
      const { provider, model, messages } = msg.payload;
      const controller = new AbortController();
      activeControllers.set(port, controller);

      try {
        const apiKeys = await loadKeys();

        const usage={};
        const response = await callLLM({
          usage,
          provider,
          model,
          messages,
          apiKeys,
          signal: controller.signal,
          onChunk: (chunk, accumulated) => {
            port.postMessage({ type: 'CHUNK', chunk, accumulated });
          }
        });

        if (!response?.trim()) throw Error('Empty model response.');
        recordUsage(provider,model,messages,response,null,usage);
        if (!controller.signal.aborted) port.postMessage({ type: 'DONE', response });
      } catch (err) {
        if (controller.signal.aborted) return;
        recordUsage(provider,model,messages,null,err);
        if (err.name === 'AbortError' || err.message?.includes('user aborted')) {
          port.postMessage({ type: 'ERROR', error: 'Generation stopped by user.' });
        } else {
          port.postMessage({ type: 'ERROR', error: err.message, retryAt:err.retryAt });
        }
      } finally {
        activeControllers.delete(port);
      }
    }
  });

  port.onDisconnect.addListener(() => {
    const controller = activeControllers.get(port);
    if (controller) {
      controller.abort();
      activeControllers.delete(port);
    }
  });
  try { port.postMessage({type:'READY'}); } catch {}
});


// ── Screenshot ────────────────────────────────────────────────────
// Bug #9 improvement: pass sender so we capture the correct tab's window.
function handleScreenshot(sender, sendResponse) {
  // Use the sender's windowId to capture the right tab's screenshot.
  const windowId = sender?.tab?.windowId ?? null;
  chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 60 }, (dataUrl) => {
    if (chrome.runtime.lastError) {
      sendResponse({ success: false, error: `Screenshot failed: ${chrome.runtime.lastError.message}. Try reloading the extension.` });
    } else {
      sendResponse({ success: true, dataUrl });
    }
  });
}

// ── Privacy Mode ────────────────────────────────────────────────────────────
// Alt+Shift+H hides EVERYTHING:
//   1. S button + floating panel  → via TOGGLE_PRIVACY to content script
//   2. Chrome Side Panel          → via FORCE_CLOSE port message to sidepanel.js
//                                    sidepanel.js calls window.close() on itself
// This is the only reliable way to close the side panel — chrome.sidePanel.setOptions
// alone doesn't guarantee closing an already-open panel.

let privacyModeActive = false;
let privacyModeSidePanelTabId = null;

chrome.commands.onCommand.addListener(async (command, activeTab) => {
  if (command === 'toggle-chat') {
    const tab = activeTab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (tab?.id == null || privacyModeActive) return;
    // A panel can outlive the service worker. Address it by window even after restart.
    if (!sidePanelOpen && (await chrome.storage.local.get('_c2'))._c2 === 'sidepanel') {
      try { await chrome.sidePanel.open({tabId:tab.id}); sidePanelWindowId=tab.windowId; return; } catch {}
    }
    const closed = await chrome.runtime.sendMessage({
      type: 'CLOSE_CHAT_PANEL', windowId: tab.windowId
    }).catch(() => false);
    if (!closed) {
      await chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_CHAT' }, { frameId: 0 })
        .catch(() => {}); // Chrome internal pages have no content script.
    }
    return;
  }
  if (command !== '_toggle_privacy' && command !== 'toggle-privacy') return;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;

  privacyModeActive = !privacyModeActive;

  if (privacyModeActive) {
    // 1. Hide S button + floating panel in the page
    chrome.tabs.sendMessage(tab.id, { type: T.TOGGLE_PRIVACY, entering: true }).catch(() => { });

    // 2. Force-close the side panel by messaging sidepanel.js directly through the port.
    //    sidepanel.js receives 'FORCE_CLOSE' and calls window.close() on itself.
    privacyModeSidePanelTabId = sidePanelOpen ? tab.id : null;
    if (sidePanelPort) {
      try { sidePanelPort.postMessage({ type: 'FORCE_CLOSE' }); } catch (_) { }
    }
    // Also disable via API as a belt-and-suspenders backup
    try { await chrome.sidePanel.setOptions({ tabId: tab.id, enabled: false }); } catch (_) { }

  } else {
    // 1. Restore S button + floating panel
    chrome.tabs.sendMessage(tab.id, { type: T.TOGGLE_PRIVACY, entering: false }).catch(() => { });

    // 2. Re-enable side panel so user can open it again
    try {
      await chrome.sidePanel.setOptions({ tabId: tab.id, enabled: true });
      // Auto-reopen if it was open before privacy mode
      if (privacyModeSidePanelTabId === tab.id) {
        await chrome.sidePanel.open({ tabId: tab.id });
        privacyModeSidePanelTabId = null;
      }
    } catch (_) { }
  }
});
