// 撮影の記録。端末内のデータベース（IndexedDB）への保存と、書き出したZIPの読み取り
// list: 一覧の1行 {id,name,date,kind,n,done,geo,thumb,sizes}  file: 中身 [記録のid, ファイル名] → ArrayBuffer
const Store=(()=>{
let db=null;
const wait=r=>new Promise((ok,no)=>{ r.onsuccess=()=>ok(r.result); r.onerror=()=>no(r.error); });
function open() { return db||=new Promise((ok,no)=>{ const r=indexedDB.open('capture',1); r.onupgradeneeded=()=>{ r.result.createObjectStore('list',{keyPath:'id'}); r.result.createObjectStore('file'); }; r.onsuccess=()=>{ const d=r.result; d.onversionchange=()=>{ d.close(); db=null; }; d.onclose=()=>{ db=null; }; ok(d); }; r.onerror=()=>{ db=null; no(r.error); }; }); }
// すべて書けたか、何も書かないかのどちらかにする
async function tx(mode,f) { const d=await open(),t=d.transaction(['list','file'],mode),end=new Promise((ok,no)=>{ t.oncomplete=ok; t.onabort=()=>no(t.error||new Error('中断')); }); end.catch(()=>{}); let v; try{ v=await f(t.objectStore('list'),t.objectStore('file')); }catch(e){ try{ t.abort(); }catch{} throw t.error||e; } await end; return v; }
const span=id=>IDBKeyRange.bound([id],[id,[]]);
const list=()=>tx('readonly',l=>wait(l.getAll())).then(a=>a.sort((x,y)=>y.date-x.date));
const get=id=>tx('readonly',l=>wait(l.get(id)));
// rowは変える項目だけを渡す。filesは[名前,Uint8Array]
const put=(row,files)=>tx('readwrite',async(l,f)=>{ const old=await wait(l.get(row.id))||{},sizes={...old.sizes}; for(const[n,b]of files){ f.put(b.buffer.byteLength===b.byteLength?b.buffer:b.slice().buffer,[row.id,n]); sizes[n]=b.byteLength; } l.put({...old,...row,sizes}); });
const files=id=>tx('readonly',async(_,f)=>{ const[k,v]=await Promise.all([wait(f.getAllKeys(span(id))),wait(f.getAll(span(id)))]); return new Map(k.map((q,i)=>[q[1],new Uint8Array(v[i])])); });
const del=id=>tx('readwrite',(l,f)=>{ l.delete(id); f.delete(span(id)); });

// ZIPの読み取り。別のアプリで圧縮し直した物や、フォルダーに入った物も読む
async function unzip(blob) {
  const b=new Uint8Array(await blob.arrayBuffer()),d=new DataView(b.buffer),M=new Map(); let e=b.length-22; while(e>=0&&d.getUint32(e,true)!==0x06054b50)e--; if(e<0)throw new Error('ZIPではない'); let total=0;
  for(let i=0,p=d.getUint32(e+16,true),n=d.getUint16(e+10,true);i<n;i++){ if(d.getUint32(p,true)!==0x02014b50)throw new Error('壊れている'); const way=d.getUint16(p+10,true),size=d.getUint32(p+20,true),full=d.getUint32(p+24,true),nl=d.getUint16(p+28,true),at=d.getUint32(p+42,true),name=new TextDecoder().decode(b.subarray(p+46,p+46+nl)); p+=46+nl+d.getUint16(p+30,true)+d.getUint16(p+32,true); if(name.endsWith('/'))continue;
    if((total+=full)>1e9)throw new Error('大きすぎる'); const s=at+30+d.getUint16(at+26,true)+d.getUint16(at+28,true); let q=b.slice(s,s+size); if(way===8)q=new Uint8Array(await new Response(new Blob([q]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); else if(way)throw new Error('読めない圧縮'); if(q.length!==full)throw new Error('途中で切れている'); M.set(name,q); }
  const r=[...M.keys()].find(k=>/(^|\/)record\.json$/.test(k)&&!k.startsWith('__MACOSX')); if(!r)throw new Error('記録ではない'); const h=r.slice(0,-11); return new Map([...M].filter(([k])=>k.startsWith(h)).map(([k,v])=>[k.slice(h.length),v]));
}

/* ---------- 中身の詰め方 ---------- */
const join=a=>{ const B=a.map(v=>new Uint8Array(v.buffer,v.byteOffset,v.byteLength)),o=new Uint8Array(B.reduce((s,b)=>s+b.length,0)); let p=0; for(const b of B){ o.set(b,p); p+=b.length; } return o; };
const meshPack=m=>join([m.pos,m.nor,m.uv,m.idx,m.est]);
function meshOpen(b,nv,ni) { if(!(nv>0&&ni>0)||b.length!==nv*33+ni*4)throw new Error('面のデータが合わない'); let p=0; const a=(T,n)=>{ const v=new T(b.slice(p,p+n*T.BYTES_PER_ELEMENT).buffer); p+=n*T.BYTES_PER_ELEMENT; return v; }; const m={pos:a(Float32Array,nv*3),nor:a(Float32Array,nv*3),uv:a(Float32Array,nv*2),idx:a(Uint32Array,ni),est:a(Uint8Array,nv)}; for(const i of m.idx)if(i>=nv)throw new Error('面のデータが合わない'); return m; }
// 点の位置は、軸ごとの範囲を65535等分した値で持つ
function pointPack(pos,col) { const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9]; for(let i=0;i<pos.length;i++){ const k=i%3; if(pos[i]<lo[k])lo[k]=pos[i]; if(pos[i]>hi[k])hi[k]=pos[i]; } const q=new Uint16Array(pos.length); for(let i=0;i<pos.length;i++){ const k=i%3; q[i]=Math.round((pos[i]-lo[k])/(hi[k]-lo[k]||1)*65535); } return{b:join([q,col]),lo,hi}; }
function pointOpen(b,{lo,hi}) { const n=b.length/3; if(n%3)throw new Error('点のデータが合わない'); const q=new Uint16Array(b.slice(0,n*2).buffer),pos=new Float32Array(n); for(let i=0;i<n;i++){ const k=i%3; pos[i]=lo[k]+q[i]/65535*(hi[k]-lo[k]); } return{pos,col:b.slice(n*2)}; }
const text=o=>new TextEncoder().encode(JSON.stringify(o,(_,v)=>ArrayBuffer.isView(v)?Array.from(v,q=>+q.toPrecision(7)):v)), parse=b=>JSON.parse(new TextDecoder().decode(b));
return{list,get,put,files,del,unzip,meshPack,meshOpen,pointPack,pointOpen,text,parse}; })();
if(typeof module!=='undefined')module.exports=Store;
