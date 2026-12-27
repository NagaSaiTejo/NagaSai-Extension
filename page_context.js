// Keep the original preview intact. Only split the outgoing copy for multi-image APIs.
window.NagaSaiShared.pageSections=async function(source){
  const image=new Image();
  image.src=source;
  await image.decode();
  if(image.height<=Math.max(2000,image.width*2))return [source];
  const count=Math.min(8,Math.ceil(image.height/1700));
  const canvas=document.createElement('canvas');
  canvas.width=image.width;
  const ctx=canvas.getContext('2d');
  const sections=[];
  try {
    for(let i=0;i<count;i++){
      const top=Math.max(0,Math.floor(i*image.height/count)-64);
      const end=Math.min(image.height,Math.floor((i+1)*image.height/count)+64);
      canvas.height=end-top;
      ctx.drawImage(image,0,-top);
      const part=canvas.toDataURL('image/jpeg',0.92);
      if(!part.startsWith('data:image/jpeg;base64,'))return [source];
      sections.push(part);
    }
    return sections;
  }finally{canvas.width=0;}
};

// Read in document order without scrolling or modifying the live page.
// Rasterize inline diagrams as images without resolving external references.
window.NagaSaiShared.readVisualPage = async function (launcher) {
  // Wait briefly for in-flight images, without triggering lazy loads or scrolling.
  const pending=Array.from(document.images).filter(img=>!img.complete && img.loading!=='lazy' && img.currentSrc).slice(0,24);
  if(pending.length)await Promise.race([
    Promise.allSettled(pending.map(img=>img.decode())),
    new Promise(resolve=>setTimeout(resolve,650))
  ]);
  const diagrams = new Map();
  // Some sites display empty SVG placeholders until a picture enters the viewport.
  // Resolve only same-origin static images. Never forward credentials or follow redirects.
  const lazy=new Map();
  const placeholders=new Set();
  for(const el of document.querySelectorAll('img[data-src],img[loading="lazy"]')){
    const source=el.currentSrc || el.src;
    if(el.naturalWidth>2 && !/^data:image\/svg\+xml/i.test(source))continue;
    const r=el.getBoundingClientRect();
    if(r.width<80 || r.height<40 || el.closest('nav,footer,header,[hidden],[inert],[contenteditable]') ||
       !el.checkVisibility?.({opacityProperty:true,visibilityProperty:true}))continue;
    const raw=el.dataset.src || source;
    if(!raw || raw===source && el.complete)continue;
    placeholders.add(el);
    let url;
    try {url=new URL(raw,document.baseURI);} catch {continue;}
    if(url.origin!==location.origin || !/^https?:$/.test(url.protocol) || url.username || url.password ||
       url.search || url.hash || !/\.(png|jpe?g|webp|gif|avif)$/i.test(url.pathname))continue;
    if(lazy.size>=8 && !lazy.has(url.href))continue;
    if(!lazy.has(url.href))lazy.set(url.href,[]);
    lazy.get(url.href).push(el);
  }
  await Promise.allSettled(Array.from(lazy,async ([url,elements])=>{
    const res=await fetch(url,{mode:'same-origin',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(3500)});
    if(!res.ok || !/^image\/(png|jpeg|webp|gif|avif)\b/i.test(res.headers.get('content-type')||''))return;
    const reader=res.body.getReader(), chunks=[];
    let size=0;
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>2000000){await reader.cancel();return;}
      chunks.push(value);
    }
    const blob=new Blob(chunks,{type:res.headers.get('content-type')});
    const img=new Image();
    img.src=URL.createObjectURL(blob);
    try {
      await img.decode();
      for(const el of elements)diagrams.set(el,img);
    }finally{URL.revokeObjectURL(img.src);}
  }));
  for(const el of placeholders)if(!diagrams.has(el))diagrams.set(el,null);
  const visible = Array.from(document.querySelectorAll('svg')).filter(el=>{
    const r=el.getBoundingClientRect();
    return r.width>=80 && r.height>=36 && !el.closest('nav,footer,[hidden],svg svg');
  }).slice(0,24);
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
  const tiles=[];
  let count = 0, missing = 0, text = '';
  let shortened=false;
  function compact(){
    shortened=true;
    text=window.NagaSaiShared.relevant?.(text,'entire page',64000) ?? text.slice(0,64000);
  }
  const seen = new Map();
  function visual(node) {
    const box = node.getBoundingClientRect();
    if (box.width < 36 || box.height < 16) return;
    if (node.matches('img') && (node.closest('header,[role=banner]') && box.height<90 ||
        /\b(logo|avatar|favicon)\b/i.test(node.alt) && box.height<100)) return;
    const alt = node.alt ? ' ' + node.alt.slice(0, 200) : '';
    if(diagrams.get(node)===null){missing++;return '[Visual unavailable]'+alt;}
    node = diagrams.get(node) || node;
    const src = node.currentSrc || node;
    if (seen.has(src)) return '[Image ' + seen.get(src) + ']' + alt;
    if (visuals && count < 24 && node.matches('img,canvas')) {
      try {
        const w = node.naturalWidth || node.width;
        const h = node.naturalHeight || node.height;
        if (!w || !h || node.complete === false) throw Error();
        // Isolate cross-origin failures so one tainted image cannot spoil the sheet.
        const tile = document.createElement('canvas');
        // Preserve source pixels for small diagrams and avoid billing for empty padding.
        const scale=Math.min(704/w,600/h,/worksheet|exercise|question|quiz/i.test(alt)?2:1);
        tile.width=Math.max(120,Math.ceil(w*scale)+16);
        tile.height=Math.ceil(h*scale)+40;
        const pen = tile.getContext('2d');
        pen.fillStyle = 'white';
        pen.fillRect(0, 0, tile.width, tile.height);
        pen.fillStyle = '#142746';
        pen.font = 'bold 20px sans-serif';
        pen.fillText('Image ' + (count + 1), 8, 23);
        pen.drawImage(node, 8, 32, w * scale, h * scale);
        pen.getImageData(0, 0, 1, 1);
        tiles.push(tile);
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
    while ((n = walker.nextNode())) {
      if(text.length>256000)compact();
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
    sheet.width=Math.max(...tiles.map((tile,i)=>i%2?tile.width+tiles[i-1].width:tile.width));
    const heights=tiles.filter((_,i)=>i%2===0).map((tile,i)=>Math.max(tile.height,tiles[i*2+1]?.height||0));
    sheet.height=heights.reduce((a,b)=>a+b,0);
    const ctx=sheet.getContext('2d');
    ctx.fillStyle='white';
    ctx.fillRect(0,0,sheet.width,sheet.height);
    let y=0,x=0;
    tiles.forEach((tile,i)=>{
      ctx.drawImage(tile,i%2?x:0,y);
      x=tile.width;
      if(i%2)y+=heights[Math.floor(i/2)];
      tile.width=0;
    });
    image=sheet.toDataURL('image/jpeg',0.9);
  }
  const truncated = shortened || text.length > 64000;
  // Retain question markers and their neighbours even after a long article.
  if(text.length>64000)compact();
  return { content: text.slice(0, 64000).trim() + (truncated ? ' [Page truncated]' : ''), image, missing, truncated };
};
