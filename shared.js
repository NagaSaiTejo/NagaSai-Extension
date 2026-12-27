// shared.js - Shared utilities, constants, and UI generation for NagaSai AI

window.NagaSaiShared = {
  PROVIDERS: {
    google: {
      label: 'Google Gemini',
      badge: 'API Key',
      requiresKey: true,
      models: [
        ['gemini-3.8-flash', 'Gemini 3.8 Flash'],
        ['gemini-helium', 'Gemini Helium'],
        ['gemini-3.6-flash', 'Gemini 3.6 Flash (manual only)'],
        ['gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite'],
        ['gemini-3.1-flash-lite', 'Gemini 3.1 Flash-Lite'],
        ['gemini-flash-lite-latest', 'Gemini Flash-Lite Latest']
      ],
      keyUrl: 'https://aistudio.google.com/app/apikey'
    },
    groq: {
      label: 'Groq',
      badge: 'API Key',
      requiresKey: true,
      models: [
        ['qwen/qwen3.8-27b', 'Qwen 3.8 27B Vision'],
        ['openai/gpt-oss-120b', 'GPT OSS 120B'],
        ['openai/gpt-oss-20b', 'GPT OSS 20B']
      ],
      keyUrl: 'https://console.groq.com/keys'
    },
    openai: {
      label: 'OpenAI',
      badge: 'API Key',
      requiresKey: true,
      models: [
        ['gpt-4o', 'GPT-4o'],
        ['gpt-4o-mini', 'GPT-4o Mini'],
        ['o3-mini', 'o3-mini']
      ],
      keyUrl: 'https://platform.openai.com/api-keys'
    },
    anthropic: {
      label: 'Anthropic Claude',
      badge: 'API Key',
      requiresKey: true,
      models: [
        ['claude-3-7-sonnet-20250219', 'Claude 3.7 Sonnet'],
        ['claude-3-5-sonnet-20241022', 'Claude 3.5 Sonnet'],
        ['claude-3-5-haiku-20241022', 'Claude 3.5 Haiku']
      ],
      keyUrl: 'https://console.anthropic.com/settings/keys'
    },
    openrouter: {
      label: 'OpenRouter',
      badge: 'API Key',
      requiresKey: true,
      models: [
        ['openrouter/free', 'Free Router (vision availability varies)'],
        ['openrouter/auto', 'Auto Router (may charge)'],
        ['deepseek/deepseek-v4-flash-0731', 'DeepSeek V4 Flash'],
        ['nvidia/nemotron-3.5-lightning:free', 'Nemotron 3.5 Lightning'],
        ['nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', 'Nemotron 3 Nano Omni (vision availability varies)']
      ],
      keyUrl: 'https://openrouter.ai/settings/keys'
    },
    nvidia: {
      label: 'NVIDIA NIM',
      badge: 'API Key',
      requiresKey: true,
      models: [
        ['meta/llama-3.2-11b-vision-instruct', 'Llama 3.2 11B Vision'],
        ['nvidia/nemotron-3-ultra-550b-a55b', 'Nemotron 3 Ultra 550B'],
        ['nvidia/nemotron-3-super-120b-a12b', 'Nemotron 3 Super 120B'],
        ['openai/gpt-oss-20b', 'GPT OSS 20B']
      ],
      keyUrl: 'https://build.nvidia.com/models'
    },
    custom: {
      label: 'Custom / Local API',
      badge: 'Advanced',
      requiresKey: true,
      models: [['custom-model', 'Custom Model']],
      keyUrl: '#'
    }
  },

  MAX_CONTEXT_MESSAGES: 24,
  cost(provider,model){
    if(provider==='openrouter')return model==='auto'||model==='openrouter/free'||model.endsWith(':free')?'Free':'Paid';
    if(['openai','anthropic'].includes(provider))return 'Paid · billing or credits';
    if(provider==='groq')return 'Free tier available';
    if(provider==='google'&&['gemini-3.1-flash-lite','gemini-3.5-flash-lite'].includes(model))return 'Free tier available';
    if(provider==='smart')return 'May charge';
    return 'Check plan';
  },
  renderChoices(select,provider,models,current,workspace){
    select.replaceChildren();
    const groups=new Map();
    for(const [id,name] of models){
      const cost=this.cost(provider,id);
      const label=id==='auto'?name:workspace.label(provider,id,name);
      const option=new Option(label+(this.textOnly.has(id)?' (text only)':''),id,false,id===current);
      if(id==='auto'){select.append(option);continue;}
      if(!groups.has(cost)){
        const group=document.createElement('optgroup');group.label=cost;
        groups.set(cost,group);
      }
      groups.get(cost).append(option);
    }
    for(const category of ['Free','Free tier available','Check plan','Paid','Paid · billing or credits']){
      if(groups.has(category))select.append(groups.get(category));
    }
    select.value=current;
    select.onchange=()=>{
      const cost=this.cost(provider,select.value);
      select.previousElementSibling.textContent='Model · '+cost.split(' · ')[0].replace(' available','');
      select.title=select.selectedOptions[0]?.textContent+' · '+cost;
    };
    select.onchange();
  },

  streamReply(payload, signal, onChunk) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      if (!payload.model) throw Error('Add a provider key in Settings to get started.');
      const images = payload.messages.some(m => m.image);
      if (images && this.textOnly.has(payload.model)) {
        throw Error('This model is text-only. Select a vision model or turn off Include page context.');
      }
      let port, timer, pulse, retry, finished=false, sent=false, attempts=0;
      const abort=()=>finish(signal.reason);
      function finish(error,response) {
        if(finished)return;
        finished=true;
        clearTimeout(timer);
        clearTimeout(retry);
        clearInterval(pulse);
        signal.removeEventListener('abort',abort);
        try { port?.disconnect(); } catch {}
        if(error)reject(error);
        else resolve(response);
      }
      function resetTimeout(seconds=60){
        clearTimeout(timer);
        timer=setTimeout(()=>finish(Error('No response for '+seconds+' seconds.')),seconds*1000);
      }
      function lost(){
        if(finished || retry)return;
        if(!chrome.runtime?.id)return finish(Error('Extension updated or disabled. Reload this page.'));
        // Retry only the handshake. Replaying a provider request could charge twice.
        if(!sent && attempts<2){
          retry=setTimeout(connect,250);
          return;
        }
        finish(Error('Connection interrupted. Choose Regenerate to try again.'));
      }
      function connect(){
        retry=null;
        attempts++;
        try {
          const current=port=chrome.runtime.connect({name:'llm_stream'});
          current.onDisconnect.addListener(()=>{
            void chrome.runtime.lastError;
            if(current===port)lost();
          });
          current.onMessage.addListener(msg=>{
            if(finished || current!==port || retry)return;
            if(msg.type==='READY' && !sent){
              try { current.postMessage({type:'START_GENERATION',payload}); }
              catch { return lost(); }
              sent=true;
              // Keep the worker active during long waits without extending the answer timeout.
              pulse=setInterval(()=>{
                try { current.postMessage({type:'PING'}); } catch { lost(); }
              },18000);
            }
            if(!sent)return;
            if(msg.type==='CHUNK'){resetTimeout();onChunk(msg.accumulated);}
            if(msg.type==='ERROR')finish(Object.assign(Error(msg.error),{retryAt:msg.retryAt}));
            if(msg.type==='DONE'){
              if(msg.response?.trim())finish(null,msg.response);
              else finish(Error('The selected model returned no answer.'));
            }
          });
        } catch { lost(); }
      }
      signal.addEventListener('abort',abort,{once:true});
      // Image reasoning can take longer before the first visible token.
      resetTimeout(images?150:60);
      connect();
    });
  },

  unreliableVision: new Set(['openrouter/free','nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free']),
  manualOnly: new Set(['gemini-3.6-flash','google/gemma-4-31b-it:free']),
  interruptedReply(partial,aborted,error){
    return [partial.trim(),aborted?'Stopped.':this.requestError(error).trim()].filter(Boolean).join('\n');
  },
  rateMessage(retryAt){
    const seconds=Math.ceil((retryAt-Date.now())/1000);
    const wait=seconds>0?'Try again in '+(seconds<120?seconds+' seconds':Math.ceil(seconds/60)+' minutes'):'Try again later';
    return 'Rate limit reached. '+wait+' or choose another model.';
  },
  requestError(error){
    const message=error.message||'Unknown error';
    if(/HTTP 402|insufficient[_ ]quota|billing[_ ]hard[_ ]limit|credit balance|insufficient credits|current quota.*billing/i.test(message))return 'Check your provider’s API billing and remaining credits, or choose a free-tier model.';
    if(/HTTP 429/.test(message))return this.rateMessage(error.retryAt);
    if(/HTTP 503/.test(message))return 'This service is temporarily unavailable. Try another model or retry later.';
    if(/HTTP 40[13]/.test(message))return 'Access denied. Check the provider key and model access in Settings.';
    if(/failed to fetch/i.test(message))return 'Could not reach the provider. Check your connection and retry.';
    return message;
  },
  textOnly: new Set(['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'o3-mini',
    'nvidia/nemotron-3-ultra-550b-a55b', 'nvidia/nemotron-3-super-120b-a12b',
    'deepseek/deepseek-v4-flash-0731', 'nvidia/nemotron-3.5-lightning:free']),

  bindTheme(root, sidePanel = false) {
    const button = root.querySelector('#nagasai-theme-btn');
    const system = window.matchMedia('(prefers-color-scheme: light)');
    let current;
    system.addEventListener('change',()=>{if(current==='system')apply(current);});
    function apply(theme) {
      current=theme;
      const light = theme === 'system' ? system.matches : theme === 'light';
      root.classList.toggle('ns-light-theme', light);
      root.classList.toggle('ns-dark-theme', !light);
      button.title = light ? 'Switch to dark theme' : 'Switch to light theme';
      button.querySelector('svg').innerHTML=light
        ? '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>'
        : '<circle cx="12" cy="12" r="4"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>';
      if (sidePanel) {
        const background = light ? '#f3f3f3' : '#000';
        document.documentElement.style.background = background;
        document.body.style.background = background;
      }
    }
    let initial = 'dark';
    try { initial = localStorage.getItem('_xt') || initial; } catch {}
    apply(initial);
    let changed = false;
    chrome.storage.local.get('nsTheme', data => {
      if (!chrome.runtime.lastError && !changed && data.nsTheme) apply(data.nsTheme);
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.nsTheme) return;
      changed = true;
      apply(changes.nsTheme.newValue);
    });
    button.addEventListener('click', () => {
      changed = true;
      const nsTheme = root.classList.contains('ns-light-theme') ? 'dark' : 'light';
      apply(nsTheme);
      chrome.storage.local.set({ nsTheme });
    });
  },

  bindContext(panel) {
    const toggle = panel.querySelector('#ns-context');
    toggle.disabled = true;
    chrome.storage.local.get({ includePageContext: true }, data => {
      toggle.checked = !chrome.runtime.lastError && data?.includePageContext === true;
      toggle.disabled = false;
    });
    toggle.addEventListener('change', () => {
      chrome.storage.local.set({ includePageContext: toggle.checked });
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.includePageContext) {
        toggle.checked = changes.includePageContext.newValue === true;
      }
    });
  },

  bindCopyPaste(panel, isSidePanel = false) {
    const toggle = panel.querySelector('#ns-copypaste');
    if (!toggle) return;
    const label = toggle.closest('label');
    const msgEl = panel.querySelector('.ns-copypaste-msg');
    const showMsg = (text, kind = 'error') => {
      if (!msgEl) return;
      if (!text) {
        msgEl.textContent = '';
        msgEl.hidden = true;
        delete msgEl.dataset.kind;
        return;
      }
      msgEl.textContent = text;
      msgEl.dataset.kind = kind;
      msgEl.hidden = false;
    };
    const getOrigin = url => {
      if (typeof url !== 'string') return '';
      try {
        const u = new URL(url);
        if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
        if (u.protocol === 'file:') return u.href.split(/[?#]/)[0];
        return '';
      } catch {
        return '';
      }
    };
    let currentTabId = null;
    let currentOrigin = isSidePanel ? '' : getOrigin(location.href);
    let tabsMap = {};
    let isUpdating = false;

    const render = () => {
      if (!currentOrigin || currentTabId == null) {
        toggle.checked = false;
        toggle.disabled = true;
        if (label) label.title = 'Copy/paste is unavailable on this page';
      } else {
        toggle.disabled = isUpdating;
        toggle.checked = tabsMap[String(currentTabId)] === true;
        if (label) label.title = `Enable copy/paste on ${currentOrigin}`;
      }
    };

    const refreshActiveTab = () => {
      if (!isSidePanel) {
        chrome.runtime.sendMessage({ type: '_rf' }).then(state => {
          if (state && state.tabId != null) {
            currentTabId = state.tabId;
            currentOrigin = state.origin || getOrigin(location.href);
            if (state.active) tabsMap = { ...tabsMap, [String(state.tabId)]: true };
          }
          render();
        }).catch(() => render());
        return;
      }
      chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
        const tab = tabs?.[0];
        const nextTabId = tab?.id ?? null;
        const nextOrigin = getOrigin(tab?.url || '');
        if (nextTabId !== currentTabId || nextOrigin !== currentOrigin) showMsg('');
        currentTabId = nextTabId;
        currentOrigin = nextOrigin;
        render();
      });
    };

    toggle.disabled = true;
    chrome.storage.local.get({ copyPasteTabs: {} }, data => {
      tabsMap = (!chrome.runtime.lastError && data?.copyPasteTabs) || {};
      refreshActiveTab();
    });

    toggle.addEventListener('change', async () => {
      if (!currentOrigin || currentTabId == null) { toggle.checked = false; return; }
      const enabled = toggle.checked;
      const origin = currentOrigin;
      const tabId = currentTabId;
      showMsg('');
      isUpdating = true;
      toggle.disabled = true;
      try {
        const res = await chrome.runtime.sendMessage({ type: '_re', enabled, origin, tabId });
        if (tabId !== currentTabId || origin !== currentOrigin) return;
        if (!res?.success) {
          toggle.checked = !enabled;
          showMsg(res?.error || `Could not ${enabled ? 'enable' : 'disable'} copy/paste on this page.`);
        } else if (res.warning) {
          showMsg(res.warning, 'warning');
        }
      } catch {
        if (tabId !== currentTabId || origin !== currentOrigin) return;
        toggle.checked = !enabled;
        showMsg('Extension was updated or disconnected. Refresh this page and try again.');
      } finally {
        isUpdating = false;
        render();
      }
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.copyPasteTabs) {
        tabsMap = changes.copyPasteTabs.newValue || {};
        render();
      }
    });

    if (isSidePanel) {
      chrome.tabs.onActivated.addListener(refreshActiveTab);
      chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
        if (tab?.active && (changeInfo.url || changeInfo.status === 'complete')) refreshActiveTab();
      });
    }
  },

  async addPageContext(panel, message, extract, model) {
    const toggle = panel.querySelector('#ns-context');
    if (toggle.disabled || !toggle.checked) return '';
    const visuals = !message.image && !message.attachmentName;
    const page = await extract(visuals);
    if(page.blocked)return "Page context was blocked.\n\n";
    const url = (page.url || '').split(/[?#]/)[0];
    message.content = [
      '=== PAGE CONTENT ===', page.title || '', url,
      page.content || '[No readable page content]', '=== END PAGE ===',
      message.image ? 'Use the attached image for visible questions, even when the text extraction marks an image unavailable. Never guess unreadable questions.' : '',
      'User request: ' + message.content
    ].join('\n');
    if (visuals && page.image) {
      if(this.textOnly.has(model))throw Error('This page includes images. Choose a vision model or turn off page context to ask about text alone.');
      message.image = page.image;
    }
    if (!visuals && message.image) return '';
    if (visuals && (page.missing || (!page.content && !page.image)))
      return 'Some visuals were unavailable. Attach a visible crop with Tools → Select screen area.\n\n';
    if (page.truncated) return 'Using excerpts from a long page.\n\n';
    return page.content || message.image ? '' : 'No readable page text.\n\n';
  },


  candidates: {
    openrouter: [['google/gemma-4-31b-it:free', 'Gemma 4 31B (free)']],
    nvidia: [['nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', 'Nemotron 3 Nano Omni']]
  },

  restoreChecks(panel, checks = {}) {
    for (const [provider, entries] of Object.entries(this.candidates)) {
      const catalog = this.PROVIDERS[provider];
      catalog.models = catalog.models.filter(m => !entries.includes(m));
      for (const entry of entries) {
        if (checks[entry[0]] > Date.now() - 86400000) catalog.models.push(entry);
      }
    }
    delete panel.querySelector('#ns-checks').dataset.provider;
  },

  modelChecks(panel, provider, refresh) {
    const row = panel.querySelector('#ns-checks');
    if (row.dataset.provider === provider) return;
    row.dataset.provider = provider;
    row.replaceChildren();
    const models = this.PROVIDERS[provider]?.models || [];
    const pending = (this.candidates[provider] || []).filter(([id]) => !models.some(([m]) => m === id));
    row.hidden = !pending.length;
    for (const entry of pending) {
      const [model, label] = entry;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Test ' + label;
      button.title = 'Uses API quota for one synthetic image and text check. Account charges may apply.';
      button.onclick = async () => {
        button.disabled = true;
        button.textContent = 'Testing ' + label + '…';
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 360;
          canvas.height = 120;
          const ctx = canvas.getContext('2d');
          const colors = ['red', 'blue', 'green', 'yellow'];
          const expected = Array.from({ length: 3 }, (_, i) => {
            const color = colors[Math.floor(Math.random() * colors.length)];
            ctx.fillStyle = color;
            ctx.fillRect(i * 120, 0, 118, 120);
            return color;
          });
          const result = await chrome.runtime.sendMessage({ type: '_r6', payload: { testStream: true,
            provider, model, messages: [{ role: 'user', image: canvas.toDataURL(),
              content: 'Name the three squares from left to right. Reply with just three space-separated words from red blue green yellow. Repeats allowed.' }]
          } });
          if (!row.contains(button)) return;
          if (!result?.success || result.response.trim().toLowerCase() !== expected.join(' ')) {
            throw new Error(result?.error || 'Image check failed');
          }
          models.push(entry);
          delete row.dataset.provider;
          refresh();
          const select = panel.querySelector('#nagasai-model-select');
          select.value = model;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          if (chrome.storage?.local) {
            const { visionChecks = {} } = await chrome.storage.local.get('visionChecks');
            await chrome.storage.local.set({ visionChecks: { ...visionChecks, [model]: Date.now() } });
          }
        } catch (error) {
          button.disabled = false;
          button.textContent = 'Retry ' + label;
          button.title = error.message;
        }
      };
      row.append(button);
    }
  },

  positionAnswer(container) {
    const answer = container.querySelector('.nagasai-msg--assistant:last-child');
    if (!answer) return;
    // The chat viewport is the offset parent. Ignore the slide-in transform.
    container.scrollTop = answer.offsetTop - 10;
  },

  formatMessage: function (text) {
    if (!text || typeof text !== 'string') return '';
    let html = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    
    // Parse Markdown (Code blocks)
    const blocks = [];
    html = html.replace(/```([a-z0-9+#_.-]*)[ \t]*\r?\n([\s\S]*?)```/gi, (match, lang, code) => {
      lang = lang || 'code';
      const copyIcon = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`;
      blocks.push(`<div class="nagasai-code-wrapper">
  <div class="nagasai-code-header">
    <span class="nagasai-code-lang">${lang}</span>
    <button class="nagasai-copy-btn">${copyIcon} Copy</button>
  </div>
  <pre class="nagasai-code"><code>${code}</code></pre>
</div>`);
      return `<ns-block-${blocks.length - 1}>`;
    });

    // Compact prose without changing indentation or blank lines inside code.
    html = html.trim().replace(/\r\n?/g, '\n').replace(/\n(?:[ \t]*\n){2,}/g, '\n\n');
    // Inline code, Bold, Lists
    html = html.replace(/`([^`\n]+)`/g, '<code style="background:rgba(128,128,128,0.2);padding:2px 4px;border-radius:3px;">$1</code>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/^[-*]\s+(.*)$/gm, '<li>$1</li>');
    html = html.replace(/(<li>.*<\/li>(?:\n<li>.*<\/li>)*)/g, '<ul style="margin:4px 0;padding-left:20px;">$1</ul>');

    html = html.replace(/(?<!\s)\s*<ns-block-(\d+)>\s*/g, (_, index) => blocks[index]);
    return `<div style="white-space: pre-wrap; word-wrap: break-word; line-height: 1.5;">${html}</div>`;
  },

  async copyResponseCode(button) {
    const code = button.closest('.nagasai-code-wrapper')?.querySelector('pre code');
    if (!code || button.disabled) return;
    const original = [...button.childNodes];
    button.disabled = true;
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = 'Copied!';
      button.classList.add('copied');
    } catch {
      button.textContent = 'Copy failed';
    } finally {
      setTimeout(() => {
        button.replaceChildren(...original);
        button.classList.remove('copied');
        button.disabled = false;
      }, 2000);
    }
  },

  keyRow(id,label) {
    return `<div class="nagasai-key-group ns-provider-key">
      <label for="nagasai-key-${id}">${label}</label>
      <input type="password" autocomplete="off" id="nagasai-key-${id}" placeholder="Paste key" />
      <a href="${this.PROVIDERS[id].keyUrl}" target="_blank" rel="noopener noreferrer" aria-label="Get ${label} API key">Get key ↗</a>
    </div>`;
  },

  buildPanelHTML: function (isSidePanel) {
    return `
    <div id="nagasai-panel" data-ns="panel" style="display: none;">
      <div id="nagasai-header">
        <div class="nagasai-header-left">
          <div class="nagasai-logo-pulse"></div>
          <span class="nagasai-title">NagaSai AI</span>
          <span class="nagasai-ai-badge">AI</span>
        </div>
        <div class="nagasai-header-right">
          <button id="nagasai-privacy-btn" class="nagasai-icon-btn" title="Privacy Mode — hide from screen share (click S to restore)">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
          </button>
          <button id="nagasai-theme-btn" class="nagasai-icon-btn" title="Toggle Theme">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>
          </button>
          ${isSidePanel ? `
          <button id="nagasai-floating-btn" class="nagasai-icon-btn" title="Switch to Floating panel">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><rect x="10" y="10" width="11" height="11" rx="2" fill="var(--ns-bg-panel)"/></svg>
          </button>
          ` : `
          <button id="nagasai-sidepanel-btn" class="nagasai-icon-btn" title="Open in Side Panel">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="15" y1="3" x2="15" y2="21"></line></svg>
          </button>
          `}
          <button id="nagasai-clear" class="nagasai-icon-btn" title="Delete this chat">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>
          </button>
          <button id="nagasai-export-btn" class="nagasai-icon-btn" title="Export Chat">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
          </button>
          <button id="nagasai-settings-btn" class="nagasai-icon-btn" title="Settings">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg>
          </button>
          <button id="nagasai-close" class="nagasai-icon-btn" title="Close">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
      </div>

      <div id="nagasai-toolbar" style="display:none;">
      </div>

      <div id="nagasai-chat-screen">
        <div class="nagasai-model-bar">
          <div class="nagasai-select-wrap">
            <label for="nagasai-provider-select">Provider</label>
            <select id="nagasai-provider-select" class="nagasai-select"></select>
          </div>
          <div class="nagasai-select-wrap">
            <label for="nagasai-model-select">Model</label>
            <select id="nagasai-model-select" class="nagasai-select"></select>
          </div>
        </div>
        <div id="nagasai-messages" class="nagasai-messages"></div>
        <div class="nagasai-input-row">
          <div id="nagasai-screenshot-preview-wrap" class="nagasai-screenshot-preview-wrap">
            <img id="nagasai-screenshot-preview" class="nagasai-screenshot-preview" src="" />
            <button id="nagasai-remove-screenshot-btn" class="nagasai-remove-screenshot-btn">✕</button>
          </div>
          <div class="nagasai-input-controls">
            <input type="file" multiple id="nagasai-file-upload" accept="image/*,.pdf,.docx,.txt,.csv,.md,.xlsx,.pptx,.json,.log" style="display: none;" />
            <button id="nagasai-upload-btn" class="nagasai-screenshot-btn" title="Upload File or Image">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
            </button>
            <button id="nagasai-screenshot-btn" class="nagasai-screenshot-btn" title="Attach Screenshot">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>
            </button>
            <textarea id="nagasai-input" class="nagasai-input" placeholder="Ask a question…" rows="1"></textarea>
            <button id="nagasai-mic-btn" class="nagasai-mic-btn" title="Voice input — click to start, click again to stop">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
            </button>
            <button id="nagasai-send-btn" class="nagasai-send-btn" title="Send (Enter)">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
            </button>
          </div>
          <div class="ns-context-row">
            <label class="ns-context" title="Include loaded page text and images on every send. Turn off to save quota.">
              <input type="checkbox" role="switch" id="ns-context" checked />
              Include page context
            </label>
            <label class="ns-context" title="Enable copy/paste on the page">
              <input type="checkbox" role="switch" id="ns-copypaste" />
              copy/paste
            </label>
          </div>
          <div class="ns-copypaste-msg" role="alert" hidden></div>
        </div>
      </div>

      <div id="nagasai-settings-screen">
        <div class="nagasai-settings-wrap">
          <details class="ns-guide ns-keys">
            <summary>API keys <small data-key-status></small></summary>
            <div class="nagasai-keys-form">
              <div class="ns-key-actions">
                <button type="button" id="nagasai-save-keys-btn">Save keys</button>
                <span id="nagasai-keys-msg" role="status" style="display:none"></span>
              </div>
              <strong>Free tier</strong>
              ${this.keyRow("google","Gemini")}
              ${this.keyRow("groq","Groq")}
              <strong>Free and paid</strong>
              ${this.keyRow("openrouter","OpenRouter")}
              <strong>Paid · API credits or billing</strong>
              ${this.keyRow("openai","OpenAI")}
              ${this.keyRow("anthropic","Claude")}
              <strong>Check plan</strong>
              ${this.keyRow("nvidia","NVIDIA")}
              <div id="ns-checks" hidden></div>
              <details class="ns-custom"><summary>Custom or local server</summary>
                <div class="nagasai-key-group"><label for="nagasai-key-customurl">Server URL</label>
                  <input type="text" id="nagasai-key-customurl" placeholder="http://localhost:1234/v1/chat/completions" /></div>
                <div class="nagasai-key-group"><label for="nagasai-key-custom">API key (optional)</label>
                  <input type="password" autocomplete="off" id="nagasai-key-custom" placeholder="Paste key" /></div>
                <div class="nagasai-key-group"><label for="nagasai-key-custommodel">Model name (optional)</label>
                  <input type="text" id="nagasai-key-custommodel" placeholder="Model ID" /></div>
              </details>
              <fieldset class="ns-storage"><legend>Where to save keys</legend>
                <label><input type="radio" id="ns-device" name="ns-location" checked> This device only</label>
                <label><input type="radio" id="ns-sync" name="ns-location"> Chrome Sync</label>
                <small data-sync-warning hidden>Saving here removes the synced copy.</small>
              </fieldset>
              <div class="nagasai-key-group ns-quick">
                <label for="nagasai-key-smart">Quick setup · detect provider</label>
                <input type="password" autocomplete="off" id="nagasai-key-smart" placeholder="Paste one API key" />
              </div>
            </div>
          </details>
          ${isSidePanel ? "" : `<label class="ns-opacity">Panel opacity <input type="range" id="nagasai-pref-opacity" min="0.2" max="1" step="0.05" value="1" /></label>`}
        </div>
      </div>
    </div>`;
  }
};
