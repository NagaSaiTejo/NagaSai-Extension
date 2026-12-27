// Manual only. The browser captures viewports, so assemble non-overlapping rows locally.
window.NagaSaiShared.captureFullPage = async function (capture) {
  const doc=document.scrollingElement;
  const {scrollX:x,scrollY:y,innerWidth:vw,innerHeight:vh}=window;
  const width=doc.clientWidth, step=doc.clientHeight, height=doc.scrollHeight;
  const url=location.href;
  if(!width || !step || doc.scrollWidth>width+2 || height>step*20)
    throw Error('Page is too wide or long. Use Select screen area for individual questions.');
  const scale=Math.min(devicePixelRatio,1600/width,15000/height,Math.sqrt(12000000/(width*height)));
  const canvas=document.createElement('canvas');
  canvas.width=Math.round(width*scale);
  canvas.height=Math.round(height*scale);
  const pen=canvas.getContext('2d',{alpha:false});
  const check=top=>{
    if(document.hidden || location.href!==url || innerWidth!==vw || innerHeight!==vh ||
       doc.scrollHeight!==height || doc.clientWidth!==width || Math.abs(scrollY-top)>1)
      throw Error('Page changed during capture. Let it finish loading and try again.');
  };
  try {
    for(let start=0;start<height;start+=step){
      const top=Math.min(start,height-step);
      window.scrollTo({left:0,top,behavior:'instant'});
      await new Promise(resolve=>setTimeout(resolve,start?560:220));
      check(top);
      const frame=new Image();
      frame.src=await capture();
      await frame.decode();
      check(top);
      const end=Math.min(height,start+step);
      const dy=Math.round(start*scale);
      pen.drawImage(frame,0,(start-top)*frame.height/vh,width*frame.width/vw,(end-start)*frame.height/vh,
        0,dy,canvas.width,Math.round(end*scale)-dy);
    }
    const image=canvas.toDataURL('image/jpeg',0.9);
    if(image.length<32 || image.length>5200000)throw Error('Screenshot too large. Select a smaller area.');
    return image;
  } finally {
    window.scrollTo({left:x,top:y,behavior:'instant'});
    canvas.width=0;
  }
};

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

// Read the rendered DOM in document order without scrolling or fetching resources.
// Rasterize inline diagrams as images without resolving external references.
window.NagaSaiShared.readVisualPage = async function (launcher) {
  // Wait briefly for in-flight images, without triggering lazy loads or scrolling.
  const pending=Array.from(document.images).filter(img=>!img.complete && img.loading!=='lazy' && img.currentSrc).slice(0,12);
  if(pending.length)await Promise.race([
    Promise.allSettled(pending.map(img=>img.decode())),
    new Promise(resolve=>setTimeout(resolve,650))
  ]);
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
  const tiles=[];
  let count = 0, missing = 0, text = '';
  const seen = new Map();
  function visual(node) {
    const box = node.getBoundingClientRect();
    if (box.width < 36 || box.height < 16) return;
    if (node.matches('img') && (node.closest('header,[role=banner]') && box.height<90 ||
        /\b(logo|avatar|favicon)\b/i.test(node.alt) && box.height<100)) return;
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
        const scale = Math.min(704 / w, 600 / h, 2);
        tile.height = Math.max(320,Math.ceil(h*scale)+40);
        const pen = tile.getContext('2d');
        pen.fillStyle = 'white';
        pen.fillRect(0, 0, 720, tile.height);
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
    sheet.width=count===1?720:1440;
    const heights=tiles.filter((_,i)=>i%2===0).map((tile,i)=>Math.max(tile.height,tiles[i*2+1]?.height||0));
    sheet.height=heights.reduce((a,b)=>a+b,0);
    const ctx=sheet.getContext('2d');
    ctx.fillStyle='white';
    ctx.fillRect(0,0,sheet.width,sheet.height);
    let y=0;
    tiles.forEach((tile,i)=>{
      ctx.drawImage(tile,i%2*720,y);
      if(i%2)y+=heights[Math.floor(i/2)];
      tile.width=0;
    });
    image=sheet.toDataURL('image/jpeg',0.9);
  }
  const truncated = text.length >= 64000;
  return { content: text.slice(0, 64000).trim() + (truncated ? ' [Page truncated]' : ''), image, missing, truncated };
};
