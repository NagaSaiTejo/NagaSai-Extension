// Only read slide, worksheet and shared-string XML. Ignore embedded objects and macros.
(() => {
  const api = window.NagaSaiShared;
  async function office(file) {
    const bytes = new Uint8Array(await file.arrayBuffer()), view = new DataView(bytes.buffer);
    const u16 = i => view.getUint16(i,true), u32 = i => view.getUint32(i,true);
    let end = bytes.length-22;
    while (end>=0 && end>=bytes.length-65557 && u32(end)!==0x06054b50) end--;
    if (end<0 || u32(end)!==0x06054b50) throw Error('Invalid or encrypted Office document.');
    const files = [];
    let total=0, pos=u32(end+16);
    for (let i=0;i<u16(end+10);i++) {
      if (u32(pos)!==0x02014b50) throw Error('Unsupported Office archive.');
      const name = new TextDecoder().decode(bytes.subarray(pos+46,pos+46+u16(pos+28)));
      if (/^(xl\/(sharedStrings|worksheets\/sheet\d+)|ppt\/slides\/slide\d+)\.xml$/.test(name)) {
        const start=u32(pos+42);
        const offset=start+30+u16(start+26)+u16(start+28);
        const compressed=bytes.subarray(offset,offset+u32(pos+20));
        let stream = new Blob([compressed]).stream();
        if (u16(pos+10)===8) stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
        else if (u16(pos+10)!==0) throw Error('Unsupported compression.');
        const reader=stream.getReader(), chunks=[];
        while (true) {
          const {done,value}=await reader.read();
          if (done) break;
          total+=value.byteLength;
          if (total>12e6) {await reader.cancel();throw Error('Office content exceeds 12 MB.');}
          chunks.push(value);
        }
        const xml = await new Blob(chunks).text();
        if (/<!DOCTYPE/i.test(xml)) throw Error('Unsupported XML.');
        files.push([name,new DOMParser().parseFromString(xml,'application/xml')]);
      }
      pos+=46+u16(pos+28)+u16(pos+30)+u16(pos+32);
    }
    const strings = Array.from(files.find(([n])=>n.includes('sharedStrings'))?.[1].getElementsByTagNameNS('*','si') || [],n=>n.textContent);
    return files.sort(([a],[b])=>a.localeCompare(b,'en',{numeric:true})).map(([name,xml])=>{
      if (name.includes('sharedStrings')) return '';
      const slide = name.startsWith('ppt/');
      const values=Array.from(xml.getElementsByTagNameNS('*',slide?'t':'c'),n=>{
        if (slide) return n.textContent;
        const v=n.getElementsByTagNameNS('*','v')[0]?.textContent ?? n.textContent;
        return n.getAttribute('r')+'='+(n.getAttribute('t')==='s'?strings[Number(v)]:v);
      });
      return (slide?'Slide ':'Sheet ')+name.match(/\d+/)[0]+'\n'+values.join(' ');
    }).join('\n').trim();
  }

  function canvas(w,h) {
    const c=document.createElement('canvas');
    c.width=w; c.height=h;
    const ctx=c.getContext('2d');
    ctx.fillStyle='white'; ctx.fillRect(0,0,w,h);
    return c;
  }
  async function load(url) {
    const img = new Image();
    img.src=url;
    await img.decode();
    return img;
  }
  async function sheet(images) {
    if (!images.length) return null;
    const cols=images.length>2?2:1;
    const width=cols===1?1400:960;
    const tiles=await Promise.all(images.map(load));
    const height=Math.min(1380,Math.max(...tiles.map(i=>Math.ceil(i.height*Math.min(1,width/i.width)))));
    const c=canvas(width*cols,height*Math.ceil(images.length/cols));
    tiles.forEach((img,i)=>{
      const scale=Math.min(width/img.width,height/img.height,1);
      c.getContext('2d').drawImage(img,i%cols*width,Math.floor(i/cols)*height,img.width*scale,img.height*scale);
    });
    return c.toDataURL('image/jpeg',0.9);
  }

  api.readAttachments = async files => {
    if (!files.length || files.length>6 || files.reduce((a,b)=>a+b.size,0)>20e6) throw Error('Choose up to six files totaling 20 MB.');
    const images=[], texts=[];
    for (const file of files) {
      let text='';
      if (file.type.startsWith('image/')) {
        const url=URL.createObjectURL(file);
        try {
          const img=await load(url);
          const scale=Math.min(1,1600/Math.max(img.width,img.height));
          const c=canvas(Math.max(1,img.width*scale),Math.max(1,img.height*scale));
          c.getContext('2d').drawImage(img,0,0,c.width,c.height);
          images.push(c.toDataURL('image/jpeg',0.92));
        } finally { URL.revokeObjectURL(url); }
        text='Image '+images.length;
      } else if (/\.pdf$/i.test(file.name)) {
        const pdf=await pdfjsLib.getDocument({data:await file.arrayBuffer(),isEvalSupported:false}).promise;
        try {
          for(let i=1;i<=Math.min(60,pdf.numPages);i++) {
            const p=await pdf.getPage(i);
            let line=(await p.getTextContent()).items.map(t=>t.str).join(' ').trim();
            if (!line && images.length<6) {
              const v=p.getViewport({scale:1});
              const viewport=p.getViewport({scale:Math.min(2,1300/Math.max(v.width,v.height))});
              const c=canvas(viewport.width,viewport.height);
              await p.render({canvasContext:c.getContext('2d'),viewport}).promise;
              images.push(c.toDataURL('image/jpeg',0.9));
              line='Scanned page, image '+images.length;
            }
            text+='\nPage '+i+': '+(line||'[Scan omitted: image limit]');
            p.cleanup();
            if (text.length>24000 || i===60 && pdf.numPages>60) {text+='\n[Truncated]';break;}
          }
        } finally {await pdf.destroy();}
      } else if (/\.docx$/i.test(file.name)) {
        text=(await mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()})).value;
      } else if (/\.(xlsx|pptx)$/i.test(file.name)) text=await office(file);
      else if (/\.(txt|md|csv|json|log)$/i.test(file.name)) text=await file.slice(0,100000).text();
      else throw Error('Choose an image, PDF, DOCX, XLSX, PPTX or text file.');
      if (!text.trim()) throw Error('No readable text in '+file.name);
      texts.push('File: '+file.name+'\n'+text);
    }
    if(images.length>6) throw Error('Choose fewer scans or images (six maximum).');
    const limit=Math.floor(24000/files.length);
    return {name:files.map(f=>f.name).join(', '), image:await sheet(images),
      text:texts.map(t=>t.length>limit?t.slice(0,limit)+'\n[Truncated]':t).join('\n\n')};
  };

  // Selection happens on a local snapshot. Only the selected rectangle enters the draft.
  api.cropShot = async (root,url) => {
    const image=await load(url);
    const dialog=document.createElement('dialog');
    dialog.className='ns-crop';
    dialog.innerHTML='<p>Drag across the image to select an area. <button type="button">Cancel</button></p><div><i></i></div>';
    const frame=dialog.querySelector('div'), box=frame.querySelector('i');
    frame.append(image);
    root.append(dialog);
    dialog.showModal();
    return new Promise(resolve=>{
      function finish(value) {dialog.close();dialog.remove();resolve(value);}
      dialog.oncancel=e=>{e.preventDefault();finish(null);};
      dialog.querySelector('button').onclick=()=>finish(null);
      image.draggable=false;
      let start;
      function point(e) {
        const r=image.getBoundingClientRect();
        return [Math.max(0,Math.min(r.width,e.clientX-r.left)),Math.max(0,Math.min(r.height,e.clientY-r.top))];
      }
      frame.onpointerdown=e=>{
        if(e.button!==0)return;
        e.preventDefault();start=point(e);frame.setPointerCapture(e.pointerId);
      };
      frame.onpointermove=frame.onpointerup=e=>{
        if(!start)return;
        const [a,b]=point(e), [x,y]=start;
        const l=Math.min(a,x),t=Math.min(b,y),w=Math.abs(a-x),h=Math.abs(b-y);
        box.style.cssText='left:'+l+'px;top:'+t+'px;width:'+w+'px;height:'+h+'px';
        if(e.type!=='pointerup')return;
        start=null;
        if(w<5||h<5)return;
        const scale=image.naturalWidth/image.getBoundingClientRect().width;
        const c=canvas(Math.round(w*scale),Math.round(h*scale));
        c.getContext('2d').drawImage(image,l*scale,t*scale,c.width,c.height,0,0,c.width,c.height);
        finish(c.toDataURL('image/jpeg',0.94));
      };
    });
  };
})();
