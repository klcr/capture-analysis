// 画面、撮影、表示、保存。計算は core.js（Worker）、センサー処理は sense.js
{
const $=i=>document.getElementById(i), css=n=>getComputedStyle(document.documentElement).getPropertyValue(n), dpr=()=>Math.min(2,devicePixelRatio||1);
const S={photos:[],info:null,views:[],pos:null,col:null,tab:1,sel:0,A:null,B:null,scale:null,sample:false,run:0,busy:false};
const STAGES=['特徴点を検出','写真どうしを照合','カメラ位置を復元','全体を調整','深度を計算','深度を相互に検査'];
$('steps').innerHTML=STAGES.map(()=>'<i></i>').join('');
const url='js/core.js';
const mv=(R,X)=>[R[0]*X[0]+R[1]*X[1]+R[2]*X[2],R[3]*X[0]+R[4]*X[1]+R[5]*X[2],R[6]*X[0]+R[7]*X[1]+R[8]*X[2]], mtv=(R,X)=>[R[0]*X[0]+R[3]*X[1]+R[6]*X[2],R[1]*X[0]+R[4]*X[1]+R[7]*X[2],R[2]*X[0]+R[5]*X[1]+R[8]*X[2]];
const len=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]), ctr=c=>mtv(c.R,c.t).map(v=>-v);
const UM={mm:.1,cm:1,m:100}; // scaleは「模型の1 = 何cm」
const fmt=v=>{ if(!S.scale)return v.toFixed(3); const u=$('unit').value,x=v*S.scale/UM[u]; return x.toFixed(x<10?2:x<1000?1:0)+' '+u; };

/* ---- 計算の進行 ---- */
let job=null;
const kill=()=>{ job?.kill(); job=null; };
function progress(stage,p,note){ const k=STAGES.indexOf(stage); $('stage').textContent=stage; $('note').textContent=note||''; [...$('steps').children].forEach((e,i)=>e.style.setProperty('--p',(k<0||i<k?100:i===k?p*100:0)+'%')); }
function finish(){ S.busy=false; $('prog').hidden=true; kill(); $('again').disabled=S.photos.length<2; tip(); }
function fail(m){ finish(); $('err').textContent=m; $('err').hidden=false; tip(); }
function start(){
  kill(); $('err').hidden=true; S.run++; S.busy=true; S.info=null; S.views=[]; S.pos=null; S.A=S.B=null; S.scale=null; $('save').hidden=true; $('saveN').textContent=''; $('again').disabled=true;
  for(const i of['rC','rP','rE'])$(i).textContent='–'; $('rN').textContent=''; upload(); measure(); thumbs(); paint(); $('prog').hidden=false; progress(STAGES[0],0,'');
  const user=+$('f35').value||0, q=[{size:288,planes:64,nb:3},{size:360,planes:80,nb:3},{size:560,planes:128,nb:4}][$('q').value];
  const imgs=S.photos.map(p=>{ const f=user||p.f35||26; return {w:p.w,h:p.h,rgba:p.rgba,up:p.up,f0:f/43.27*Math.hypot(p.w,p.h),known:!!(user||p.f35)}; });
  job=solve(imgs,{maxFeat:2200,voxel:1,...q},4,m=>{
    if(m.type==='progress')progress(m.stage,m.p,m.note);
    else if(m.type==='error')fail(m.msg);
    else if(m.type==='crash')fail('計算が途中で止まった。メモリが足りない可能性があるため、写真を減らすか「速い」に変えて試してほしい。'+(m.msg?`（${m.msg}）`:''));
    else if(m.type==='sparse'){ S.info=m.info; S.pos=m.pos; S.col=m.col; bounds(); home(); upload(); result(); fuse(); thumbs(); paint(); measure(); }
    else if(m.type==='done'){ S.views=m.views; if(m.pos.length){S.pos=m.pos;S.col=m.col;} finish(); bounds(); if(!S.views.some(v=>v.id===S.sel))S.sel=S.views[S.views.length>>1]?.id??0; pick(S.sel,false); upload(); result(m.ms); $('save').hidden=!dl; if(S.sample)known(); measure(); paint(); }
  });
}
// 計算を別スレッドで走らせる。戻り値のkill()で中止する
function solve(imgs,opt,most,cb){ const main=new Worker(url),n=Math.max(1,Math.min(most,navigator.hardwareConcurrency||2)),pool=Array.from({length:n},()=>new Worker(url)); let dead=false; const kill=()=>{ dead=true; [main,...pool].forEach(w=>w.terminate()); },bad=e=>{ if(!dead){ kill(); cb({type:'crash',msg:e.message||''}); } }; main.onerror=bad;
  main.onmessage=({data:m})=>{ if(dead)return; if(m.type!=='jobs')return cb(m); const total=m.jobs.length,out=[]; let next=0,done=0; const give=w=>{ if(next<total){ const i=next++; w.postMessage({job:m.jobs[i],i}); m.jobs[i]=null; } };
    for(const w of pool){ w.onerror=bad; w.onmessage=({data:r})=>{ if(dead)return; if(r.err)return bad({message:r.err}); out[r.i]=r.out; main.postMessage({tick:++done}); if(done===total)main.postMessage({results:out}); else give(w); }; } pool.forEach(give); };
  main.postMessage({imgs,opt}); return{kill}; }
function result(ms){ const i=S.info,on=i.cams.filter(c=>c.on); $('rC').textContent=`${on.length}/${i.n}`; $('rP').textContent=(S.pos.length/3).toLocaleString(); $('rE').textContent=i.rms.toFixed(2)+'px';
  const c=on[0]; $('rN').textContent=`推定した焦点距離は35mm換算で${(c.f*43.27/Math.hypot(c.w,c.h)).toFixed(1)}mm。`+(ms?`計算時間は${(ms/1000).toFixed(0)}秒。`:'')+(on.length<i.n?'位置を復元できなかった写真は結果に含まれない。':''); }

/* ---- 写真の読み込み ---- */
async function exif35(blob){ try{ const d=new DataView(await blob.slice(0,262144).arrayBuffer()); if(d.getUint16(0)!==0xffd8)return 0; let o=2;
  while(o<d.byteLength-4){ const m=d.getUint16(o),l=d.getUint16(o+2); if(m===0xffe1&&d.getUint32(o+4)===0x45786966){ const b=o+10,le=d.getUint16(b)===0x4949,u2=p=>d.getUint16(p,le),u4=p=>d.getUint32(p,le); const scan=(p,t)=>{ const n=u2(p); for(let i=0;i<n;i++)if(u2(p+2+i*12)===t)return p+2+i*12+8; return 0; };
      const e=scan(b+u4(b+4),0x8769); if(!e)return 0; const f=scan(b+u4(e),0xa405); return f?u2(f):0; } if((m&0xff00)!==0xff00)break; o+=2+l; } }catch{} return 0; }
async function load(blobs,sample){
  kill(); S.busy=false; S.run++; const id=S.run; $('err').hidden=true; const all=[...blobs]; const use=all.slice(0,24), out=[]; $('prog').hidden=false;
  for(let i=0;i<use.length;i++){ $('stage').textContent='写真を読み込み'; $('note').textContent=`${i+1}/${use.length}枚`; try{ const b=await createImageBitmap(use[i]); const s=Math.min(1,960/Math.max(b.width,b.height)),c=document.createElement('canvas'); c.width=Math.round(b.width*s); c.height=Math.round(b.height*s); const x=c.getContext('2d',{willReadFrequently:true}); x.imageSmoothingQuality='high'; x.drawImage(b,0,0,c.width,c.height); b.close?.(); out.push({c,w:c.width,h:c.height,rgba:x.getImageData(0,0,c.width,c.height).data,f35:sample?30:await exif35(use[i])}); }catch{} if(id!==S.run)return; }
  if(out.length<2){ $('prog').hidden=true; return fail(all.length<2?'写真は2枚以上必要である。5枚以上を勧める。':'写真を読み込めなかった。JPEGかPNGで試してほしい。'); }
  if(C.on){C.on=false;stopLive();endSensors();vid.pause();bar();cue('');$('inset').hidden=true;} S.cap=null; $('pFuse').hidden=true; tab(3); S.photos=out; S.sample=sample; S.sel=sample?3:out.length>>1; $('real').value=''; start(); if(all.length>24)$('rN').textContent='先頭の24枚を使用する。';
}
$('files').onchange=e=>{ if(e.target.files.length)load(e.target.files,false); e.target.value=''; };
$('view').ondragover=e=>e.preventDefault(); $('view').ondrop=e=>{ e.preventDefault(); const f=[...e.dataTransfer.files].filter(f=>f.type.startsWith('image/')); if(f.length)load(f,false); };
$('stop').onclick=()=>{ S.run++; finish(); $('prog').hidden=true; };
$('again').onclick=start;
const openSample=async()=>{ const id=++S.run; try{ const b=await Promise.all([1,2,3,4,5,6,7,8].map(async i=>{ const r=await fetch(`sample/${i}.jpg`); if(!r.ok)throw 0; return r.blob(); })); if(id===S.run)load(b,true); }catch{ if(id===S.run)fail('サンプルを読み込めなかった。写真を選ぶと計算できる。'); } };
$('sample').onclick=()=>{ $('f35').value=''; openSample(); scrollTo(0,0); };
function known(){ // 既知の撮影位置の間隔から縮尺を決め、正解が18cmの2点を置く
  const c=S.info.cams; if(!c[0].on||!c[7].on)return; S.scale=SAMPLE_BASE/len(ctr(c[0]),ctr(c[7])); const v=S.views.find(v=>v.id===3); if(!v)return; const [a,b]=SAMPLE_AB.map(([x,y])=>at(v,x*v.W,y*v.H)); if(a&&b){S.A=a.X;S.B=b.X;} }

/* ---- 写真の一覧 ---- */
function thumbs(){ const T=$('thumbs'); T.replaceChildren(...S.photos.map((p,i)=>{ const b=document.createElement('button'),c=document.createElement('canvas'),s=document.createElement('span'); c.height=116; c.width=Math.round(116*p.w/p.h); c.getContext('2d').drawImage(p.c,0,0,c.width,116); const cam=S.info?.cams[i]; s.textContent=cam&&!cam.on?'復元不可':i+1; if(cam&&!cam.on)c.style.opacity=.4; b.append(c,s); b.setAttribute('aria-label',`写真${i+1}`); b.setAttribute('aria-pressed',i===S.sel); b.onclick=()=>pick(i,true); return b; })); }
function pick(i,move){ S.sel=i; [...$('thumbs').children].forEach((b,k)=>b.setAttribute('aria-pressed',k===i)); const c=S.info?.cams[i]; if(move&&S.tab===3&&c?.on)fly(c); drange(); paint(); tip(); }

/* ---- 3D ---- */
const gl=$('gl').getContext('webgl2',{antialias:true}); const V={yaw:0,pit:.4,d:2,t:[0,0,0],fov:.8}; let H0=null,Y0=0,Y1=1,step=.01;
let P,L,bP,bC,bL,nL=0;
if(gl){ const mk=(v,f)=>{ const p=gl.createProgram(); for(const[t,s]of[[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]]){ const o=gl.createShader(t); gl.shaderSource(o,'#version 300 es\nprecision highp float;'+s); gl.compileShader(o); gl.attachShader(p,o); } gl.linkProgram(p); return p; };
  const turbo='vec3 turbo(float x){x=clamp(x,0.,1.);vec4 a=vec4(1.,x,x*x,x*x*x);vec2 b=a.zw*a.z;return clamp(vec3(dot(a,vec4(.13572138,4.6153926,-42.66032258,132.13108234))+dot(b,vec2(-152.94239396,59.28637943)),dot(a,vec4(.09140261,2.19418839,4.84296658,-14.18503333))+dot(b,vec2(4.27729857,2.82956604)),dot(a,vec4(.1066733,12.64194608,-60.58204836,110.36276771))+dot(b,vec2(-89.90310912,27.34824973))),0.,1.);}';
  P=mk('in vec3 p;in vec3 c;uniform mat4 m;uniform float s;uniform vec3 h;out vec3 k;'+turbo+'void main(){gl_Position=m*vec4(p,1.);gl_PointSize=clamp(s/gl_Position.w,1.5,40.);k=h.z>.5?turbo((p.y-h.x)/(h.y-h.x))*(.45+.55*dot(c,vec3(.3,.6,.1))*1.4):c;}','in vec3 k;out vec4 o;void main(){vec2 q=gl_PointCoord-.5;if(dot(q,q)>.25)discard;o=vec4(k,1.);}');
  L=mk('in vec3 p;uniform mat4 m;void main(){gl_Position=m*vec4(p,1.);}','uniform vec3 k;out vec4 o;void main(){o=vec4(k,1.);}'); bP=gl.createBuffer(); bC=gl.createBuffer(); bL=gl.createBuffer(); }
else setTimeout(()=>{ if($('err').hidden){ $('err').textContent='このブラウザではWebGL2を使えないため、3D表示はできない。深度は表示できる。'; $('err').hidden=false; } });
function bounds(){ const n=S.pos.length/3,ax=k=>{ const a=[]; for(let i=k;i<S.pos.length;i+=3*Math.max(1,n>>12))a.push(S.pos[i]); return a.sort((x,y)=>x-y); }; const y=ax(1); Y0=y[Math.floor(y.length*.03)]; Y1=y[Math.floor(y.length*.97)]; }
function home(){ const on=S.info.cams.filter(c=>c.on),m=[0,0,0]; on.forEach(c=>ctr(c).forEach((v,i)=>m[i]+=v/on.length)); V.t=[0,0,0]; V.d=Math.hypot(...m)*1.3; V.yaw=Math.atan2(m[0],m[2]); V.pit=Math.asin(Math.max(-.99,Math.min(.99,m[1]/Math.hypot(...m)))); }
function fly(c){ const o=ctr(c),f=mtv(c.R,[0,0,1]),d=Math.max(.2,-(o[0]*f[0]+o[1]*f[1]+o[2]*f[2])); V.t=o.map((v,i)=>v+f[i]*d); V.d=d; V.yaw=Math.atan2(-f[0],-f[2]); V.pit=Math.asin(-f[1]); }
$('home').onclick=()=>{ if(S.info){home();paint();} };
function upload(){ if(!gl)return; if(S.pos){ gl.bindBuffer(gl.ARRAY_BUFFER,bP); gl.bufferData(gl.ARRAY_BUFFER,S.pos,gl.STATIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER,bC); gl.bufferData(gl.ARRAY_BUFFER,S.col,gl.STATIC_DRAW); }
  const l=[]; if(S.info)for(const c of S.info.cams)if(c.on){ const z=.07,o=ctr(c),q=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>mtv(c.R,[a*c.w/2/c.f*z-c.t[0],b*c.h/2/c.f*z-c.t[1],z-c.t[2]])); for(let i=0;i<4;i++)l.push(...o,...q[i],...q[i],...q[(i+1)%4]); }
  nL=l.length/3; gl.bindBuffer(gl.ARRAY_BUFFER,bL); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(l),gl.STATIC_DRAW); }
function eye(){ const c=Math.cos(V.pit),b=[Math.sin(V.yaw)*c,Math.sin(V.pit),Math.cos(V.yaw)*c],r=[Math.cos(V.yaw),0,-Math.sin(V.yaw)],u=[b[1]*r[2]-b[2]*r[1],b[2]*r[0]-b[0]*r[2],b[0]*r[1]-b[1]*r[0]]; return{r,u,b,e:V.t.map((v,i)=>v+b[i]*V.d)}; }
function mat(){ const{r,u,b,e}=eye(),A=$('view').clientWidth/$('view').clientHeight,f=1/Math.tan(V.fov/2)*Math.min(1,A/1.05),n=.02,F=60,d=(a)=>-(a[0]*e[0]+a[1]*e[1]+a[2]*e[2]),X=f/A; const z=(F+n)/(n-F),w=2*F*n/(n-F);
  const row=[[...r.map(v=>v*X),d(r)*X],[...u.map(v=>v*f),d(u)*f],[...b.map(v=>v*z),d(b)*z+w],[...b.map(v=>-v),-d(b)]]; const m=new Float32Array(16); for(let i=0;i<4;i++)for(let j=0;j<4;j++)m[j*4+i]=row[i][j]; m.f=f; return m; }
const prj=(m,p,W,H)=>{ const w=m[3]*p[0]+m[7]*p[1]+m[11]*p[2]+m[15]; return[((m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12])/w+1)*W/2,(1-(m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13])/w)*H/2,w]; };
function draw3(){ if(!gl)return; const c=$('gl'),W=$('view').clientWidth*dpr()|0,H=$('view').clientHeight*dpr()|0; if(c.width!==W||c.height!==H){c.width=W;c.height=H;} gl.viewport(0,0,W,H); gl.clearColor(.051,.11,.141,1); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT); if(!S.pos)return; gl.enable(gl.DEPTH_TEST); const m=mat();
  const at=(p,n,b,s,t,nm)=>{ const l=gl.getAttribLocation(p,n); gl.bindBuffer(gl.ARRAY_BUFFER,b); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l,s,t,nm,0,0); return l; };
  gl.useProgram(P); const a=at(P,'p',bP,3,gl.FLOAT,false),b=at(P,'c',bC,3,gl.UNSIGNED_BYTE,true); gl.uniformMatrix4fv(gl.getUniformLocation(P,'m'),false,m); gl.uniform1f(gl.getUniformLocation(P,'s'),$('size').value*.00022*(S.views.length?1:3)*H*m.f); gl.uniform3f(gl.getUniformLocation(P,'h'),Y0,Y1,+$('cm').value); gl.drawArrays(gl.POINTS,0,S.pos.length/3); gl.disableVertexAttribArray(a); gl.disableVertexAttribArray(b);
  if($('cams').checked&&nL){ gl.useProgram(L); const q=at(L,'p',bL,3,gl.FLOAT,false); gl.uniformMatrix4fv(gl.getUniformLocation(L,'m'),false,m); const k=gl.getUniformLocation(L,'k'); let o=0; S.info.cams.forEach((c,i)=>{ if(!c.on)return; i===S.sel?gl.uniform3f(k,1,.44,.71):gl.uniform3f(k,.75,.89,.93); gl.drawArrays(gl.LINES,o,16); o+=16; }); gl.disableVertexAttribArray(q); } }

/* ---- 深度 ---- */
const turbo=x=>{ x=Math.max(0,Math.min(1,x)); const p=a=>255*Math.max(0,Math.min(1,a[0]+x*(a[1]+x*(a[2]+x*(a[3]+x*(a[4]+x*a[5])))))); return[p([.13572138,4.6153926,-42.66032258,132.13108234,-152.94239396,59.28637943]),p([.09140261,2.19418839,4.84296658,-14.18503333,4.27729857,2.82956604]),p([.1066733,12.64194608,-60.58204836,110.36276771,-89.90310912,27.34824973])]; };
const LUT=Array.from({length:256},(_,i)=>turbo(1-i/255));
const cur=()=>S.views.find(v=>v.id===S.sel);
function drange(){ const v=cur(); if(!v||v.lo)return; const a=[]; for(let i=0;i<v.z.length;i+=5)if(v.mask[i])a.push(v.z[i]); a.sort((x,y)=>x-y); if(!a.length){v.lo=.5;v.hi=2;return;} v.lo=a[Math.floor(a.length*.005)]*.98; v.hi=a[Math.floor(a.length*.985)]*1.02; }
const lim=v=>{ const a=+$('near').value/1000,b=+$('far').value/1000; return[v.lo+(v.hi-v.lo)*Math.min(a,b),v.lo+(v.hi-v.lo)*Math.max(a,b)]; };
const fit=v=>{ const W=$('view').clientWidth,H=$('view').clientHeight,s=Math.min(W/v.W,(H-8)/v.H); return{s,x:(W-v.W*s)/2,y:(H-v.H*s)/2}; };
let dimg=null,dkey='';
function depthImg(v){ const key=[S.run,v.id,$('near').value,$('far').value,$('mix').value,$('only').checked].join(); if(key===dkey)return dimg; dkey=key; const c=document.createElement('canvas'); c.width=v.W; c.height=v.H; const x=c.getContext('2d'),d=x.createImageData(v.W,v.H),[a,b]=lim(v),k=$('mix').value/100,all=!$('only').checked;
  for(let i=0,o=0;i<v.z.length;i++,o+=4){ const z=v.z[i],show=(all||v.mask[i])&&z>=a&&z<=b; if(show){ const t=LUT[Math.max(0,Math.min(255,(z-a)/(b-a||1)*255|0))]; for(let c=0;c<3;c++)d.data[o+c]=v.rgba[o+c]*(1-k)+t[c]*k; } else { const g=(v.rgba[o]*.3+v.rgba[o+1]*.6+v.rgba[o+2]*.1)*(1-.65*k); d.data[o]=g;d.data[o+1]=g;d.data[o+2]=g; } d.data[o+3]=255; }
  x.putImageData(d,0,0); return dimg=c; }
function draw2(){ const c=$('dep'),k=dpr(),W=$('view').clientWidth,H=$('view').clientHeight; c.width=W*k; c.height=H*k; const x=c.getContext('2d'); x.scale(k,k); const v=cur(); if(v){ const f=fit(v); x.imageSmoothingEnabled=false; x.drawImage(depthImg(v),f.x,f.y,v.W*f.s,v.H*f.s); } else { const p=S.photos[S.sel]; if(p){ const s=Math.min(W/p.w,H/p.h); x.globalAlpha=.5; x.drawImage(p.c,(W-p.w*s)/2,(H-p.h*s)/2,p.w*s,p.h*s); } } hist(); prof(); }
const back=(v,x,y,z)=>mtv(v.R,[(x-v.W/2)/v.f*z-v.t[0],(y-v.H/2)/v.f*z-v.t[1],z-v.t[2]]);
const proj=(v,X)=>{ const p=mv(v.R,X),z=p[2]+v.t[2]; return[v.f*(p[0]+v.t[0])/z+v.W/2,v.f*(p[1]+v.t[1])/z+v.H/2,z]; };
function at(v,x,y){ let b=null,bd=7; const cx=Math.floor(x),cy=Math.floor(y); for(let r=-6;r<=6;r++)for(let q=-6;q<=6;q++){ const u=cx+q,w=cy+r; if(u<0||w<0||u>=v.W||w>=v.H)continue; const d=Math.hypot(q,r),i=w*v.W+u; if(d<bd&&v.mask[i]){bd=d;b={X:back(v,u+.5,w+.5,v.z[i]),z:v.z[i]};} } return b; }
const cv=(c)=>{ const k=dpr(),W=c.clientWidth,H=c.clientHeight; c.width=W*k; c.height=H*k; const x=c.getContext('2d'); x.scale(k,k); return[x,W,H]; };
function hist(){ const v=cur(); if(!v||$('pDepth').hidden)return; const[x,W,H]=cv($('hist')),n=60,h=new Array(n).fill(0),[a,b]=lim(v); let m=1; for(let i=0;i<v.z.length;i++)if(v.mask[i]){ const k=Math.floor((v.z[i]-v.lo)/(v.hi-v.lo)*n); if(k>=0&&k<n)m=Math.max(m,++h[k]); }
  h.forEach((c,i)=>{ const z=v.lo+(v.hi-v.lo)*(i+.5)/n,t=LUT[Math.max(0,Math.min(255,(z-a)/(b-a||1)*255|0))]; x.fillStyle=z>=a&&z<=b?`rgb(${t.map(Math.round)})`:css('--line'); const q=c/m*(H-20); x.fillRect(i*W/n,H-18-q,W/n-1,Math.max(q,1)); });
  x.fillStyle=css('--soft')||'#888'; x.fillStyle=getComputedStyle($('ab')).color; x.font='13px Overpass,sans-serif'; x.fillText(fmt(v.lo),0,H-3); x.textAlign='right'; x.fillText(fmt(v.hi),W,H-3); }
function prof(){ const v=cur(),ok=v&&S.A&&S.B; $('prof').hidden=!ok; if(!ok||$('pDepth').hidden){ $('profNote').textContent='2点を置くと、その間の深度の断面を表示する。'; return; } const a=proj(v,S.A),b=proj(v,S.B),n=Math.max(2,Math.ceil(Math.hypot(a[0]-b[0],a[1]-b[1])*1.5)),q=[]; let lo=1e9,hi=-1e9; for(let i=0;i<=n;i++){ const x=Math.floor(a[0]+(b[0]-a[0])*i/n),y=Math.floor(a[1]+(b[1]-a[1])*i/n),k=y*v.W+x; const z=x>=0&&y>=0&&x<v.W&&y<v.H&&v.mask[k]?v.z[k]:NaN; q.push(z); if(z===z){lo=Math.min(lo,z);hi=Math.max(hi,z);} }
  if(hi<lo){ $('prof').hidden=true; $('profNote').textContent='この写真ではA–B間に深度が無い。'; return; }
  const[x,W,H]=cv($('prof')),ink=getComputedStyle(document.body).color,sf=getComputedStyle($('ab')).color,pad=Math.max((hi-lo)*.12,lo*.002),Y=z=>22+(z-lo+pad)/(hi-lo+2*pad)*(H-44); x.strokeStyle=sf; x.globalAlpha=.35; for(const z of[lo,hi]){ x.beginPath(); x.moveTo(0,Y(z)); x.lineTo(W,Y(z)); x.stroke(); } x.globalAlpha=1; x.fillStyle=sf; x.font='13px Overpass,"Zen Kaku Gothic New",sans-serif'; x.fillText('手前 '+fmt(lo),22,Y(lo)-5); x.fillText('奥 '+fmt(hi),22,Y(hi)+16); x.fillStyle=ink; x.font='800 15px Overpass,sans-serif'; x.fillText('A',2,H/2); x.textAlign='right'; x.fillText('B',W-2,H/2);
  x.strokeStyle=getComputedStyle($('dist')).color; x.lineWidth=2.5; x.beginPath(); let pen=false; q.forEach((z,i)=>{ if(z!==z){pen=false;return;} const X=18+(W-36)*i/n; pen?x.lineTo(X,Y(z)):x.moveTo(X,Y(z)); pen=true; }); x.stroke();
  $('profNote').textContent=`写真${v.id+1}から見た断面。深度差の最大は${fmt(hi-lo)}。線の切れ目は深度が無い所。`; }

/* ---- 重ね描き、操作 ---- */
let loupe=null;
function over(){ const[x,W,H]=cv($('over')); const v=cur(),q=[S.A,S.B].map(p=>{ if(!p)return null; if(S.tab===3){ const a=prj(mat(),p,W,H); return a[2]>0?a:null; } if(!v)return null; const a=proj(v,p),f=fit(v); return a[2]>0?[f.x+a[0]*f.s,f.y+a[1]*f.s]:null; });
  if(q[0]&&q[1]){ for(const[c,w]of[['#0d1c24',6],['#ff6fb5',3]]){ x.strokeStyle=c; x.lineWidth=w; x.beginPath(); x.moveTo(q[0][0],q[0][1]); x.lineTo(q[1][0],q[1][1]); x.stroke(); } const t=fmt(len(S.A,S.B)); x.font='800 17px Overpass,sans-serif'; const w=x.measureText(t).width+16,mx=Math.max(w/2+4,Math.min(W-w/2-4,(q[0][0]+q[1][0])/2)),my=Math.max(70,(q[0][1]+q[1][1])/2-26); x.fillStyle='#c80f70'; x.fillRect(mx-w/2,my-14,w,28); x.fillStyle='#fff'; x.textAlign='center'; x.textBaseline='middle'; x.fillText(t,mx,my+1); }
  q.forEach((p,i)=>{ if(!p)return; x.beginPath(); x.arc(p[0],p[1],11,0,7); x.fillStyle='#fff'; x.fill(); x.lineWidth=3; x.strokeStyle='#c80f70'; x.stroke(); x.fillStyle='#13242e'; x.font='800 13px Overpass,sans-serif'; x.textAlign='center'; x.textBaseline='middle'; x.fillText('AB'[i],p[0],p[1]+1); });
  if(loupe&&S.tab===2&&v){ const f=fit(v),u=(loupe[0]-f.x)/f.s,w=(loupe[1]-f.y)/f.s,R=54,cx=Math.max(R+4,Math.min(W-R-4,loupe[0])),cy=loupe[1]>150?loupe[1]-94:loupe[1]+94; x.save(); x.beginPath(); x.arc(cx,cy,R,0,7); x.fillStyle='#0d1c24'; x.fill(); x.clip(); x.imageSmoothingEnabled=false; const z=f.s*4; x.drawImage(depthImg(v),cx-u*z,cy-w*z,v.W*z,v.H*z); x.restore(); x.strokeStyle='#fff'; x.lineWidth=2.5; x.beginPath(); x.arc(cx,cy,R,0,7); x.moveTo(cx-9,cy); x.lineTo(cx+9,cy); x.moveTo(cx,cy-9); x.lineTo(cx,cy+9); x.stroke(); const a=at(v,u,w); $('tip').textContent=a?`深度 ${fmt(a.z)}`:'ここには深度が無い'; } }
let raf=0; function paint(){ if(raf)return; raf=requestAnimationFrame(()=>{ raf=0; if(S.tab===1){ if(!C.on)panel(C.imu.length?C.imu[C.imu.length-1].t:0); cv($('over')); return; } S.tab===3?draw3():draw2(); over(); }); }
function tip(){ $('tip').textContent=S.tab===1||S.busy||!S.info||!$('err').hidden?'':S.tab===3?'1本指で回転、2本指で移動と拡大、タップで点を置く':!cur()?'この写真には深度が無い。':'タップで点を置く。赤が手前、青が奥'; }
function measure(){ const a=S.A,b=S.B; $('dist').textContent=a&&b?fmt(len(a,b)):'–'; $('clr').disabled=!a; $('setS').disabled=!(a&&b&&+$('real').value>0); $('ab').textContent=a&&b?(S.scale?'A–Bの直線距離。':'相対値。実寸を入れると、すべての値を長さで表示する。'):a?'Bの位置をタップする。':'画面をタップしてA、Bの順に点を置く。';
  $('scaleNote').textContent=S.sample&&S.info?'サンプルは合成画像。縮尺は撮影位置の間隔から設定してあり、最初に表示するA–Bの正解は18.0 cmである。':''; $('scaleNote').hidden=!$('scaleNote').textContent; }
function put(X){ if(!X)return; if(!S.A||S.B){S.A=X;S.B=null;}else S.B=X; measure(); paint(); }
function tap(x,y){ if(S.busy&&!S.views.length)return; const W=$('view').clientWidth,H=$('view').clientHeight; if(S.tab===2){ const v=cur(); if(!v)return; const f=fit(v),a=at(v,(x-f.x)/f.s,(y-f.y)/f.s); return put(a?.X); }
  if(!S.pos)return; const m=mat(),c=[]; let near=1e9; for(let i=0;i<S.pos.length;i+=3){ const p=prj(m,[S.pos[i],S.pos[i+1],S.pos[i+2]],W,H); if(p[2]<=.02)continue; const d=Math.hypot(p[0]-x,p[1]-y); if(d<14){ c.push([d,p[2],i]); if(d<8)near=Math.min(near,p[2]); } } if(!c.length)return; if(near===1e9)near=Math.min(...c.map(q=>q[1])); let b=null; for(const q of c)if(q[1]<near*1.03&&(!b||q[0]<b[0]))b=q; if(b)put([S.pos[b[2]],S.pos[b[2]+1],S.pos[b[2]+2]]); }
const ptr=new Map(); let moved=0;
const pan=(dx,dy)=>{ const{r,u}=eye(),k=V.d*2/(mat().f*$('view').clientHeight); V.t=V.t.map((v,i)=>v-r[i]*dx*k+u[i]*dy*k); };
for(const c of[$('gl'),$('dep')]){ const xy=e=>{ const r=c.getBoundingClientRect(); return[e.clientX-r.left,e.clientY-r.top]; };
  c.onpointerdown=e=>{ try{c.setPointerCapture(e.pointerId);}catch{} ptr.set(e.pointerId,xy(e)); if(ptr.size===1)moved=0; else moved=99; if(S.tab===2&&cur()){loupe=xy(e);over();} };
  c.onpointermove=e=>{ const o=ptr.get(e.pointerId); if(!o)return; const n=xy(e),dx=n[0]-o[0],dy=n[1]-o[1]; moved+=Math.abs(dx)+Math.abs(dy); if(S.tab===2){ ptr.set(e.pointerId,n); loupe=n; over(); return; }
    if(ptr.size===1){ if(e.buttons===2||e.shiftKey)pan(dx,dy); else { V.yaw-=dx*.007; V.pit=Math.max(-1.5,Math.min(1.5,V.pit+dy*.007)); } } else { const p=[...ptr.entries()].find(q=>q[0]!==e.pointerId)[1],a=Math.hypot(o[0]-p[0],o[1]-p[1]),b=Math.hypot(n[0]-p[0],n[1]-p[1]); V.d=Math.max(.05,Math.min(20,V.d*a/(b||1))); pan(dx/2,dy/2); } ptr.set(e.pointerId,n); paint(); };
  c.onpointerup=e=>{ if(!ptr.has(e.pointerId))return; ptr.delete(e.pointerId); const p=xy(e); loupe=null; if(!ptr.size&&e.button!==2&&(S.tab===2||moved<7))tap(...p); if(!ptr.size){tip();paint();} };
  c.onpointercancel=e=>{ ptr.delete(e.pointerId); loupe=null; paint(); }; c.oncontextmenu=e=>e.preventDefault(); }
$('gl').addEventListener('wheel',e=>{ e.preventDefault(); V.d=Math.max(.05,Math.min(20,V.d*Math.exp(e.deltaY*.0012))); paint(); },{passive:false});
function tab(n){ S.tab=n; for(const i of['vid','live','cue','recbar'])$(i).hidden=n!==1; $('inset').hidden=n!==1||!C.on; $('p1').hidden=n!==1; $('t1').setAttribute('aria-pressed',n===1); $('t3').setAttribute('aria-pressed',n===3); $('t2').setAttribute('aria-pressed',n===2); $('gl').hidden=n!==3; $('dep').hidden=n!==2; $('pDepth').hidden=n!==2; $('p3').hidden=n!==3; drange(); tip(); paint(); }
$('t1').onclick=()=>tab(1); $('t3').onclick=()=>tab(3); $('t2').onclick=()=>tab(2);
for(const i of['near','far','mix','only','size','cm','cams'])$(i).addEventListener('input',paint);
$('real').oninput=measure; $('unit').onchange=()=>{measure();paint();}; $('clr').onclick=()=>{ S.A=S.B=null; measure(); paint(); };
$('setS').onclick=()=>{ S.scale=+$('real').value*UM[$('unit').value]/len(S.A,S.B); measure(); paint(); };
const ro=new ResizeObserver(paint); ro.observe($('view'));
const mo=new MutationObserver(paint); mo.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});

/* ---- 保存 ---- */
const CT=Array.from({length:256},(_,n)=>{ for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1; return n>>>0; }), crc=b=>{ let c=~0; for(let i=0;i<b.length;i++)c=CT[(c^b[i])&255]^(c>>>8); return ~c>>>0; }, enc=s=>new TextEncoder().encode(s);
function zip(files){ const parts=[],cen=[]; let off=0; for(const[n,d]of files){ const nm=enc(n),c=crc(d),h=(sig,x)=>{ const b=new DataView(new ArrayBuffer(x?46:30)); let o=0; const w=(v,s)=>{ s===4?b.setUint32(o,v,true):b.setUint16(o,v,true); o+=s; }; w(sig,4); if(x)w(20,2); w(20,2);w(0x800,2);w(0,2);w(0,2);w(0x5c21,2);w(c,4);w(d.length,4);w(d.length,4);w(nm.length,2);w(0,2); if(x){w(0,2);w(0,2);w(0,2);w(0,4);w(off,4);} return new Uint8Array(b.buffer); };
  const l=h(0x04034b50,false); cen.push(h(0x02014b50,true),nm); parts.push(l,nm,d); off+=l.length+nm.length+d.length; } const cs=cen.reduce((s,b)=>s+b.length,0),e=new DataView(new ArrayBuffer(22)); e.setUint32(0,0x06054b50,true); e.setUint16(8,files.length,true); e.setUint16(10,files.length,true); e.setUint32(12,cs,true); e.setUint32(16,off,true); return new Blob([...parts,...cen,new Uint8Array(e.buffer)],{type:'application/zip'}); }
async function png16(W,H,val){ const raw=new Uint8Array(H*(1+W*2)); for(let y=0,o=0;y<H;y++){ o++; for(let x=0;x<W;x++){ const v=val(y*W+x); raw[o++]=v>>8; raw[o++]=v&255; } } const z=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ch=(t,d)=>{ const b=new Uint8Array(12+d.length),v=new DataView(b.buffer); v.setUint32(0,d.length); b.set(enc(t),4); b.set(d,8); v.setUint32(8+d.length,crc(b.subarray(4,8+d.length))); return b; }, ih=new Uint8Array(13),iv=new DataView(ih.buffer); iv.setUint32(0,W); iv.setUint32(4,H); ih[8]=16; const all=[new Uint8Array([137,80,78,71,13,10,26,10]),ch('IHDR',ih),ch('IDAT',z),ch('IEND',new Uint8Array(0))]; return new Uint8Array(await new Blob(all).arrayBuffer()); }
function plyBytes(){ const n=S.pos.length/3,k=S.scale?S.scale*10:1,h=enc(`ply\nformat binary_little_endian 1.0\ncomment unit ${S.scale?'mm':'relative'}\nelement vertex ${n}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`),b=new Uint8Array(h.length+n*15),v=new DataView(b.buffer); b.set(h); for(let i=0,o=h.length;i<n;i++,o+=15){ for(let c=0;c<3;c++){ v.setFloat32(o+c*4,S.pos[i*3+c]*k,true); b[o+12+c]=S.col[i*3+c]; } } return b; }
async function depthFiles(){ let mx=0; for(const v of S.views)for(let i=0;i<v.z.length;i++)if(v.mask[i]&&v.z[i]>mx)mx=v.z[i]; const k=65535/mx/1.0001,fs=[]; for(const v of S.views)fs.push([`depth_${String(v.id+1).padStart(2,'0')}.png`,await png16(v.W,v.H,i=>v.mask[i]?Math.round(v.z[i]*k):0)]);
  const u=S.scale?S.scale*10:1; fs.push(['cameras.json',enc(JSON.stringify({unit:S.scale?'mm':'relative',depth_per_level:u/k,invalid:0,convention:'Xc = R X + t, x right, y down, z forward',cameras:S.views.map(v=>({file:`depth_${String(v.id+1).padStart(2,'0')}.png`,width:v.W,height:v.H,f:v.f,cx:v.W/2,cy:v.H/2,R:v.R,t:v.t.map(q=>q*u)}))},null,1))]); return fs; }
let dl=null; const say=t=>$('saveN').textContent=t;
async function save(name,make){ say('ファイルを準備中'); try{ await dl.save({filename:name,data:zip(await make())}); say('保存した。'); }catch(e){ say(e?.code==='declined'?'保存を取りやめた。':'保存できなかった。'+(e?.message||'')); } }
$('ply').onclick=()=>save('pointcloud.zip',async()=>[['pointcloud.ply',plyBytes()]]); $('png').onclick=()=>save('depth.zip',depthFiles);
const DEMO={v:'demo/walk.mp4',s:'demo/sensors.json'}, SAMPLES=true;
const SAMPLE_BASE=85.579, SAMPLE_AB=[[.3781,.6127],[.6498,.5909]];
/* ==== 撮影しながらの解析 ==== */
const G0=9.81, C={on:false,src:null,imu:[],gps:[],kf:[],log:[],t0:0,live:null,job:null,rec:null,blob:null,ext:'webm',watch:null,stream:null,demo:null}; S.cap=null; S.fuse=null;
const vid=$('vid'), scr=document.createElement('canvas'), sx=scr.getContext('2d',{willReadFrequently:true}); let base=null,prevP=null,pts=[],shs=[],angR=[0,0,0],lastT=0;
const stat=(id,on,txt)=>{ $(id).className=on?'on':''; $(id).lastElementChild.textContent=txt; };
const cue=t=>{ $('cue').textContent=t; };
function reset(src){ stopLive(); Object.assign(C,{on:true,src,imu:[],gps:[],kf:[],log:[],live:null,liveN:0,blob:null,rec:null,t0:src==='demo'?0:performance.now()/1000,demo:null,geoErr:'',done:0}); base=prevP=null; pts=[]; shs=[]; lastT=-1;
  S.run++; kill(); S.busy=false; $('prog').hidden=true; $('err').hidden=true; S.cap=null; S.fuse=null; $('pFuse').hidden=true; $('rawB').hidden=true; tab(1); inset(); for(const i of['stCam','stImu','stGps'])stat(i,false,'待機中'); bar(); $('inset').hidden=false; }
function bar(){ $('rec').textContent=C.on?'撮影を終える':'撮影を始める'; $('demo').hidden=C.on||!DEMO; $('pickV').hidden=C.on; $('rec').hidden=C.on&&C.src==='file'; }
const stopLive=()=>{ C.job?.kill(); C.job=null; };

function onMotion(e){ const a=e.accelerationIncludingGravity,w=e.rotationRate; if(!C.on||!a||a.x===null)return; const n=performance.now(),t=Math.abs(e.timeStamp-n)<2000?e.timeStamp:n; C.imu.push({t:t/1000,a:[a.x,a.y,a.z],w:w&&w.alpha!==null?[w.beta,w.gamma,w.alpha]:[0,0,0],gy:!!(w&&w.alpha!==null)}); }
async function begin(){ // 許可の確認はボタンを押した直後に行う
  const mot=typeof DeviceMotionEvent==='undefined'?Promise.resolve('none'):DeviceMotionEvent.requestPermission?DeviceMotionEvent.requestPermission().catch(()=>'denied'):Promise.resolve('granted');
  const cam=navigator.mediaDevices?.getUserMedia?navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:960},frameRate:{ideal:30}},audio:false}):Promise.reject({name:'NotSupportedError'});
  reset('cam'); stat('stCam',false,'許可を待っている');
  if(navigator.geolocation)C.watch=navigator.geolocation.watchPosition(p=>{ const c=p.coords; C.gps.push({t:performance.now()/1000,lat:c.latitude,lon:c.longitude,alt:c.altitude,acc:c.accuracy,v:c.speed}); },e=>{ C.geoErr=e.code===1?'許可なし':e.code===2?'測位できない':''; },{enableHighAccuracy:true,maximumAge:0,timeout:30000}); else C.geoErr='非対応';
  let st; try{ st=await cam; }catch(e){ C.on=false; endSensors(); bar(); cue(''); $('inset').hidden=true; stat('stCam',false,'使えない'); tip(); return problem(e.name==='NotFoundError'?'カメラが見つからない。':'この画面ではカメラを使えない。'+'カメラの許可と、HTTPSで開いているかを確かめてほしい。'+'撮影済みの動画なら、ここでも解析できる。'); }
  if(!C.on||C.src!=='cam'){ st.getTracks().forEach(t=>t.stop()); return; }
  if(await mot==='granted')addEventListener('devicemotion',onMotion); else C.motErr='許可されていない';
  C.stream=st; vid.srcObject=st; vid.muted=true; await vid.play().catch(()=>{}); C.t0=performance.now()/1000;
  try{ const mt=['video/mp4','video/webm;codecs=vp9','video/webm'].find(m=>MediaRecorder.isTypeSupported(m)); C.ext=mt?.startsWith('video/mp4')?'mp4':'webm'; const ch=[]; C.rec=new MediaRecorder(st,{mimeType:mt,videoBitsPerSecond:6e6}); C.rec.ondataavailable=e=>e.data.size&&ch.push(e.data); C.rec.onstop=()=>{ C.blob=new Blob(ch,{type:mt}); }; C.recT=performance.now()/1000; C.rec.start(1000); }catch{ C.rec=null; }
  loop(); }
const problem=m=>{ $('err').textContent=m; $('err').hidden=false; };
function endSensors(){ removeEventListener('devicemotion',onMotion); if(C.watch!==null){ navigator.geolocation.clearWatch(C.watch); C.watch=null; } C.stream?.getTracks().forEach(t=>t.stop()); C.stream=null; }
let demoData=null; async function playDemo(auto){ reset('demo'); stat('stCam',false,'読み込み中'); const id=S.run; try{ if(!demoData){ const [v,s]=await Promise.all([fetch(DEMO.v).then(r=>{ if(!r.ok)throw 0; return r.blob(); }),fetch(DEMO.s).then(r=>r.json())]); demoData={u:URL.createObjectURL(new Blob([v],{type:'video/mp4'})),s}; } if(id!==S.run)return; C.demo=demoData.s; C.all={imu:C.demo.imu.map(r=>({t:r[0],a:r.slice(1,4),w:r.slice(4,7),gy:true})),gps:C.demo.gps.map(([t,lat,lon,acc])=>({t,lat,lon,acc}))};
    vid.srcObject=null; vid.src=demoData.u; vid.muted=true; vid.playbackRate=1; vid.onended=()=>{ if(C.on&&C.src==='demo')finishCap(); }; await vid.play(); loop(); }catch(e){ if(id!==S.run)return; C.on=false; bar(); $('inset').hidden=true; cue(''); stat('stCam',false,'待機中'); if(!auto)problem('模擬撮影を再生できなかった。'); } }
$('demo').onclick=()=>playDemo(false); $('rec').onclick=()=>C.on?finishCap():begin();

function loop(){ if(!C.on)return; const step=(_,m)=>{ if(!C.on)return; const t=C.src==='demo'?(m?.mediaTime??vid.currentTime):(m?.captureTime??performance.now())/1000; if(t-lastT>.07&&vid.videoWidth){ try{ frame(t); }catch(e){ console.error(e); } lastT=t; } next(); }; const next=()=>vid.requestVideoFrameCallback?vid.requestVideoFrameCallback(step):requestAnimationFrame(n=>step(n)); next(); }
function grab(src,w,h){ const s=Math.min(1,960/Math.max(w,h)),c=document.createElement('canvas'); c.width=Math.round(w*s); c.height=Math.round(h*s); c.getContext('2d').drawImage(src,0,0,c.width,c.height); return c; }
function frame(t){ const vw=vid.videoWidth,vh=vid.videoHeight,W=240,H=Math.round(240*vh/vw/2)*2; if(scr.width!==W||scr.height!==H){ scr.width=W; scr.height=H; base=prevP=null; } sx.drawImage(vid,0,0,W,H); const P=Sense.pyr(Sense.gray(sx.getImageData(0,0,W,H).data,W*H),W,H),sh=Sense.sharp(P[0]);
  if(C.all){ while(C.imu.length<C.all.imu.length&&C.all.imu[C.imu.length].t<=t)C.imu.push(C.all.imu[C.imu.length]); while(C.gps.length<C.all.gps.length&&C.all.gps[C.gps.length].t<=t)C.gps.push(C.all.gps[C.gps.length]); }
  shs.push(sh); if(shs.length>40)shs.shift(); const typ=[...shs].sort((a,b)=>a-b)[shs.length*.6|0],blurry=sh<typ*.5;
  const win=[]; for(let i=C.imu.length-1;i>=0&&C.imu[i].t>t-.15;i--)win.push(Math.hypot(...C.imu[i].w)); const rate=win.reduce((s,v)=>s+v,0)/(win.length||1);
  if(prevP)pts=pts.map(p=>{ const n=Sense.track(prevP,P,p.b); return n&&{a:p.a,b:n}; }).filter(Boolean); prevP=P;
  let turn=0; if(base){ for(let i=C.imu.length-1;i>=0&&C.imu[i].t>base.t;i--){ const p=C.imu[i-1]; if(p)turn+=Math.hypot(...C.imu[i].w)*(C.imu[i].t-p.t); } }
  const mv2=pts.map(p=>Math.hypot(p.a[0]-p.b[0],p.a[1]-p.b[1])).sort((a,b)=>a-b),move=mv2.length?mv2[mv2.length*.75|0]/W:0,par=Sense.parallax(pts.map(p=>p.a),pts.map(p=>p.b)),keep=base?pts.length/base.n:0;
  const few=base&&base.n<18, want=!base||(t-base.t>.3&&(move>.055||keep<.55||turn>7)); let shot=false;
  if(want&&!blurry&&rate<60&&C.kf.length<72){ const c=grab(vid,vw,vh); if(base)C.kf[C.kf.length-1].par=par; C.kf.push({t,c,par:0,turn}); const q=Sense.corners(P[0],14,Math.round(14*H/W)); pts=q.map(p=>({a:p,b:p.slice()})); base={t,n:Math.max(1,q.length)}; shot=true; }
  const old=C.kf.slice(-4,-1),still=old.length===3&&old.every(k=>k.par<.45);
  cue(blurry?'ぶれている。ゆっくり動かす':rate>60?'向きを変えるのが速い':few?'模様が少なく、追跡しにくい':C.kf.length>=72?'写真が上限に達した。撮影を終える':still?'視差が足りない。横へ動く':C.live?.msg&&C.kf.length>7?'位置を復元できていない。横へ動く':C.kf.length<6?'対象の周りを横へ動く':'良好。そのまま動く');
  C.log.push({t,sh,rate,n:pts.length}); draw1(W,H,shot); panel(t);
  if(!C.job&&C.kf.length>=5&&C.kf.length>=(C.liveN||0)+4)quick(); }
function draw1(W,H,shot){ const[x,w,h]=cv($('live')),s=Math.min(w/W,h/H),ox=(w-W*s)/2,oy=(h-H*s)/2; x.lineWidth=2; for(const p of pts){ const X=ox+p.b[0]*s,Y=oy+p.b[1]*s; x.strokeStyle='#ff6fb5'; x.beginPath(); x.moveTo(ox+p.a[0]*s,oy+p.a[1]*s); x.lineTo(X,Y); x.stroke(); x.fillStyle='#fff'; x.beginPath(); x.arc(X,Y,2.4,0,7); x.fill(); } if(shot){ x.strokeStyle='#ff6fb5'; x.lineWidth=6; x.strokeRect(ox+3,oy+3,W*s-6,H*s-6); } }
function hz(){ const a=C.imu; if(a.length<10)return 0; const b=a.slice(-60); return Math.round((b.length-1)/(b[b.length-1].t-b[0].t)); }
function panel(t){ if(!C.on&&!C.kf.length){ drawImu(t); drawGps(); return; } stat('stCam',true,`${C.kf.length}枚を採用`); const im=C.imu.length; stat('stImu',im>0,im?`${hz()||'–'} Hz`+(C.imu[im-1].gy?'':'、角速度なし'):C.motErr||(t-C.t0>1.5?'使えない':'待機中')); const g=C.gps[C.gps.length-1]; stat('stGps',!!g,g?`誤差 約${Math.round(g.acc)} m`:C.geoErr||(C.src==='file'?'記録なし':'測位中')); drawImu(t); drawGps(); }
function drawImu(t){ const[x,W,H]=cv($('cImu')),a=C.imu,full=!C.on&&a.length,t1=full?a[a.length-1].t:t,t0=full?a[0].t:t-6,X=v=>(v-t0)/((t1-t0)||1)*W,ink=getComputedStyle($('ab')).color,mag=getComputedStyle($('dist')).color; x.font='13px Overpass,"Zen Kaku Gothic New",sans-serif'; const hh=(H-4)/2;
  x.fillStyle=mag; x.globalAlpha=.3; for(const k of C.kf)if(k.t>=t0)x.fillRect(X(k.t)-1,0,2,H); x.globalAlpha=1;
  const st=Math.max(1,a.length/900|0),ln=(f,mx,y,c)=>{ x.strokeStyle=c; x.lineWidth=1.8; x.beginPath(); let on=false; for(let i=0;i<a.length;i+=full?st:1)if(a[i].t>=t0&&a[i].t<=t1){ const Y=y-Math.min(1,f(a[i])/mx)*(hh-20); on?x.lineTo(X(a[i].t),Y):x.moveTo(X(a[i].t),Y); on=true; } x.stroke(); };
  ln(m=>Math.abs(Math.hypot(...m.a)-G0),3,hh,mag); ln(m=>Math.hypot(...m.w),90,H-2,ink); const l=a[a.length-1]; x.fillStyle=ink; x.fillText('加速度（重力との差） '+(l&&!full?Math.abs(Math.hypot(...l.a)-G0).toFixed(2)+' m/s²':'上限3 m/s²'),0,13); x.fillText('角速度 '+(l&&!full?Math.hypot(...l.w).toFixed(0)+' 度/s':'上限90度/s'),0,hh+15); }
function drawGps(){ const[x,W,H]=cv($('cGps')),g=C.gps,ink=getComputedStyle($('ab')).color; x.font='13px Overpass,"Zen Kaku Gothic New",sans-serif'; x.fillStyle=ink; if(!g.length){ x.fillText(C.geoErr?`GPS: ${C.geoErr}`:'GPSの軌跡をここに表示する',0,18); return; } const q=g.map(p=>Sense.enu(p,g[0])),l=q[q.length-1],acc=g[g.length-1].acc,xs=q.map(p=>p[0]),ys=q.map(p=>p[1]),x0=Math.min(...xs,l[0]-acc),x1=Math.max(...xs,l[0]+acc),y0=Math.min(...ys,l[1]-acc),y1=Math.max(...ys,l[1]+acc),s=Math.min((W-20)/(x1-x0),(H-34)/(y1-y0)),X=p=>W/2+(p[0]-(x0+x1)/2)*s,Y=p=>(H-20)/2-(p[1]-(y0+y1)/2)*s+4,m=getComputedStyle($('dist')).color;
  x.fillStyle=m; x.globalAlpha=.16; x.beginPath(); x.arc(X(l),Y(l),acc*s,0,7); x.fill(); x.globalAlpha=1; x.strokeStyle=m; x.lineWidth=2.5; x.beginPath(); q.forEach((p,i)=>i?x.lineTo(X(p),Y(p)):x.moveTo(X(p),Y(p))); x.stroke(); x.fillStyle=m; x.beginPath(); x.arc(X(l),Y(l),5,0,7); x.fill(); const u=[1,2,5,10,20,50,100,200,500,1000].filter(v=>v*s<W/3).pop()||1; x.fillStyle=ink; x.fillRect(0,H-6,u*s,2); x.fillText(`${u} m`,0,H-11); x.textAlign='right'; x.fillText('上が北、円は誤差の範囲',W,H-4); }

/* 撮影中の簡易復元: 点とカメラ位置だけを求める */
const thin=(a,n)=>a.length<=n?a.slice():Array.from({length:n},(_,i)=>a[Math.round(i*(a.length-1)/(n-1))]);
const toImg=(k,mx)=>{ const s=Math.min(1,mx/Math.max(k.c.width,k.c.height)),w=Math.round(k.c.width*s),h=Math.round(k.c.height*s),c=document.createElement('canvas'); c.width=w; c.height=h; const x=c.getContext('2d',{willReadFrequently:true}); x.drawImage(k.c,0,0,w,h); const f=+$('f35').value||0; return{w,h,rgba:x.getImageData(0,0,w,h).data,f0:(f||26)/43.27*Math.hypot(w,h),known:!!f}; };
function quick(){ C.liveN=C.kf.length; const use=thin(C.kf,10); C.job=solve(use.map(k=>toImg(k,640)),{maxFeat:1100,sparse:true},2,m=>{ if(m.type==='sparse')C.live={info:m.info,pos:m.pos,col:m.col}; else if(m.type==='error'||m.type==='crash')C.live={...C.live,msg:m.msg}; else return; C.job?.kill(); C.job=null; inset(); }); }
function inset(){ const[x,W,H]=cv($('inset')),L=C.live; x.font='13px Overpass,"Zen Kaku Gothic New",sans-serif'; x.fillStyle='#e9f1ee'; if(!L?.pos){ x.fillText(L?.msg?'まだ復元できない':'復元を待っている',8,18); return; } const on=L.info.cams.filter(c=>c.on),P=on.map(ctr),q=[]; for(let i=0;i<L.pos.length;i+=3)q.push([L.pos[i],L.pos[i+2]]); const all=P.map(p=>[p[0],p[2]]),R=Math.max(.6,...all.map(p=>Math.hypot(...p)))*1.08,s=Math.min(W,H-22)/2/R,X=p=>W/2+p[0]*s,Y=p=>22+(H-22)/2+p[1]*s; q.forEach((p,i)=>{ if(Math.hypot(...p)>R)return; x.fillStyle=`rgb(${L.col[i*3]},${L.col[i*3+1]},${L.col[i*3+2]})`; x.fillRect(X(p),Y(p),2,2); }); x.strokeStyle='#ff6fb5'; x.lineWidth=2; x.beginPath(); all.forEach((p,i)=>i?x.lineTo(X(p),Y(p)):x.moveTo(X(p),Y(p))); x.stroke(); x.fillStyle='#ff6fb5'; all.forEach(p=>{ x.beginPath(); x.arc(X(p),Y(p),3,0,7); x.fill(); }); x.fillStyle='#e9f1ee'; x.fillText(`上から見た図 ${on.length}/${L.info.n}枚`,8,16); }

/* 撮影の終了と本計算 */
async function finishCap(){ if(!C.on)return; C.on=false; stopLive(); vid.pause(); if(C.src==='demo'){ C.imu=C.all.imu; C.gps=C.all.gps; } if(C.rec&&C.rec.state!=='inactive')await new Promise(r=>{ const o=C.rec.onstop; C.rec.onstop=()=>{o();r();}; C.rec.stop(); }); endSensors(); bar(); cue(''); $('inset').hidden=true; cv($('live')); panel(C.imu.length?C.imu[C.imu.length-1].t:0); $('rawB').hidden=!dl||C.src!=='cam';
  if(C.kf.length<4){ S.photos=[]; thumbs(); return problem(`採用できた写真が${C.kf.length}枚しかない。対象の周りを横へ動きながら、10秒以上撮ってほしい。`); } vid.srcObject=null; hand(); }
function hand(){ const use=thin(C.kf,24); S.cap={src:C.src,kf:use,imu:C.imu,gps:C.gps,path:C.demo?.path}; S.photos=use.map(k=>{ const w=k.c.width,h=k.c.height; let grav=null; const g=C.imu.filter(m=>Math.abs(m.t-k.t)<.25); if(g.length)grav=[0,1,2].map(j=>g.reduce((s,m)=>s+m.a[j],0)/g.length); return{c:k.c,w,h,rgba:k.c.getContext('2d').getImageData(0,0,w,h).data,f35:0,grav}; });
  const th=S.photos[0].grav?gravSide():0; S.photos.forEach(p=>{ if(p.grav)p.up=Sense.toCam(th,p.grav); }); S.sample=false; S.sel=use.length>>1; tab(3); start(); }
// 画面の向き: 重力が画面の下へ向くように選ぶ。符号は計算側で映像と照合する
function gravSide(){ const a=screen.orientation?.angle??0; return C.src==='demo'?90:a; }
function fuse(){ const k=S.cap; if(!k)return; const cams=S.info.cams.map((c,i)=>({c,t:k.kf[i].t})).filter(q=>q.c.on).map(q=>({t:q.t,R:q.c.R,c:ctr(q.c)})); const gy=k.imu.some(m=>m.gy),A=gy?Sense.scaleImu(cams,k.imu):{why:k.imu.length?'角速度の記録が無い':'加速度の記録が無い'},B=k.gps.length?Sense.scaleGps(cams,k.gps):{why:'GPSの記録が無い'},okA=A.s&&A.rel<.2,okB=B.s&&B.rel<.2,use=okA&&(!okB||A.rel<=B.rel)?A:okB?B:null; S.fuse={A,B,use}; if(use)S.scale=use.s*100;
  let L=0; for(let i=1;i<cams.length;i++)L+=len(cams[i].c,cams[i-1].c); const T=cams[cams.length-1].t-cams[0].t; if(use&&use.s*L>3)$('unit').value='m'; $('pFuse').hidden=false; $('fS').textContent=use?`±${(use.rel*100).toFixed(0)}%`:'未確定'; $('fL').textContent=use?(use.s*L).toFixed(use.s*L<10?2:1)+' m':'–'; $('fV').textContent=use?(use.s*L/T).toFixed(2)+' m/s':'–';
  const li=[use?`縮尺は${use===A?'加速度':'GPS'}から決めた。±は1標準偏差の推定値である。`:'縮尺を決められなかった。距離は相対値で表示する。実寸が分かる2点を「縮尺に使う」で指定すると長さになる。'];
  li.push(A.s?`加速度: 誤差の推定は${(A.rel*100).toFixed(0)}%。映像との回転の差は${A.rot.toFixed(1)}度、時刻のずれは${(A.td*1000).toFixed(0)}ms。${okA?'':'誤差が大きいため使わない。'}`:`加速度: ${A.why}。`); li.push(B.s?`GPS: 誤差約${Math.round(B.acc)}mに対して移動の広がりが${B.ext.toFixed(1)}m。${okB?'':'移動が短く、縮尺には使えない。'}`:`GPS: ${B.why}。`);
  if(k.path&&use){ const P=t=>{ const i=Math.min(k.path.length-1,Math.round(t*10)); return k.path[i]; }; let g=0,m=0; for(let i=0;i<cams.length;i++)for(let j=0;j<i;j++){ g+=len(P(cams[i].t),P(cams[j].t)); m+=len(cams[i].c,cams[j].c)*use.s; } li.push(`模擬撮影の正解と比べた縮尺の差は${((m/g-1)*100).toFixed(1)}%。映像、加速度、GPSはすべて合成である。`); }
  $('fN').replaceChildren(...li.map(t=>{ const e=document.createElement('li'); e.textContent=t; return e; })); }

/* 撮影済みの動画 */
$('vfile').onchange=async e=>{ const f=e.target.files[0]; e.target.value=''; if(!f)return; reset('file'); const id=S.run; vid.onended=null; vid.srcObject=null; vid.src=URL.createObjectURL(f); vid.muted=true; stat('stImu',false,'動画には無い'); stat('stGps',false,'動画には無い'); const until=(ev,ms)=>new Promise((r,j)=>{ const d=()=>{ clearTimeout(t); vid.removeEventListener(ev,d); r(); },t=setTimeout(()=>{ vid.removeEventListener(ev,d); j(); },ms); vid.addEventListener(ev,d); });
  try{ await until('loadeddata',15000); await vid.play().catch(()=>{}); vid.pause(); const D=Math.min(vid.duration||0,120); if(!(D>1))throw 0; const G=Math.min(24,Math.max(8,Math.round(D*1.6))); $('prog').hidden=false; $('stage').textContent='動画から写真を選別';
    for(let g=0;g<G;g++){ let b=null; $('note').textContent=`${g+1}/${G}枚`; for(let k=0;k<3;k++){ const w=until('seeked',8000); vid.currentTime=Math.min(D-.05,(g+(k+.5)/3)*D/G); await w; if(id!==S.run)return; const W=240,H=Math.round(120*vid.videoHeight/vid.videoWidth)*2; scr.width=W; scr.height=H; sx.drawImage(vid,0,0,W,H); const sh=Sense.sharp({g:Sense.gray(sx.getImageData(0,0,W,H).data,W*H),w:W,h:H}); if(!b||sh>b.sh)b={sh,t:vid.currentTime,c:grab(vid,vid.videoWidth,vid.videoHeight)}; } C.kf.push(b); }
    C.on=false; $('inset').hidden=true; bar(); panel(0); stat('stImu',false,'動画には無い'); stat('stGps',false,'動画には無い'); hand();
  }catch{ if(id!==S.run)return; C.on=false; $('prog').hidden=true; $('inset').hidden=true; bar(); problem('この動画を読み込めなかった。MP4（H.264）で試してほしい。'); } };
$('raw').onclick=()=>save('capture.zip',async()=>{ const o=C.t0,f=[],row=a=>a.map(v=>v??'').join(','); if(C.blob)f.push([`video.${C.ext}`,new Uint8Array(await C.blob.arrayBuffer())]); f.push(['imu.csv',enc('t_s,ax_ms2,ay_ms2,az_ms2,wx_degs,wy_degs,wz_degs\n'+C.imu.map(m=>row([(m.t-o).toFixed(4),...m.a,...m.w])).join('\n'))],['gps.csv',enc('t_s,lat,lon,alt_m,accuracy_m,speed_ms\n'+C.gps.map(g=>row([(g.t-o).toFixed(3),g.lat,g.lon,g.alt,g.acc,g.v])).join('\n'))],['info.json',enc(JSON.stringify({video_start_s:C.recT-o,axes:'W3C DeviceMotion device axes, gravity included',keyframes_s:C.kf.map(k=>+(k.t-o).toFixed(4))},null,1))]); return f; });

dl={save:async({filename,data})=>{ const a=document.createElement('a'); a.href=URL.createObjectURL(data); a.download=filename; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),60000); }};
$('sample').hidden=!SAMPLES; window.__S=S; window.__C=C; measure(); tab(1); bar();
}
