// Read the rendered DOM in document order without scrolling or fetching resources.
// Rasterize inline diagrams as images without resolving external references.
window.NagaSaiShared.readVisualPage = async function (launcher) {
  const diagrams = new Map();
  const visible = Array.from(document.querySelectorAll('svg')).filter(el=>{
    const r=el.getBoundingClientRect();
    return r.width>=80 && r.height>=36 && !el.closest('nav,footer,[hidden],svg svg');
  }).slice(0,12);
  await Promise.all(visible.map(async el=>{
    if(el.querySelectorAll('*').length>1500)return;
    const copy=el.cloneNode(true);
    copy.querySelectorAll('script,style,foreignObject,image,animate,set').forEach(n=>n.remove());
    for(const node of [copy,...copy.querySelectorAll('*')]){
      for(const attr of [...node.attributes]){
        if(/^on/i.test(attr.name) || (attr.localName==='href' && !attr.value.startsWith('#')) ||
           /url\(\s*[^#]/i.test(attr.value))node.removeAttributeNode(attr);
      }
    }
    const rect=el.getBoundingClientRect();
    copy.setAttribute('width',Math.min(1400,rect.width));
    copy.setAttribute('height',Math.min(800,rect.height));
    const xml=new XMLSerializer().serializeToString(copy);
    if(xml.length>300000)return;
    const img=new Image();
    img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(xml);
    try { await img.decode(); diagrams.set(el,img); } catch {}
  }));
  return window.NagaSaiShared.readPage(true,launcher,diagrams);
};

window.NagaSaiShared.readPage = function (visuals, launcher, diagrams = new Map()) {
  const sheet = document.createElement('canvas');
  sheet.width = 1440;
  sheet.height = 1920;
  let ctx, count = 0, missing = 0, text = '';
  const seen = new Map();
  function visual(node) {
    const box = node.getBoundingClientRect();
    if (box.width < 36 || box.height < 16) return;
    const alt = node.alt ? ' ' + node.alt.slice(0, 200) : '';
    node = diagrams.get(node) || node;
    const src = node.currentSrc || node;
    if (seen.has(src)) return '[Image ' + seen.get(src) + ']' + alt;
    if (visuals && count < 12 && node.matches('img,canvas')) {
      try {
        const w = node.naturalWidth || node.width;
        const h = node.naturalHeight || node.height;
        if (!w || !h || node.complete === false) throw Error();
        // Isolate cross-origin failures so one tainted image cannot spoil the sheet.
        const tile = document.createElement('canvas');
        tile.width = 720;
        tile.height = 320;
        const pen = tile.getContext('2d');
        pen.fillStyle = 'white';
        pen.fillRect(0, 0, 720, 320);
        pen.fillStyle = '#142746';
        pen.font = 'bold 20px sans-serif';
        pen.fillText('Image ' + (count + 1), 8, 23);
        const scale = Math.min(704 / w, 280 / h, 2);
        pen.drawImage(node, 8, 32, w * scale, h * scale);
        pen.getImageData(0, 0, 1, 1);
        ctx ||= sheet.getContext('2d');
        ctx.drawImage(tile, count % 2 * 720, Math.floor(count / 2) * 320);
        seen.set(src, ++count);
        return '[Image ' + count + ']' + alt;
      } catch (_) { /* Unloaded or protected image. */ }
    }
    missing++;
    return '[Visual unavailable]' + alt;
  }
  function visit(body, depth) {
    if (!body) return;
    const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 3) return n.data.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        if (n === launcher || n.matches('#__pr_root__,script,style,noscript,template,input,textarea,select,[contenteditable],[autocomplete^="cc-"],nav,footer,[hidden],[role=navigation]')) return NodeFilter.FILTER_REJECT;
        const style = n.ownerDocument.defaultView.getComputedStyle(n);
        if (style.display === 'none' || style.opacity === '0') return NodeFilter.FILTER_REJECT;
        return n.matches('img,canvas,iframe,svg,math') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    let n;
    while (text.length < 64000 && (n = walker.nextNode())) {
      const el = n.nodeType === 3 ? n.parentElement : n;
      if (el.closest('svg,math') && (!el.matches('svg,math')||n.nodeType===3)) continue;
      if (el.ownerDocument.defaultView.getComputedStyle(el).visibility !== 'visible') continue;
      if(el.matches('math')) {
        text+=' [Equation '+(el.querySelector('annotation')?.textContent||el.getAttribute('alttext')||el.textContent).slice(0,600)+']';
      } else if(el.matches('svg')){
        const description=el.getAttribute('aria-label')||el.querySelector('title')?.textContent||
          Array.from(el.querySelectorAll('text')).map(t=>t.textContent).join(' ');
        if(description)text+=' [Diagram labels: '+description.slice(0,800)+']';
        if(diagrams.has(el))text+=' '+visual(el);
        else if(el.getBoundingClientRect().width>=80){text+=' [Diagram geometry unavailable]';missing++;}
      } else if (el.matches('iframe')) {
        if (depth < 3 && el.contentDocument?.body && !el.contentDocument.querySelector('input[type=password],input[autocomplete^="cc-"]')) visit(el.contentDocument.body, depth + 1);
        else if (el.clientWidth > 100 && el.clientHeight > 60) {
          text += ' [Frame unavailable]';
          missing++;
        }
      } else {
        const value = n.nodeType === 3 ? n.data.trim() : visual(n);
        if (value) text += ' ' + value.slice(0, 64001);
      }
    }
  }
  const transcript=document.querySelectorAll('ytd-transcript-segment-renderer, transcript-segment-view-model');
  if(transcript.length && /(^|\.)youtube\.com$/.test(location.hostname)) {
    text='Transcript:\n'+Array.from(transcript,n=>n.innerText).join('\n');
  } else visit(document.body, 0);
  let image = null;
  if (count) {
    const crop = document.createElement('canvas');
    crop.width = count === 1 ? 720 : 1440;
    crop.height = Math.ceil(count / 2) * 320;
    crop.getContext('2d').drawImage(sheet, 0, 0);
    image = crop.toDataURL('image/jpeg', 0.86);
  }
  const truncated = text.length >= 64000;
  return { content: text.slice(0, 64000).trim() + (truncated ? ' [Page truncated]' : ''), image, missing, truncated };
};
