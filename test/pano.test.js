// node test/pano.test.js  計算で作った球面の模様を、焦点距離の違うカメラで撮り、向き、焦点距離、合成した色が戻るかを調べる
const assert=require('assert'),P=require('../docs/js/pano.js'),core=require('../docs/js/core.js');
const pool=async(jobs,tick)=>jobs.map((j,i)=>{ const r=core.work(j); tick(i+1); return r; });
// 模様: 球面上の3次元の雑音。方向ごとに色が決まる
const hash=(x,y,z)=>{ let n=Math.imul(x,374761393)+Math.imul(y,668265263)+Math.imul(z,1440662683)|0; n=Math.imul(n^n>>>13,1274126177); return((n^n>>>16)&65535)/65535; }, noise=(x,y,z)=>{ const X=Math.floor(x),Y=Math.floor(y),Z=Math.floor(z),f=v=>v*v*(3-2*v),a=f(x-X),b=f(y-Y),c=f(z-Z); let r=0; for(let i=0;i<8;i++)r+=hash(X+(i&1),Y+(i>>1&1),Z+(i>>2))*(i&1?a:1-a)*(i&2?b:1-b)*(i&4?c:1-c); return r; };
const color=d=>{ const a=noise(d[0]*5+9,d[1]*5,d[2]*5),b=noise(d[0]*17,d[1]*17+5,d[2]*17),c=noise(d[0]*45,d[1]*45,d[2]*45+3); return[40+90*a+60*b+50*c,60+50*a+90*b+40*c,50+70*(1-a)+50*b+60*c]; };
const W=300,H=400,DG=500; const shoot=(R,f35,gain,dark=0)=>{ const F=f35/43.267*DG,px=new Uint8ClampedArray(W*H*4); for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const d=P.mtv(R,[(x+.5-W/2)/F,(y+.5-H/2)/F,1]),n=Math.hypot(...d),c=color(d.map(v=>v/n)),i=(y*W+x)*4; const g=gain*(1-dark*((x-W/2)**2+(y-H/2)**2)/(W*W/4+H*H/4)); for(let k=0;k<3;k++)px[i+k]=c[k]*g; px[i+3]=255; } return px; };
const fov=(n,f)=>2*Math.atan(n/2/(f/43.267*DG))*180/Math.PI; let seed=5; const r=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**31-1);
async function sphere(f35,blank,ev=0){ const evs=[]; const truth=P.targets(fov(W,f35),fov(H,f35)).map(t=>P.face(t.yaw+2*r(),Math.max(-88,Math.min(88,t.pit+2*r())),2*r())),imgs=truth.map((R,i)=>({w:W,h:H,rgba:blank===i?new Uint8ClampedArray(W*H*4).fill(200):shoot(R,f35,ev?2**((evs[i]=ev*r())/2.2):1+.12*r(),ev?.18:0),f0:26/43.267*DG,known:false,pose:blank===undefined?undefined:P.mm(R,P.face(50,0))}));
  const m=await core.pano(imgs,{width:1024},()=>{},pool),on=m.Rs.map((_,i)=>i).filter(i=>m.Rs[i]),G=P.mm(P.tr(truth[0]),m.Rs[0]),e=Math.max(...on.map(i=>P.angle(P.mm(truth[i],G),m.Rs[i]))),f=m.f*H/DG*43.267; assert.equal(on.length,truth.length); assert(Math.abs(f/f35-1)<.02,`焦点距離 ${f}（正解${f35}）`); assert(e<.5,`向きの誤差 ${e}°`); assert(m.cover>.995,`写った範囲 ${m.cover}`);
  // 合成した色。明るさの違いは全体の倍率として除く
  const q=[]; for(let y=8;y<m.H;y+=9)for(let x=3;x<m.W;x+=11){ const a=((x+.5)/m.W-.5)*2*Math.PI,b=(.5-(y+.5)/m.H)*Math.PI,d=P.mv(G,[Math.sin(a)*Math.cos(b),Math.sin(b),-Math.cos(a)*Math.cos(b)]),c=color(d),i=(y*m.W+x)*4; if(blank===undefined)q.push([m.px[i+1],c[1]]); } let s='–'; if(q.length){ const k=q.reduce((t,v)=>t+v[0],0)/q.reduce((t,v)=>t+v[1],0); s=(q.reduce((t,v)=>t+Math.abs(v[0]-v[1]*k),0)/q.length).toFixed(1); assert(s<9,`色の誤差 ${s}`); }
  if(ev){ const d=evs.map((v,i)=>Math.log2(m.gain[1][i])*2.2+v).sort((a,b)=>a-b),w=Math.max(d.at(-1)-d[d.length>>1],d[d.length>>1]-d[0]); console.log(`露出 ±${ev}段と周辺の暗さ18% → 推定の誤差 最大${w.toFixed(2)}段 差${m.ev.toFixed(1)}段 周辺${m.shade.toFixed(2)}`); assert(w<.15); assert(Math.abs(m.shade-.2)<.06); }
  console.log(`${f35}mm ${truth.length}枚 → ${f.toFixed(1)}mm 向き${e.toFixed(2)}° 色${s} 範囲${(m.cover*100).toFixed(1)}%`+(blank===undefined?'':` 無地の1枚はセンサーで配置 ${m.placed.length}`)); if(blank!==undefined)assert.deepEqual(m.placed,[blank]); return m; }
(async()=>{
  // 焦点距離を知らせず、超広角から望遠寄りまで
  for(const f of(process.argv[2]||'13,18,27.7,40').split(','))await sphere(+f); await sphere(18,8); await sphere(24,undefined,1);
  // 画像の幅は元の写真の解像度に合わせ、上限を超えない
  for(const[n,m,w]of[[4800,8192,4096],[7240,8192,8192],[7240,4096,4096],[12000,8192,8192],[12000,12288,12288],[900,12288,4096]])assert.equal(P.pick(n,m),w);
  await assert.rejects(core.pano([0,1,2].map(i=>({w:W,h:H,rgba:shoot(P.face(i*120,0),27.7,1),f0:300})),{width:1024},()=>{},pool),/つながらない/);
  // 保存するJPEGに Photo Sphere の情報が入り、元の画像が残るか
  const j=Uint8Array.from([255,216,255,224,0,4,1,2,255,219,0,3,9,255,217]),t=Buffer.from(P.tag(j,4096,2048,31)); assert.equal(t.readUInt16BE(8),0xffe1); const l=t.readUInt16BE(10); assert.deepEqual([...t.subarray(10+l)],[...j.subarray(8)]); for(const s of['ProjectionType="equirectangular"','UsePanoramaViewer="True"','FullPanoWidthPixels="4096"','CroppedAreaImageHeightPixels="2048"','CroppedAreaLeftPixels="0"','http://ns.google.com/photos/1.0/panorama/'])assert(t.includes(s),s);
  // 位置が5cmずれた2枚。奥行き2mと4mの面が混じっても、変形で視線のずれが減る
  { const I=[1,0,0,0,1,0,0,0,1],f=.8,A=[],B=[],m=[]; for(let i=0;i<400;i++){ const x=((i*.618034)%1-.5)*1.1,y=((i*.754878)%1-.5)*.8,z=x<0?2:4; A.push([x*f,y*f]); B.push([(x+.05/z)*f,y*f]); m.push([A[i],B[i],i,i]); }
    const im=[{w:800,h:600},{w:800,h:600}],d=P.align([{i:0,j:1,m}],[I,I],[A,B],{f,k:0},core.chol,im),at=(g,[u,v])=>{ const K=12,X=Math.min(K-1.001,(u/f/(.5/f)+1)/2*(K-1)),Y=Math.min(K-1.001,(v/f/(.375/f)+1)/2*(K-1)),a=X|0,b=Y|0,p=X-a,q=Y-b,i=(b*K+a)*2,j=i+2*K; return(g[i]*(1-p)+g[i+2]*p)*(1-q)+(g[j]*(1-p)+g[j+2]*p)*q; },med=l=>l.sort((a,b)=>a-b)[l.length>>1];
    const was=med(A.map((a,i)=>Math.abs(B[i][0]-a[0])/f)),now=med(A.map((a,i)=>Math.abs((B[i][0]/f-at(d[1],B[i]))-(a[0]/f-at(d[0],a))))); console.log(`端末の位置のずれ ${(was*57.3).toFixed(2)}° → ${(now*57.3).toFixed(2)}°`); assert(now<was*.35); }
  for(const f of[13,18,27.7,40,52])assert(P.targets(fov(W,f),fov(H,f)).length<=90); console.log('360°写真: OK'); })().catch(e=>{ console.error(e); process.exit(1); });
