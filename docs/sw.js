// 圏外でも開けるように、本体を端末へ保存する。VERSIONはFILESの中身から決まる。docsを変えたら node tools/stamp.js を実行する
const VERSION='9256e1c077eb';
const FILES=['index.html','manifest.webmanifest','icon/180.png','icon/192.png','icon/512.png','js/app.js','js/core.js','js/edit.js','js/fast.js','js/jpeg.js','js/mesh.js','js/pano.js','js/sense.js','js/shape.js','js/store.js'];
const CORE='core-'+VERSION,DEMO='demo',at=p=>new URL(p,self.registration.scope).href;
// 全部を取り直し、中身が版と合うときだけ保存する。配信の切り替わり中に新旧が混ざると合わず、次に開いたときにやり直す
async function store() {
  const R=await Promise.all(FILES.map(f=>fetch(at(f),{cache:'reload'}))); if(R.some(r=>!r.ok))throw new Error('取得できない');
  const B=await Promise.all(R.map(r=>r.clone().arrayBuffer())),all=new Uint8Array(B.reduce((s,b)=>s+b.byteLength,0)); let o=0; for(const b of B){ all.set(new Uint8Array(b),o); o+=b.byteLength; }
  const h=[...new Uint8Array(await crypto.subtle.digest('SHA-256',all))].map(v=>v.toString(16).padStart(2,'0')).join('').slice(0,12); if(h!==VERSION)throw new Error('版が合わない');
  const c=await caches.open(CORE); await Promise.all(FILES.map((f,i)=>c.put(at(f),R[i])));
}
self.addEventListener('install',e=>e.waitUntil(store()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{ for(const k of await caches.keys())if(k.startsWith('core-')&&k!==CORE)await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener('message',e=>{ if(e.data==='update')self.skipWaiting(); if(e.data==='version')e.ports[0].postMessage(VERSION); });
self.addEventListener('fetch',e=>{ const q=e.request,u=new URL(q.url); if(q.method!=='GET'||!u.href.startsWith(self.registration.scope))return;
  const p=u.pathname.slice(new URL(self.registration.scope).pathname.length)||'index.html';
  if(FILES.includes(p))e.respondWith((async()=>await(await caches.open(CORE)).match(at(p))||fetch(q))());
  else if(/^(box|room|pano|sample|demo)\//.test(p))e.respondWith((async()=>{ const c=await caches.open(DEMO); try{ const r=await fetch(q); if(r.status===200)e.waitUntil(c.put(at(p),r.clone()).catch(()=>{})); return r; }catch(x){ const r=await c.match(at(p)); if(r)return r; throw x; } })()); // デモは開いたときに保存する
});
