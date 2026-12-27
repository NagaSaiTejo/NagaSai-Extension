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
  TOGGLE_COPY_PASTE: '_re',
  GET_COPY_PASTE_STATE: '_rf',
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
  if (type === T.GET_COPY_PASTE_STATE) {
    handleGetCopyPasteState(message.tabId, sender).then(sendResponse, () => sendResponse({ active: false }));
    return true;
  }
  if (type === T.TOGGLE_COPY_PASTE) {
    copyPasteWrites = copyPasteWrites
      .then(() => handleToggleCopyPaste(message.enabled === true, message.origin, message.tabId, sender))
      .then(
        (result) => sendResponse(result || { success: false, error: 'Could not update copy/paste.' }),
        (err) => sendResponse({ success: false, error: formatCopyPasteError(err?.message, message.enabled === true) })
      );
    return true;
  }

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

// ── Copy/Paste Bypass Toggle (per-origin, no clipboard permission popup) ──
let copyPasteWrites = Promise.resolve();

function getOrigin(url) {
  if (typeof url !== 'string') return '';
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
    if (u.protocol === 'file:') return u.href.split(/[?#]/)[0];
    return '';
  } catch (_) {
    return '';
  }
}

function enableCopyPasteMain() {
  'use strict';
  const KEY = '__nsCopyPasteCleanup__';

  function installInWindow(win, doc) {
    if (!win || !doc) return false;
    if (win[KEY]) return true;

    let insertedSheet = null;
    let insertedRule = null;
    let appendedStyle = false;
    let observer = null;
    const listeners = [];
    const childCleanups = new Set();
    const iframeLoadHandlers = new Map();
    const addListener = (target, type, fn, capture) => {
      target.addEventListener(type, fn, capture);
      listeners.push([target, type, fn, capture]);
    };

    const _bypassStyle = doc.createElement('style');
    _bypassStyle.textContent = '*{user-select:text!important;-webkit-user-select:text!important;-moz-user-select:text!important;-ms-user-select:text!important}';
    (function silentCSS() {
      const rule = '*{user-select:text!important;-webkit-user-select:text!important;-moz-user-select:text!important;-ms-user-select:text!important}';
      try {
        const ss = doc.styleSheets;
        for (let i = ss.length - 1; i >= 0; i--) {
          try {
            const idx = ss[i].cssRules.length;
            ss[i].insertRule(rule, idx);
            insertedSheet = ss[i];
            insertedRule = ss[i].cssRules[idx];
            return;
          } catch (_) { }
        }
      } catch (_) { }
      if (doc.head) {
        doc.head.appendChild(_bypassStyle);
        appendedStyle = true;
      }
    })();

    ['cut', 'contextmenu', 'selectstart'].forEach(ev => {
      addListener(doc, ev, e => { e.stopPropagation(); }, true);
      addListener(win, ev, e => { e.stopPropagation(); }, true);
    });

    function isOwnPanel(e) {
      return !!(e.target && e.target.id === '__pr_root__');
    }
    function getActiveElement() {
      let el = doc.activeElement;
      try {
        while (el && el.shadowRoot && el.shadowRoot.activeElement) {
          el = el.shadowRoot.activeElement;
        }
      } catch (_) { }
      return el;
    }
    function getFocusedMonaco(activeEl) {
      try {
        if (win.monaco && win.monaco.editor) {
          const editors = win.monaco.editor.getEditors();
          if (editors && editors.length) {
            for (let i = 0; i < editors.length; i++) {
              const ed = editors[i];
              try {
                if (typeof ed.hasTextFocus === 'function' && ed.hasTextFocus()) return ed;
              } catch (_) { }
              try {
                const dom = typeof ed.getDomNode === 'function' ? ed.getDomNode() : null;
                if (dom && activeEl && dom.contains(activeEl)) return ed;
              } catch (_) { }
            }
          }
        }
      } catch (_) { }
      return null;
    }
    function getFocusedCM(activeEl) {
      try {
        const el = activeEl && activeEl.closest ? activeEl.closest('.CodeMirror') : null;
        if (el && el.CodeMirror) return el.CodeMirror;
      } catch (_) { }
      return null;
    }
    function getFocusedAce(activeEl) {
      try {
        const el = activeEl && activeEl.closest ? activeEl.closest('.ace_editor') : null;
        if (el && el.env && el.env.editor) return el.env.editor;
      } catch (_) { }
      return null;
    }
    function setNativeValue(el, val) {
      try {
        const proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, val);
      } catch (_) {
        el.value = val;
      }
    }
    function getSelected() {
      try {
        const activeEl = getActiveElement();
        const ed = getFocusedMonaco(activeEl);
        if (ed) {
          const s = ed.getSelection();
          if (s && !s.isEmpty()) return ed.getModel().getValueInRange(s);
        }
        const cm = getFocusedCM(activeEl);
        if (cm) {
          const t = cm.getSelection();
          if (t) return t;
        }
        const ac = getFocusedAce(activeEl);
        if (ac) {
          const t = ac.getSelectedText();
          if (t) return t;
        }
      } catch (_) { }
      const sel = doc.getSelection();
      return sel ? sel.toString() || null : null;
    }
    function handleDirectPaste(raw) {
      if (!raw) return;
      const text = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      try {
        const activeEl = getActiveElement();
        // Editor APIs may accept programmatic edits even when the UI is locked.
        if (activeEl?.readOnly || activeEl?.disabled ||
            activeEl?.closest?.('[aria-readonly="true"], [aria-disabled="true"], :disabled')) return;
        const ed = getFocusedMonaco(activeEl);
        if (ed) {
          const option = win.monaco.editor.EditorOption?.readOnly;
          if (ed.getRawOptions?.().readOnly ||
              (option != null && ed.getOption?.(option))) return;
          ed.executeEdits(null, [{ range: ed.getSelection(), text: text, forceMoveMarkers: true }]);
          return;
        }
        const cm = getFocusedCM(activeEl);
        if (cm) {
          if (cm.getOption?.('readOnly')) return;
          cm.getDoc().replaceRange(text, cm.getCursor());
          return;
        }
        const ace = getFocusedAce(activeEl);
        if (ace) {
          if (ace.getReadOnly?.() || ace.getOption?.('readOnly')) return;
          ace.insert(text);
          return;
        }
        if (activeEl && (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')) {
          if (activeEl.tagName === 'INPUT') {
            const nonText = /^(button|checkbox|color|date|datetime-local|file|hidden|image|month|radio|range|reset|submit|time|week)$/i;
            if (nonText.test(activeEl.type || '')) return;
          }
          const s = activeEl.selectionStart, e = activeEl.selectionEnd;
          if (typeof s === 'number' && typeof e === 'number') {
            setNativeValue(activeEl, activeEl.value.substring(0, s) + text + activeEl.value.substring(e));
            activeEl.selectionStart = activeEl.selectionEnd = s + text.length;
            const Evt = win.Event || Event;
            activeEl.dispatchEvent(new Evt('input', { bubbles: true }));
            activeEl.dispatchEvent(new Evt('change', { bubbles: true }));
          } else {
            doc.execCommand('insertText', false, text);
          }
          return;
        }
        if (activeEl && activeEl.isContentEditable) {
          doc.execCommand('insertText', false, text);
        }
      } catch (_) { }
    }

    // Stop page keydown blockers while letting native copy/paste events fire (no clipboard permission prompt).
    addListener(win, 'keydown', e => {
      if (isOwnPanel(e)) return;
      const mod = e.ctrlKey || e.metaKey, shift = e.shiftKey, kL = (e.key || '').toLowerCase();
      if (mod && !shift && (kL === 'v' || kL === 'c')) {
        e.stopImmediatePropagation();
      }
    }, true);

    addListener(win, 'paste', e => {
      if (isOwnPanel(e)) return;
      e.stopImmediatePropagation();
      const raw = e.clipboardData ? e.clipboardData.getData('text/plain') : null;
      if (!raw) return;
      e.preventDefault();
      handleDirectPaste(raw);
    }, true);

    addListener(win, 'copy', e => {
      if (isOwnPanel(e)) return;
      e.stopImmediatePropagation();
      const text = getSelected();
      if (!text) return;
      if (e.clipboardData) {
        e.clipboardData.setData('text/plain', text);
        e.preventDefault();
      }
    }, true);

    // Also attach immediately to dynamically added same-origin / about:blank / srcdoc iframes.
    function attachToIframe(iframe) {
      if (!iframe || iframe.tagName !== 'IFRAME') return;
      const tryInstall = () => {
        try {
          if (iframe.contentWindow && iframe.contentDocument) {
            installInWindow(iframe.contentWindow, iframe.contentDocument);
            if (typeof iframe.contentWindow[KEY] === 'function') {
              childCleanups.add(iframe.contentWindow);
            }
          }
        } catch (_) { /* cross-origin iframe handled by webNavigation */ }
      };
      tryInstall();
      if (!iframeLoadHandlers.has(iframe)) {
        const onLoad = () => tryInstall();
        iframeLoadHandlers.set(iframe, onLoad);
        iframe.addEventListener('load', onLoad);
      }
    }

    try {
      const MO = win.MutationObserver;
      if (MO && doc.documentElement) {
        observer = new MO(mutations => {
          for (let i = 0; i < mutations.length; i++) {
            const added = mutations[i].addedNodes;
            for (let j = 0; j < added.length; j++) {
              const node = added[j];
              if (!node || node.nodeType !== 1) continue;
              if (node.tagName === 'IFRAME') attachToIframe(node);
              else if (node.querySelectorAll) {
                const frames = node.querySelectorAll('iframe');
                for (let k = 0; k < frames.length; k++) attachToIframe(frames[k]);
              }
            }
          }
        });
        observer.observe(doc.documentElement, { childList: true, subtree: true });
      }
    } catch (_) { }

    Object.defineProperty(win, KEY, {
      configurable: true,
      enumerable: false,
      value: function () {
        if (observer) {
          try { observer.disconnect(); } catch (_) { }
          observer = null;
        }
        iframeLoadHandlers.forEach((onLoad, iframe) => {
          try { iframe.removeEventListener('load', onLoad); } catch (_) { }
        });
        iframeLoadHandlers.clear();
        childCleanups.forEach(childWin => {
          try {
            if (typeof childWin[KEY] === 'function') childWin[KEY]();
          } catch (_) { }
        });
        childCleanups.clear();
        for (const [target, type, fn, capture] of listeners) {
          try { target.removeEventListener(type, fn, capture); } catch (_) { }
        }
        if (insertedSheet && insertedRule) {
          try {
            const rules = insertedSheet.cssRules;
            for (let i = rules.length - 1; i >= 0; i--) {
              if (rules[i] === insertedRule) {
                insertedSheet.deleteRule(i);
                break;
              }
            }
          } catch (_) { }
        }
        if (appendedStyle) {
          _bypassStyle.remove();
        }
        delete win[KEY];
      }
    });
    return true;
  }

  return installInWindow(window, document);
}

function disableCopyPasteMain() {
  const KEY = '__nsCopyPasteCleanup__';
  if (typeof window[KEY] === 'function') {
    window[KEY]();
  }
  return true;
}

function formatCopyPasteError(rawMessage, enabled = true) {
  const action = enabled ? 'enable' : 'disable';
  const msg = String(rawMessage || '').trim();
  if (/Cannot access a chrome|chrome:\/\/|chrome-extension:\/\/|edge:\/\/|devtools:\/\//i.test(msg)) {
    return `Chrome does not allow copy/paste overrides on browser pages.`;
  }
  if (/extensions gallery|web store|chromewebstore/i.test(msg)) {
    return 'Chrome blocks extensions from running on the Chrome Web Store.';
  }
  if (/file:|Allow access to file URLs/i.test(msg)) {
    return 'Enable "Allow access to file URLs" for NagaSai AI in chrome://extensions.';
  }
  if (/No tab with id|tab was closed|Frame with ID .* was removed|discarded/i.test(msg)) {
    return 'This tab is no longer active or was reloaded. Try again.';
  }
  if (/Cannot access contents of|Missing host permission/i.test(msg)) {
    return 'Browser permissions blocked access to this page.';
  }
  return msg ? `Could not ${action} copy/paste: ${msg}` : `Could not ${action} copy/paste on this page.`;
}

async function applyCopyPasteToFrame(tabId, frameId, enabled) {
  if (tabId == null || frameId == null || !chrome.scripting?.executeScript) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      world: 'MAIN',
      func: enabled ? enableCopyPasteMain : disableCopyPasteMain
    });
  } catch (_) { }
}

async function applyCopyPasteToTab(tabId, enabled) {
  if (tabId == null || !chrome.scripting?.executeScript) {
    return { ok: false, error: 'Scripting API is unavailable. Reload the extension.' };
  }
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: 'MAIN',
      func: enabled ? enableCopyPasteMain : disableCopyPasteMain
    });
    if (!Array.isArray(results) || !results.some(r => r.frameId === 0)) {
      return { ok: false, error: `Could not ${enabled ? 'enable' : 'disable'} copy/paste on this page.` };
    }
    return { ok: true };
  } catch (allFramesErr) {
    // A sandboxed or restricted iframe can reject allFrames; retry the main frame alone.
    try {
      const mainResults = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        world: 'MAIN',
        func: enabled ? enableCopyPasteMain : disableCopyPasteMain
      });
      if (!Array.isArray(mainResults) || !mainResults.length) {
        return { ok: false, error: formatCopyPasteError(allFramesErr?.message, enabled) };
      }
      return {
        ok: true,
        warning: enabled
          ? 'Enabled on the main page, but an embedded iframe blocked access.'
          : 'Disabled on the main page, but an embedded iframe could not be updated.'
      };
    } catch (mainErr) {
      return { ok: false, error: formatCopyPasteError(mainErr?.message || allFramesErr?.message, enabled) };
    }
  }
}

async function resolveTargetTab(requestedTabId, sender) {
  if (sender?.tab?.id != null) return sender.tab;
  if (requestedTabId != null) {
    try {
      const tab = await chrome.tabs.get(requestedTabId);
      if (tab?.id != null) return tab;
    } catch (_) { }
  }
  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return activeTab?.id != null ? activeTab : null;
}

async function handleGetCopyPasteState(requestedTabId, sender) {
  const tab = await resolveTargetTab(requestedTabId, sender);
  if (!tab?.id) return { tabId: null, origin: '', active: false };
  const origin = getOrigin(tab.url);
  if (!origin) return { tabId: tab.id, origin: '', active: false };
  const { copyPasteTabs = {} } = await chrome.storage.local.get({ copyPasteTabs: {} });
  return { tabId: tab.id, origin, active: copyPasteTabs[String(tab.id)] === true };
}

async function handleToggleCopyPaste(enabled, requestedOrigin, requestedTabId, sender) {
  const originTab = await resolveTargetTab(requestedTabId, sender);
  const targetOrigin = (originTab && getOrigin(originTab.url)) || getOrigin(requestedOrigin) || '';
  if (!targetOrigin) {
    return { success: false, error: 'Copy/paste is unavailable on this page.' };
  }

  const tabs = await chrome.tabs.query({});
  const matching = tabs.filter(t => t.id != null && getOrigin(t.url) === targetOrigin);
  if (originTab && !matching.some(t => t.id === originTab.id) && getOrigin(originTab.url) === targetOrigin) {
    matching.push(originTab);
  }
  if (!matching.length) {
    return { success: false, error: 'No open tab found for this website. Reload and try again.' };
  }

  const results = await Promise.all(
    matching.map(async t => ({ tabId: t.id, ...(await applyCopyPasteToTab(t.id, enabled)) }))
  );

  // Record each tab's REAL runtime state independently so tabs never lie about being ON/OFF.
  const { copyPasteOrigins = {}, copyPasteTabs = {} } = await chrome.storage.local.get({
    copyPasteOrigins: {},
    copyPasteTabs: {}
  });
  const nextOrigins = { ...copyPasteOrigins };
  const nextTabs = { ...copyPasteTabs };
  for (const r of results) {
    const key = String(r.tabId);
    if (enabled) {
      if (r.ok) nextTabs[key] = true;
      else delete nextTabs[key];
    } else if (r.ok) {
      delete nextTabs[key];
    }
  }

  const primary = originTab ? results.find(r => r.tabId === originTab.id) : null;
  if (enabled) {
    if (primary ? primary.ok : results.some(r => r.ok)) nextOrigins[targetOrigin] = true;
  } else {
    delete nextOrigins[targetOrigin];
  }

  await chrome.storage.local.set({ copyPasteOrigins: nextOrigins, copyPasteTabs: nextTabs });
  await chrome.storage.local.remove('enableCopyPaste');

  if (primary && !primary.ok) {
    return { success: false, error: primary.error };
  }
  if (!primary && !results.some(r => r.ok)) {
    return { success: false, error: results[0]?.error || `Could not ${enabled ? 'enable' : 'disable'} copy/paste on this page.` };
  }

  const failedOthers = results.filter(r => (!primary || r.tabId !== primary.tabId) && !r.ok);
  if (failedOthers.length > 0) {
    const noun = failedOthers.length === 1 ? 'tab' : 'tabs';
    return {
      success: true,
      warning: enabled
        ? `Enabled here, but failed in ${failedOthers.length} other ${noun} of this site.`
        : `Disabled here, but still active in ${failedOthers.length} other ${noun} of this site.`
    };
  }
  const warning = primary?.warning || results.find(r => r.warning)?.warning;
  return warning ? { success: true, warning } : { success: true };
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' && !changeInfo.url) return;
  copyPasteWrites = copyPasteWrites.then(async () => {
    const origin = getOrigin(tab.url);
    const key = String(tabId);
    const { copyPasteOrigins = {}, copyPasteTabs = {} } = await chrome.storage.local.get({
      copyPasteOrigins: {},
      copyPasteTabs: {}
    });
    if (changeInfo.status === 'complete') {
      const nextTabs = { ...copyPasteTabs };
      if (origin && copyPasteOrigins[origin]) {
        const res = await applyCopyPasteToTab(tabId, true);
        if (res.ok) nextTabs[key] = true;
        else delete nextTabs[key];
      } else {
        delete nextTabs[key];
      }
      await chrome.storage.local.set({ copyPasteTabs: nextTabs });
    } else if (changeInfo.url && (!origin || !copyPasteOrigins[origin]) && copyPasteTabs[key]) {
      const nextTabs = { ...copyPasteTabs };
      delete nextTabs[key];
      await chrome.storage.local.set({ copyPasteTabs: nextTabs });
    }
  }).catch(() => { });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  copyPasteWrites = copyPasteWrites.then(async () => {
    const key = String(tabId);
    const { copyPasteTabs = {} } = await chrome.storage.local.get({ copyPasteTabs: {} });
    if (!(key in copyPasteTabs)) return;
    const nextTabs = { ...copyPasteTabs };
    delete nextTabs[key];
    await chrome.storage.local.set({ copyPasteTabs: nextTabs });
  }).catch(() => { });
});

if (chrome.webNavigation?.onCompleted) {
  chrome.webNavigation.onCompleted.addListener(async ({ tabId, frameId }) => {
    if (frameId === 0) return;
    try {
      const { copyPasteTabs = {} } = await chrome.storage.local.get({ copyPasteTabs: {} });
      if (copyPasteTabs[String(tabId)] !== true) return;
      await applyCopyPasteToFrame(tabId, frameId, true);
    } catch (_) { }
  });
}
