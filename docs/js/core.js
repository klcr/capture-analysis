'use strict';
// 写真測量の計算部。Web Worker の中で動く。
// 流れ: 特徴点(SIFT) → 対応付け → 5点法 → カメラ位置の逐次復元 → バンドル調整 → 平面掃引+SGM → 点群統合
// カメラの式: Xc = R X + t, 画素 = f * d(r) * (Xc.x/Xc.z, Xc.y/Xc.z) + 画像中心

const MESH = typeof importScripts==='function' ? (importScripts('fast.js','mesh.js','shape.js','jpeg.js','pano.js'), Mesh) : require('./mesh.js');
const PANO = typeof importScripts==='function' ? Pano : require('./pano.js'), JPG = typeof importScripts==='function' ? Jpeg : require('./jpeg.js');
const WASM = typeof importScripts==='function' ? FAST : require('./fast.js');
// 深度とぼかしの速い版（tools/fast.c）。使えない端末では、同じ手順のJavaScriptで計算する
let fw; const fast=()=>{ if(fw===undefined)try{ fw={mod:new WebAssembly.Module(Uint8Array.from(atob(WASM),c=>c.charCodeAt(0)))}; }catch{ fw=null; } if(fw&&!fw.f){ const m=new WebAssembly.Memory({initial:4}); fw.m=m; fw.f=new WebAssembly.Instance(fw.mod,{env:{memory:m}}).exports; } return fw; };
const room=n=>{ const d=fw.f.__heap_base.value+n-fw.m.buffer.byteLength; if(d>0)fw.m.grow(Math.ceil(d/65536)); return fw.f.__heap_base.value+15&~15; }, rest=()=>{ if(fw)fw.f=fw.m=null; }; // rest: 深度の作業用メモリーを手放す
const SHAPE = typeof importScripts==='function' ? Shape : require('./shape.js');
let seed = 1;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

/* ---------- 小さな行列 ---------- */
const mv = (R, X) => [R[0]*X[0]+R[1]*X[1]+R[2]*X[2], R[3]*X[0]+R[4]*X[1]+R[5]*X[2], R[6]*X[0]+R[7]*X[1]+R[8]*X[2]];
const mtv = (R, X) => [R[0]*X[0]+R[3]*X[1]+R[6]*X[2], R[1]*X[0]+R[4]*X[1]+R[7]*X[2], R[2]*X[0]+R[5]*X[1]+R[8]*X[2]];
const mm = (A, B) => { const C = new Array(9); for (let i=0;i<3;i++) for (let j=0;j<3;j++) C[i*3+j]=A[i*3]*B[j]+A[i*3+1]*B[3+j]+A[i*3+2]*B[6+j]; return C; };
const tr = A => [A[0],A[3],A[6],A[1],A[4],A[7],A[2],A[5],A[8]];
const dot = (a, b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const norm = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const n = norm(a) || 1; return [a[0]/n, a[1]/n, a[2]/n]; };
const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const median = a => { const s = Float64Array.from(a).sort(); return s.length ? s[s.length >> 1] : 0; };
function rodrigues(w) {
  const th = norm(w); if (th < 1e-12) return [1,-w[2],w[1],w[2],1,-w[0],-w[1],w[0],1];
  const [x,y,z] = [w[0]/th,w[1]/th,w[2]/th], c = Math.cos(th), s = Math.sin(th), v = 1-c;
  return [c+x*x*v, x*y*v-z*s, x*z*v+y*s, y*x*v+z*s, c+y*y*v, y*z*v-x*s, z*x*v-y*s, z*y*v+x*s, c+z*z*v];
}
function orthonormal(R) { // 数値誤差で崩れた回転行列を直す
  const a = unit([R[0],R[1],R[2]]); let b = [R[3],R[4],R[5]]; const d = dot(a,b);
  b = unit([b[0]-d*a[0], b[1]-d*a[1], b[2]-d*a[2]]); const c = cross(a,b);
  return [...a, ...b, ...c];
}
function solve3(A, b) { // 対称3x3
  const [a,d,e,,f,g,,,h] = A;
  const c0=f*h-g*g, c1=e*g-d*h, c2=d*g-e*f, det=a*c0+d*c1+e*c2;
  if (Math.abs(det) < 1e-18) return null;
  const c4=a*h-e*e, c5=d*e-a*g, c8=a*f-d*d;
  return [(c0*b[0]+c1*b[1]+c2*b[2])/det, (c1*b[0]+c4*b[1]+c5*b[2])/det, (c2*b[0]+c5*b[1]+c8*b[2])/det];
}
function cholSolve(A, b, n) { // Aは破壊される
  for (let j=0;j<n;j++) {
    let d = A[j*n+j]; for (let k=0;k<j;k++) d -= A[j*n+k]**2;
    if (!(d > 0)) return null; d = Math.sqrt(d); A[j*n+j] = d;
    for (let i=j+1;i<n;i++) { let s = A[i*n+j]; for (let k=0;k<j;k++) s -= A[i*n+k]*A[j*n+k]; A[i*n+j] = s/d; }
  }
  const x = Float64Array.from(b);
  for (let i=0;i<n;i++) { for (let k=0;k<i;k++) x[i] -= A[i*n+k]*x[k]; x[i] /= A[i*n+i]; }
  for (let i=n-1;i>=0;i--) { for (let k=i+1;k<n;k++) x[i] -= A[k*n+i]*x[k]; x[i] /= A[i*n+i]; }
  return x;
}

/* ---------- 画像 ---------- */
function toGray(rgba, w, h) {
  const g = new Float32Array(w*h);
  for (let i=0,j=0;i<g.length;i++,j+=4) g[i] = 0.299*rgba[j]+0.587*rgba[j+1]+0.114*rgba[j+2];
  return g;
}
function blur(src, w, h, sigma, slow) {
  const r = Math.max(1, Math.ceil(sigma*3)), k = new Float32Array(r+1); let s = 0;
  for (let i=0;i<=r;i++) { k[i] = Math.exp(-i*i/(2*sigma*sigma)); s += i ? 2*k[i] : k[i]; }
  for (let i=0;i<=r;i++) k[i] /= s;
  if(!slow&&fast()){ const n=w*h*4,b=room(n*3+(w+4*r+16)*4+64),B=()=>fw.m.buffer,K=b+n*3; new Float32Array(B(),b,w*h).set(src); new Float32Array(B(),K,r+1).set(k); fw.f.blur(b,w,h,K,r,b+n,b+n*2,K+(r+4)*4); return new Float32Array(B(),b+n*2,w*h).slice(); }
  const tmp = new Float32Array(w*h), out = new Float32Array(w*h), line = new Float32Array(w+2*r);
  for (let y=0;y<h;y++) {
    const o = y*w;
    for (let x=-r;x<w+r;x++) line[x+r] = src[o+(x<0?0:x>=w?w-1:x)];
    for (let x=0;x<w;x++) { let v = line[x+r]*k[0]; for (let i=1;i<=r;i++) v += k[i]*(line[x+r-i]+line[x+r+i]); tmp[o+x] = v; }
  }
  for (let y=0;y<h;y++) {
    const o = y*w;
    for (let x=0;x<w;x++) out[o+x] = tmp[o+x]*k[0];
    for (let i=1;i<=r;i++) {
      const a = Math.max(0,y-i)*w, b = Math.min(h-1,y+i)*w, ki = k[i];
      for (let x=0;x<w;x++) out[o+x] += ki*(tmp[a+x]+tmp[b+x]);
    }
  }
  return out;
}
function resizeRGBA(src, w, h, W, H) { // 面積平均で縮小
  const out = new Uint8ClampedArray(W*H*4), sx = w/W, sy = h/H;
  for (let y=0;y<H;y++) for (let x=0;x<W;x++) {
    const x0 = Math.floor(x*sx), x1 = Math.max(x0+1, Math.min(w, Math.round((x+1)*sx)));
    const y0 = Math.floor(y*sy), y1 = Math.max(y0+1, Math.min(h, Math.round((y+1)*sy)));
    let r=0,g=0,b=0,n=0;
    for (let v=y0;v<y1;v++) for (let u=x0;u<x1;u++) { const i=(v*w+u)*4; r+=src[i]; g+=src[i+1]; b+=src[i+2]; n++; }
    const o=(y*W+x)*4; out[o]=r/n; out[o+1]=g/n; out[o+2]=b/n; out[o+3]=255;
  }
  return out;
}

/* ---------- 特徴点 (SIFT) ---------- */
function sift(gray, w0, h0, maxN) {
  // 明暗差の基準は写真の明るさに比例させる。固定にすると、暗い写真で特徴点が残らず、明るさの違う写真を足せない
  let lum=0; for(let i=0;i<gray.length;i+=7)lum+=gray[i]; const T=2.2*Math.max(.25,Math.min(1,lum/Math.ceil(gray.length/7)/90));
  const S = 3, s0 = 1.6, kk = 2**(1/S), feats = [];
  let base = blur(gray, w0, h0, Math.sqrt(s0*s0-0.25)), w = w0, h = h0;
  for (let oct=0; Math.min(w,h) >= 32 && oct < 6; oct++) {
    const G = [base];
    for (let i=1;i<S+3;i++) { const p = s0*kk**(i-1); G.push(blur(G[i-1], w, h, p*Math.sqrt(kk*kk-1))); }
    const D = []; for (let i=0;i<S+2;i++) { const d = new Float32Array(w*h), a=G[i], b=G[i+1]; for (let j=0;j<d.length;j++) d[j]=b[j]-a[j]; D.push(d); }
    const scale = 2**oct;
    for (let s=1;s<=S;s++) {
      const A=D[s-1], B=D[s], C=D[s+1];
      for (let y=6;y<h-6;y++) for (let x=6;x<w-6;x++) {
        const i=y*w+x, v=B[i]; if (v<T && v>-T) continue;
        let ok = true; const sg = v>0?1:-1, av=v*sg;
        for (let dy=-w;dy<=w && ok;dy+=w) for (let dx=-1;dx<=1;dx++) { const j=i+dy+dx; if ((j!==i && B[j]*sg>=av) || A[j]*sg>=av || C[j]*sg>=av) { ok=false; break; } }
        if (!ok) continue;
        const dxx=B[i+1]+B[i-1]-2*v, dyy=B[i+w]+B[i-w]-2*v, dxy=(B[i+w+1]-B[i+w-1]-B[i-w+1]+B[i-w-1])/4;
        const t=dxx+dyy, det=dxx*dyy-dxy*dxy; if (det<=0 || t*t*10 > 121*det) continue;
        const gx=(B[i+1]-B[i-1])/2, gy=(B[i+w]-B[i-w])/2;
        const ox=-(dyy*gx-dxy*gy)/det, oy=-(dxx*gy-dxy*gx)/det; if (Math.abs(ox)>1 || Math.abs(oy)>1) continue;
        const ss=C[i]+A[i]-2*v, os = ss ? Math.max(-.5,Math.min(.5,-(C[i]-A[i])/2/ss)) : 0;
        feats.push({ x:x+ox, y:y+oy, s:s0*kk**(s+os), lv:s, G:G[s], w, h, scale, r:av });
      }
    }
    const nb = G[S], nw = w>>1, nh = h>>1; base = new Float32Array(nw*nh);
    for (let y=0;y<nh;y++) for (let x=0;x<nw;x++) base[y*nw+x] = nb[2*y*w+2*x];
    w = nw; h = nh;
  }
  // 画面全体に散らばるよう、升目ごとに強い順で採る
  feats.sort((a,b)=>b.r-a.r);
  const gc = 16, cells = new Map();
  for (const f of feats) { const c = Math.floor(f.x*f.scale/w0*gc)+gc*Math.floor(f.y*f.scale/h0*gc); if (!cells.has(c)) cells.set(c,[]); const a=cells.get(c); f.rank=a.length; a.push(f); }
  feats.sort((a,b)=>a.rank-b.rank || b.r-a.r);
  const X=[], Y=[], desc=[];
  const hist = new Float32Array(36), H = new Float32Array(6*6*10);
  const turn=new Map(), ways=g=>{ let t=turn.get(g); if(!t)turn.set(g,t=new Float64Array(g.length).fill(9)); return t; }; // 画素ごとの勾配の向き。特徴点の窓は重なるので、一度求めたら使い回す。9は未計算
  for (const f of feats) {
    if (X.length >= maxN) break;
    const { G:g, w:W, h:Hh } = f, th=ways(g), cx=Math.round(f.x), cy=Math.round(f.y);
    hist.fill(0);
    const sg=1.5*f.s, R=Math.round(3*sg);
    for (let dy=-R;dy<=R;dy++) for (let dx=-R;dx<=R;dx++) {
      const x=cx+dx,y=cy+dy; if (x<1||y<1||x>=W-1||y>=Hh-1) continue;
      const i=y*W+x, a=g[i+1]-g[i-1], b=g[i+W]-g[i-W];
      if(th[i]===9)th[i]=Math.atan2(b,a); let q=Math.round(th[i]*18/Math.PI); if (q<0) q+=36;
      hist[q%36] += Math.sqrt(a*a+b*b)*Math.exp(-(dx*dx+dy*dy)/(2*sg*sg));
    }
    for (let k=0;k<2;k++) { let p=hist[35], first=hist[0]; for (let i=0;i<36;i++) { const c=hist[i], n=i<35?hist[i+1]:first; hist[i]=(p+2*c+n)/4; p=c; } }
    let mx=0; for (const v of hist) if (v>mx) mx=v;
    for (let i=0;i<36;i++) {
      const c=hist[i], l=hist[(i+35)%36], r=hist[(i+1)%36];
      if (c<mx*.85 || c<=l || c<r || X.length>=maxN) continue;
      const ang=(i+.5*(l-r)/(l-2*c+r))*Math.PI/18;
      // 記述子 4x4x8
      H.fill(0); const cell=3*f.s, ca=Math.cos(ang)/cell, sa=Math.sin(ang)/cell, RR=Math.min(Math.round(cell*Math.SQRT2*2.5), 60);
      for (let dy=-RR;dy<=RR;dy++) for (let dx=-RR;dx<=RR;dx++) {
        const u=ca*dx+sa*dy, v=-sa*dx+ca*dy, bu=u+1.5, bv=v+1.5; if (bu<=-1||bu>=4||bv<=-1||bv>=4) continue;
        const x=cx+dx,y=cy+dy; if (x<1||y<1||x>=W-1||y>=Hh-1) continue;
        const i2=y*W+x, a=g[i2+1]-g[i2-1], b=g[i2+W]-g[i2-W];
        if(th[i2]===9)th[i2]=Math.atan2(b,a); let o=(th[i2]-ang)*4/Math.PI; while(o<0)o+=8; while(o>=8)o-=8;
        const m=Math.sqrt(a*a+b*b)*Math.exp(-(u*u+v*v)/8);
        const iu=Math.floor(bu), iv=Math.floor(bv), io=Math.floor(o), fu=bu-iu, fv=bv-iv, fo=o-io;
        const q=((iv+1)*6+iu+1)*10+io, m0=m*(1-fv), m1=m*fv, a0=m0*(1-fu), a1=m0*fu, a2=m1*(1-fu), a3=m1*fu, go=1-fo;
        H[q]+=a0*go; H[q+1]+=a0*fo; H[q+10]+=a1*go; H[q+11]+=a1*fo; H[q+60]+=a2*go; H[q+61]+=a2*fo; H[q+70]+=a3*go; H[q+71]+=a3*fo;
      }
      const d=new Float32Array(128); let n2=0;
      for (let v=0;v<4;v++) for (let u=0;u<4;u++) { const q=((v+1)*6+u+1)*10; H[q]+=H[q+8]; for (let o=0;o<8;o++) { const e=H[q+o]; d[(v*4+u)*8+o]=e; n2+=e*e; } }
      n2=Math.sqrt(n2)||1; let n1=0; for (let k=0;k<128;k++) { d[k]=Math.min(.2,d[k]/n2); n1+=d[k]; }
      const q=new Uint8Array(128); for (let k=0;k<128;k++) q[k]=Math.min(255,Math.sqrt(d[k]/n1)*512);
      X.push(f.x*f.scale); Y.push(f.y*f.scale); desc.push(q);
    }
  }
  const n=X.length, all=new Uint8Array(n*128); desc.forEach((d,i)=>all.set(d,i*128));
  return { n, x:Float32Array.from(X), y:Float32Array.from(Y), d:all };
}
// 照合の内側。SIMDが使える端末では約10倍速い。中身は tools/match_wasm.js
const SIMD='AGFzbQEAAAABDQFgCX9/f39/f39/fwACCAEBZQFtAgABAwIBAAcFAQFmAAAKtwQBtAQDCH8BewF/A0AgACAJQQh0aiELIAQgCUECdGooAgAhEkGAlOvcAyENQYCU69wDIQ5BfyEPQQAhCiACIQwDQCAL/QAEACAM/QAEAP26ASAL/QAEECAM/QAEEP26Af2uASAL/QAEICAM/QAEIP26Af2uASAL/QAEMCAM/QAEMP26Af2uASAL/QAEQCAM/QAEQP26Af2uASAL/QAEUCAM/QAEUP26Af2uASAL/QAEYCAM/QAEYP26Af2uASAL/QAEcCAM/QAEcP26Af2uASAL/QAEgAEgDP0ABIAB/boB/a4BIAv9AASQASAM/QAEkAH9ugH9rgEgC/0ABKABIAz9AASgAf26Af2uASAL/QAEsAEgDP0ABLAB/boB/a4BIAv9AATAASAM/QAEwAH9ugH9rgEgC/0ABNABIAz9AATQAf26Af2uASAL/QAE4AEgDP0ABOAB/boB/a4BIAv9AATwASAM/QAE8AH9ugH9rgEhESARIBEgEf0NCAkKCwwNDg8AAQIDBAUGB/2uASERIBIgBSAKQQJ0aigCAGogEf0bACAR/RsBakEBdGshECAQIAcgCkECdGooAgBIBEAgByAKQQJ0aiAQNgIAIAggCkECdGogCTYCAAsgECAOSARAIBAgDUgEQCANIQ4gECENIAohDwUgECEOCwsgDEGAAmohDCAKQQFqIgogA0gNAAsgBiAPNgIAIAYgDTYCBCAGIA42AgggBkEMaiEGIAlBAWoiCSABSA0ACws=';
let wa; const simd=()=>{ if(wa===undefined)try{ const mem=new WebAssembly.Memory({initial:1}),f=new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(SIMD),c=>c.charCodeAt(0))),{e:{m:mem}}).exports.f; wa={mem,f}; }catch{ wa=null; } return wa; };
function matchFast(A, B) {
  const w=wa,na=A.n,nb=B.n,b=na*256,A2=b+nb*256,B2=A2+na*4,out=B2+nb*4,cb=out+na*12,ci=cb+nb*4,need=ci+nb*4-w.mem.buffer.byteLength; if(need>0)w.mem.grow(Math.ceil(need/65536));
  const h=new Int16Array(w.mem.buffer),v=new Int32Array(w.mem.buffer); for(const[F,o,l]of[[A,0,A2],[B,b,B2]]){ h.set(F.n*128===F.d.length?F.d:F.d.subarray(0,F.n*128),o/2); for(let i=0;i<F.n;i++){ let s=0; for(let k=i*128;k<i*128+128;k++)s+=F.d[k]*F.d[k]; v[l/4+i]=s; } }
  v.fill(1e9,cb/4,cb/4+nb); v.fill(-1,ci/4,ci/4+nb); w.f(0,na,b,nb,A2,B2,out,cb,ci); const r=[]; for(let i=0,o=out/4;i<na;i++,o+=3){ const j=v[o]; if(j>=0&&v[ci/4+j]===i&&v[o+1]<.64*v[o+2])r.push([i,j]); } return r;
}
function match(A, B) { if(!A.n||!B.n)return []; if(simd())return matchFast(A,B); return matchSlow(A,B); }
function matchSlow(A, B) {
  const a=A.d, b=B.d, best=new Int32Array(A.n).fill(-1), b1=new Int32Array(A.n), b2=new Int32Array(A.n);
  const cb=new Int32Array(B.n).fill(1e9), ci=new Int32Array(B.n).fill(-1);
  for (let i=0;i<A.n;i++) {
    let m1=1e9, m2=1e9, mi=-1; const o=i*128;
    for (let j=0;j<B.n;j++) {
      const p=j*128, lim=m2>cb[j]?m2:cb[j]; let s=0, k=0;
      for (;k<128;k+=8) {
        const d0=a[o+k]-b[p+k],d1=a[o+k+1]-b[p+k+1],d2=a[o+k+2]-b[p+k+2],d3=a[o+k+3]-b[p+k+3],d4=a[o+k+4]-b[p+k+4],d5=a[o+k+5]-b[p+k+5],d6=a[o+k+6]-b[p+k+6],d7=a[o+k+7]-b[p+k+7];
        s+=d0*d0+d1*d1+d2*d2+d3*d3+d4*d4+d5*d5+d6*d6+d7*d7;
        if (s>=lim) break;
      }
      if (k<128) continue;
      if (s<cb[j]) { cb[j]=s; ci[j]=i; }
      if (s<m1) { m2=m1; m1=s; mi=j; } else if (s<m2) m2=s;
    }
    best[i]=mi; b1[i]=m1; b2[i]=m2;
  }
  const out=[]; for (let i=0;i<A.n;i++) if (best[i]>=0 && ci[best[i]]===i && b1[i]<.64*b2[i]) out.push([i,best[i]]);
  return out;
}

/* ---------- 5点法 ---------- */
const M3=[[3,0,0],[0,3,0],[2,1,0],[1,2,0],[2,0,1],[2,0,0],[0,2,1],[0,2,0],[1,1,1],[1,1,0],[1,0,2],[1,0,1],[1,0,0],[0,1,2],[0,1,1],[0,1,0],[0,0,3],[0,0,2],[0,0,1],[0,0,0]];
const M2=[[2,0,0],[1,1,0],[1,0,1],[1,0,0],[0,2,0],[0,1,1],[0,1,0],[0,0,2],[0,0,1],[0,0,0]], M1=[[1,0,0],[0,1,0],[0,0,1],[0,0,0]];
const ix=(L,e)=>L.findIndex(m=>m[0]===e[0]&&m[1]===e[1]&&m[2]===e[2]), add3=(p,q)=>[p[0]+q[0],p[1]+q[1],p[2]+q[2]];
const T11=M1.map(p=>M1.map(q=>ix(M2,add3(p,q)))), T21=M2.map(p=>M1.map(q=>ix(M3,add3(p,q))));
const mul11=(a,b,o,s)=>{ for(let i=0;i<4;i++)for(let j=0;j<4;j++)o[T11[i][j]]+=s*a[i]*b[j]; };
const mul21=(a,b,o,s)=>{ for(let i=0;i<10;i++)for(let j=0;j<4;j++)o[T21[i][j]]+=s*a[i]*b[j]; };
const pmul=(a,b)=>{ const o=new Float64Array(a.length+b.length-1); for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)o[i+j]+=a[i]*b[j]; return o; };
const psub=(a,b)=>{ const n=Math.max(a.length,b.length),o=new Float64Array(n); for(let i=0;i<n;i++)o[i]=(a[i]||0)-(b[i]||0); return o; };
const peval=(p,z)=>{ let v=0; for(let i=p.length-1;i>=0;i--)v=v*z+p[i]; return v; };
function realRoots(p) { // Durand–Kerner
  const n=p.length-1, L=p[n]; if (Math.abs(L)<1e-14) return [];
  const c=Array.from(p,v=>v/L), re=[], im=[]; let R=0; for(let i=0;i<n;i++) R=Math.max(R,Math.abs(c[i])**(1/(n-i)));
  for(let i=0;i<n;i++){ re.push(R*Math.cos(2*Math.PI*i/n+.4)); im.push(R*Math.sin(2*Math.PI*i/n+.4)); }
  for(let it=0;it<80;it++){ let mv2=0;
    for(let i=0;i<n;i++){ let a=1,b=0; for(let k=n-1;k>=0;k--){ const t=a*re[i]-b*im[i]+c[k]; b=a*im[i]+b*re[i]; a=t; }
      let q=1,r=0; for(let j=0;j<n;j++) if(j!==i){ const x=re[i]-re[j],y=im[i]-im[j],t=q*x-r*y; r=q*y+r*x; q=t; }
      const m=q*q+r*r||1e-300, dx=(a*q+b*r)/m, dy=(b*q-a*r)/m; re[i]-=dx; im[i]-=dy; mv2=Math.max(mv2,Math.abs(dx)+Math.abs(dy)); }
    if(mv2<1e-10*R) break; }
  const out=[]; for(let i=0;i<n;i++) if(Math.abs(im[i])<1e-5*(1+Math.abs(re[i]))) out.push(re[i]); return out;
}
function fivePoint(P, Q) { // Qᵀ E P = 0
  const A=[]; for(let i=0;i<5;i++){ const [x,y]=P[i],[u,v]=Q[i]; A.push([u*x,u*y,u,v*x,v*y,v,x,y,1]); }
  const cols=[0,1,2,3,4,5,6,7,8];
  for(let r=0;r<5;r++){ let pi=r,pj=r,pv=0; for(let i=r;i<5;i++)for(let j=r;j<9;j++){ const v=Math.abs(A[i][cols[j]]); if(v>pv){pv=v;pi=i;pj=j;} }
    if(pv<1e-12) return []; [A[r],A[pi]]=[A[pi],A[r]]; [cols[r],cols[pj]]=[cols[pj],cols[r]];
    const pr=A[r],d=pr[cols[r]]; for(let j=0;j<9;j++)pr[j]/=d;
    for(let i=0;i<5;i++) if(i!==r){ const f=A[i][cols[r]]; if(f) for(let j=0;j<9;j++)A[i][j]-=f*pr[j]; } }
  const N=[]; for(let k=5;k<9;k++){ const v=new Array(9).fill(0); v[cols[k]]=1; for(let r=0;r<5;r++)v[cols[r]]=-A[r][cols[k]];
    for(const u of N){ let d=0; for(let i=0;i<9;i++)d+=u[i]*v[i]; for(let i=0;i<9;i++)v[i]-=d*u[i]; }
    const n=Math.hypot(...v); N.push(v.map(q=>q/n)); }
  const E=[]; for(let i=0;i<9;i++)E.push([N[0][i],N[1][i],N[2][i],N[3][i]]);
  const M=[], EE=[], t=new Float64Array(10);
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){ const o=new Float64Array(10); for(let k=0;k<3;k++)mul11(E[i*3+k],E[j*3+k],o,1); EE.push(o); }
  for(let k=0;k<10;k++)t[k]=(EE[0][k]+EE[4][k]+EE[8][k])/2;
  for(const i of[0,4,8])for(let k=0;k<10;k++)EE[i][k]-=t[k];
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){ const o=new Float64Array(20); for(let k=0;k<3;k++)mul21(EE[i*3+k],E[k*3+j],o,1); M.push(o); }
  const D=new Float64Array(20); for(const[a,b,c]of[[0,4,8],[1,5,6],[2,3,7]]){ const q=new Float64Array(10); const[e,f]=a===0?[5,7]:a===1?[3,8]:[4,6];
    mul11(E[b],E[c],q,1); mul11(E[e],E[f],q,-1); mul21(q,E[a],D,1); } M.push(D);
  for(let r=0;r<10;r++){ let p=r; for(let i=r+1;i<10;i++)if(Math.abs(M[i][r])>Math.abs(M[p][r]))p=i; if(Math.abs(M[p][r])<1e-13)return [];
    [M[r],M[p]]=[M[p],M[r]]; const d=M[r][r]; for(let j=r;j<20;j++)M[r][j]/=d;
    for(let i=0;i<10;i++)if(i!==r){ const f=M[i][r]; if(f)for(let j=r;j<20;j++)M[i][j]-=f*M[r][j]; } }
  const B=[4,6,8].map(r=>{ const e=M[r],f=M[r+1]; return [[e[12],e[11]-f[12],e[10]-f[11],-f[10]],[e[15],e[14]-f[15],e[13]-f[14],-f[13]],[e[19],e[18]-f[19],e[17]-f[18],e[16]-f[17],-f[16]]]; });
  const m=(a,b,c,d)=>psub(pmul(a,d),pmul(b,c));
  const p0=pmul(B[0][0],m(B[1][1],B[1][2],B[2][1],B[2][2])),p1=pmul(B[0][1],m(B[1][0],B[1][2],B[2][0],B[2][2])),p2=pmul(B[0][2],m(B[1][0],B[1][1],B[2][0],B[2][1]));
  const det=psub(p0,psub(p1,p2)), out=[];
  for(const z of realRoots(det)){ const V=B.map(r=>r.map(p=>peval(p,z))); let c=null,cw=0;
    for(const[i,j]of[[0,1],[0,2],[1,2]]){ const q=cross(V[i],V[j]); if(Math.abs(q[2])>cw){cw=Math.abs(q[2]);c=q;} }
    if(!c||cw<1e-14)continue; const x=c[0]/c[2],y=c[1]/c[2]; out.push(E.map(e=>e[0]*x+e[1]*y+e[2]*z+e[3])); }
  return out;
}
function poses(E) { // E=[b]R を満たす4通り
  const c=[cross([E[3],E[4],E[5]],[E[6],E[7],E[8]]),cross([E[6],E[7],E[8]],[E[0],E[1],E[2]]),cross([E[0],E[1],E[2]],[E[3],E[4],E[5]])].flat();
  const bb=E.reduce((s,v)=>s+v*v,0)/2, col=[0,1,2].map(j=>cross([E[j],E[3+j],E[6+j]],[E[(j+1)%3],E[3+(j+1)%3],E[6+(j+1)%3]])).sort((a,b)=>norm(b)-norm(a))[0];
  const b=unit(col).map(v=>v*Math.sqrt(bb)), be=mm([0,-b[2],b[1],b[2],0,-b[0],-b[1],b[0],0],E);
  const R1=orthonormal(c.map((v,i)=>(v-be[i])/bb)), R2=orthonormal(c.map((v,i)=>(v+be[i])/bb)), t=unit(b), n=t.map(v=>-v);
  return [[R1,t],[R1,n],[R2,t],[R2,n]];
}
// カメラ1が原点のとき、2本の視線の交点と視差角
function tri2(R, t, p, q) {
  const d1=[p[0],p[1],1], d2=mtv(R,[q[0],q[1],1]), c=mtv(R,t).map(v=>-v);
  const a=dot(d1,d1), b=dot(d1,d2), e=dot(d2,d2), f=dot(d1,c), g=dot(d2,c), den=a*e-b*b; if(den<1e-12)return null;
  const s=(f*e-b*g)/den, u=(b*f-a*g)/den; if(s<=0||u<=0)return null;
  return { X:[(d1[0]*s+c[0]+d2[0]*u)/2,(d1[1]*s+c[1]+d2[1]*u)/2,(d1[2]*s+c[2]+d2[2]*u)/2], ang:Math.acos(Math.min(1,b/Math.sqrt(a*e))) };
}
function relPose(P, Q, th) {
  const n=P.length; if(n<12)return null; const t2=th*th; let best=null,bc=0,maxIt=600;
  for(let it=0;it<maxIt;it++){ const S=new Set(); while(S.size<5)S.add(Math.floor(rnd()*n)); const id=[...S];
    for(const E of fivePoint(id.map(i=>P[i]),id.map(i=>Q[i]))){ let c=0;
      for(let i=0;i<n;i++){ const x=P[i][0],y=P[i][1],u=Q[i][0],v=Q[i][1],a=E[0]*x+E[1]*y+E[2],b=E[3]*x+E[4]*y+E[5],w=E[6]*x+E[7]*y+E[8],d=E[0]*u+E[3]*v+E[6],e=E[1]*u+E[4]*v+E[7],r=u*a+v*b+w; const s=r*r/(a*a+b*b+d*d+e*e); if(s<t2)c+=1-s/t2; }
      if(c>bc){ bc=c; best=E; const p=Math.min(.99,c/n); maxIt=Math.min(maxIt,Math.max(60,Math.ceil(Math.log(.001)/Math.log(1-p**5+1e-12)))); } } }
  if(!best)return null; const E=best, inl=[];
  for(let i=0;i<n;i++){ const x=P[i][0],y=P[i][1],u=Q[i][0],v=Q[i][1],a=E[0]*x+E[1]*y+E[2],b=E[3]*x+E[4]*y+E[5],w=E[6]*x+E[7]*y+E[8],d=E[0]*u+E[3]*v+E[6],e=E[1]*u+E[4]*v+E[7],r=u*a+v*b+w; if(r*r/(a*a+b*b+d*d+e*e)<t2)inl.push(i); }
  let bp=null,bn=-1; for(const[R,t]of poses(E)){ const ang=[]; for(const i of inl){ const T=tri2(R,t,P[i],Q[i]); if(T)ang.push(T.ang); } if(ang.length>bn){bn=ang.length;bp={R,t,ang:median(ang)*180/Math.PI,front:ang.length};} }
  return { ...bp, inl };
}

/* ---------- バンドル調整 ---------- */
// cams:[{R,t,f0,on}] sh:{g,k1,k2} pts:[{X,obs:[[cam,u,v],...]}] (u,vは画像中心からの画素)
function project(c, sh, X) {
  const p=mv(c.R,X), z=p[2]+c.t[2], x=(p[0]+c.t[0])/z, y=(p[1]+c.t[1])/z, r=x*x+y*y, d=c.f0*Math.exp(sh.g)*(1+sh.k1*r+sh.k2*r*r);
  return [d*x, d*y, z];
}
function undist(c, sh, u, v) {
  const f=c.f0*Math.exp(sh.g), a=u/f, b=v/f; let x=a, y=b;
  for(let i=0;i<8;i++){ const r=x*x+y*y, d=1+sh.k1*r+sh.k2*r*r; x=a/d; y=b/d; } return [x,y];
}
function bundle(cams, sh, pts, iters, opt) {
  const free=opt.free, act=cams.map((c,i)=>i).filter(i=>cams[i].on&&(!free||free.has(i))), idx=new Int32Array(cams.length).fill(-1); act.forEach((c,i)=>idx[c]=free?i:i-1); // 先頭は固定。freeがあれば、その写真だけを動かしてレンズの値も固定する
  const nc=(act.length-(free?0:1))*6, from=opt.from??1e9, ns=from<1e9?4:3, n=nc+ns, hub=opt.huber||1.5, pw=[1/opt.sg**2, 1/.06**2, 1/.03**2, 1/.1**2]; // from番以降の写真は別のレンズとみなし、焦点距離の倍率を1つ余分に解く
  const lens=cs=>{ const c=cs.find((c,i)=>i>=from&&c.on); return c?Math.log(c.f0/(c.f1||c.f0)):0; };
  const cost=(cs,s,ps)=>{ let e=s.g*s.g*pw[0]+s.k1*s.k1*pw[1]+s.k2*s.k2*pw[2]+(ns>3?lens(cs)**2*pw[3]:0); ps.forEach((p,i)=>{ for(const o of pts[i].obs){ const q=project(cs[o[0]],s,p); if(q[2]<=1e-6){e+=1e4;continue;} const r=Math.hypot(q[0]-o[1],q[1]-o[2]); e+=r<hub?r*r:2*hub*r-hub*hub; } }); return e; };
  const cj=new Float64Array(6), sj=new Float64Array(4), Y=new Float64Array(18); let lam=1e-3, cur=cost(cams,sh,pts.map(p=>p.X));
  for(let it=0;it<iters;it++){
    const S=new Float64Array(n*n), g=new Float64Array(n), store=[], fc=cams.map(c=>c.f0*Math.exp(sh.g));
    for(const p of pts){ const V=new Float64Array(9), gp=[0,0,0], W=[], Ws=new Float64Array(ns*3), X0=p.X[0], X1=p.X[1], X2=p.X[2];
      for(const ob of p.obs){ const ci=ob[0], c=cams[ci], R=c.R, Q0=R[0]*X0+R[1]*X1+R[2]*X2, Q1=R[3]*X0+R[4]*X1+R[5]*X2, Q2=R[6]*X0+R[7]*X1+R[8]*X2, z=Q2+c.t[2]; if(z<=1e-6)continue; const x=(Q0+c.t[0])/z, y=(Q1+c.t[1])/z, r=x*x+y*y, f=fc[ci], d=1+sh.k1*r+sh.k2*r*r, dd=sh.k1+2*sh.k2*r;
        const e0=f*d*x-ob[1], e1=f*d*y-ob[2], en=Math.hypot(e0,e1), w=en<hub?1:hub/en;
        const a=f*(d+2*x*x*dd)/z, b=f*2*x*y*dd/z, h=f*(d+2*y*y*dd)/z, own=ci>=from?1:0, k=idx[ci];
        const Wc=k>=0?new Float64Array(18):null;
        for(let m=0;m<2;m++){ const j0=m?b:a, j1=m?h:b, j2=m?-(b*x+h*y):-(a*x+b*y), q=m?y:x, we=w*(m?e1:e0);
          cj[0]=Q1*j2-Q2*j1; cj[1]=Q2*j0-Q0*j2; cj[2]=Q0*j1-Q1*j0; cj[3]=j0; cj[4]=j1; cj[5]=j2; sj[0]=f*d*q; sj[1]=f*r*q; sj[2]=f*r*r*q; sj[3]=own*f*d*q;
          const x0=R[0]*j0+R[3]*j1+R[6]*j2, x1=R[1]*j0+R[4]*j1+R[7]*j2, x2=R[2]*j0+R[5]*j1+R[8]*j2, w0=w*x0, w1=w*x1;
          gp[0]-=x0*we; gp[1]-=x1*we; gp[2]-=x2*we; V[0]+=w0*x0; V[1]+=w0*x1; V[2]+=w0*x2; V[4]+=w1*x1; V[5]+=w1*x2; V[8]+=w*x2*x2;
          for(let i=0;i<ns;i++){ const v=w*sj[i], o=(nc+i)*n+nc; g[nc+i]-=sj[i]*we; for(let j=0;j<ns;j++)S[o+j]+=v*sj[j]; if(!free||i>2){ Ws[i*3]+=v*x0; Ws[i*3+1]+=v*x1; Ws[i*3+2]+=v*x2; } }
          if(k>=0){ const o=k*6; for(let i=0;i<6;i++){ const v=w*cj[i], l=(o+i)*n+o; g[o+i]-=cj[i]*we; for(let j=0;j<6;j++)S[l+j]+=v*cj[j]; for(let j=0;j<ns;j++)S[(nc+j)*n+o+i]+=v*sj[j]; Wc[i*3]+=v*x0; Wc[i*3+1]+=v*x1; Wc[i*3+2]+=v*x2; } } }
        if(k>=0)W.push([k*6,Wc,6]); }
      W.push([nc,Ws,ns]); store.push([V,gp,W]); }
    for(let i=0;i<ns;i++){ const q=i>2?lens(cams):[sh.g,sh.k1,sh.k2][i]; S[(nc+i)*n+nc+i]+=pw[i]; g[nc+i]-=pw[i]*q; if(free&&i<3){ S[(nc+i)*n+nc+i]=1; g[nc+i]=0; for(let j=0;j<n;j++)if(j!==nc+i)S[(nc+i)*n+j]=S[j*n+nc+i]=0; } }
    let done=false;
    for(let tr2=0;tr2<6;tr2++){
      const A=S.slice(), b=g.slice(), inv=[];
      for(let i=0;i<n;i++)A[i*n+i]+=lam*(S[i*n+i]+1e-6);
      for(const[V,gp,W]of store){ const a=V[0]*(1+lam)+1e-9,d=V[1],e=V[2],f=V[4]*(1+lam)+1e-9,q=V[5],h=V[8]*(1+lam)+1e-9;
        const c0=f*h-q*q,c1=e*q-d*h,c2=d*q-e*f,c4=a*h-e*e,c5=d*e-a*q,c8=a*f-d*d,D=a*c0+d*c1+e*c2||1e-30, I=[c0/D,c1/D,c2/D,c1/D,c4/D,c5/D,c2/D,c5/D,c8/D]; inv.push(I);
        for(const[o,w,m]of W){ for(let i=0;i<m;i++)for(let j=0;j<3;j++)Y[i*3+j]=w[i*3]*I[j]+w[i*3+1]*I[3+j]+w[i*3+2]*I[6+j];
          for(let i=0;i<m;i++)b[o+i]-=Y[i*3]*gp[0]+Y[i*3+1]*gp[1]+Y[i*3+2]*gp[2];
          for(const[o2,w2,m2]of W){ if(o2>o)continue; for(let i=0;i<m;i++){ const l=(o+i)*n+o2, y0=Y[i*3], y1=Y[i*3+1], y2=Y[i*3+2]; for(let j=0,k=0;j<m2;j++,k+=3)A[l+j]-=y0*w2[k]+y1*w2[k+1]+y2*w2[k+2]; } } } }
      const x=cholSolve(A,b,n); if(!x){lam*=10;continue;}
      const nc2=cams.map((c,i)=>{ const k=idx[i], l=ns>3&&i>=from?{f1:c.f1||c.f0,f0:c.f0*Math.exp(x[nc+3])}:{}; if(k<0)return{...c,...l}; const o=k*6; return {...c,...l,R:mm(rodrigues([x[o],x[o+1],x[o+2]]),c.R),t:[c.t[0]+x[o+3],c.t[1]+x[o+4],c.t[2]+x[o+5]]}; });
      const n2={g:sh.g+x[nc],k1:sh.k1+x[nc+1],k2:sh.k2+x[nc+2]};
      const nx=pts.map((p,i)=>{ const[,gp,W]=store[i],I=inv[i],r=gp.slice(); for(const[o,w,m]of W)for(let a=0;a<m;a++)for(let j=0;j<3;j++)r[j]-=w[a*3+j]*x[o+a]; const d=mv(I,r); return[p.X[0]+d[0],p.X[1]+d[1],p.X[2]+d[2]]; });
      const e=cost(nc2,n2,nx);
      if(e<cur){ const rel=(cur-e)/cur; cur=e; nc2.forEach((c,i)=>{ cams[i].f0=c.f0; if(c.f1)cams[i].f1=c.f1; if(idx[i]>=0){cams[i].R=orthonormal(c.R);cams[i].t=c.t;} }); Object.assign(sh,n2); pts.forEach((p,i)=>p.X=nx[i]); lam=Math.max(1e-9,lam/5); done=rel<1e-5; break; }
      lam*=6; if(tr2===5)done=true;
    }
    if(done)break;
  }
  return cur;
}

/* ---------- カメラ位置の復元 ---------- */
// 位置の分かった点cor:[{X,u,v,q}]から写真の位置を求める。向きの候補rotsごとに2点から並進を決め、合う点で詰める。合った点の数を返す
function resect(c, sh, cor, rots, tries=150) {
  let best=null,bc=0,good=0; if(cor.length<2)return 0;
  for(const R of rots){ const Y=cor.map(q=>mv(R,q.X));
    for(let it=0;it<tries;it++){ const a=Math.floor(rnd()*cor.length),b=Math.floor(rnd()*cor.length); if(a===b)continue;
      const A=new Array(9).fill(0),r=[0,0,0]; for(const k of[a,b]){ const d=unit([cor[k].q[0],cor[k].q[1],1]); for(let i=0;i<3;i++)for(let j=0;j<3;j++){ const m=(i===j?1:0)-d[i]*d[j]; A[i*3+j]+=m; r[i]-=m*Y[k][j]; } }
      const t=solve3(A,r); if(!t)continue; let n=0; const lim=12/c.f0; for(let k=0;k<cor.length;k++){ const z=Y[k][2]+t[2]; if(z<=0)continue; const e=Math.hypot((Y[k][0]+t[0])/z-cor[k].q[0],(Y[k][1]+t[1])/z-cor[k].q[1]); if(e<lim)n+=1-e/lim; }
      if(n>bc){bc=n;best={R,t};} } }
  if(best){ c.R=best.R; c.t=best.t;
    for(const lim of[12,8,5,4,4,4]){ const H=new Float64Array(36),g=new Float64Array(6); good=0;
      for(const q of cor){ const p=project(c,sh,q.X),e0=p[0]-q.u,e1=p[1]-q.v,en=Math.hypot(e0,e1); if(p[2]<=0||en>lim)continue; good++; const Q=mv(c.R,q.X),z=p[2],x=(Q[0]+c.t[0])/z,y=(Q[1]+c.t[1])/z,f=c.f0*Math.exp(sh.g),w=en<1.5?1:1.5/en,a=[f/z,0,-f*x/z],b=[0,f/z,-f*y/z];
        for(const[J,e]of[[[...cross(Q,a),...a],e0],[[...cross(Q,b),...b],e1]])for(let i=0;i<6;i++){ g[i]-=w*J[i]*e; for(let j=0;j<6;j++)H[i*6+j]+=w*J[i]*J[j]; } }
      for(let i=0;i<6;i++)H[i*7]*=1.0001; const x=cholSolve(H,g,6); if(!x)break; c.R=mm(rodrigues([x[0],x[1],x[2]]),c.R); c.t=[c.t[0]+x[3],c.t[1]+x[4],c.t[2]+x[5]]; } }
  return good;
}
// 全体の調整で動いた座標を、前回の座標へ重ね直す。縮尺と計測点をそのまま使うため
function align(cams, pts, old) {
  const id=old.map((c,i)=>i).filter(i=>old[i].on&&cams[i].on), C=c=>mtv(c.R,c.t).map(v=>-v), A=id.map(i=>C(cams[i])), B=id.map(i=>C(old[i])), M=new Array(9).fill(0), mean=P=>[0,1,2].map(k=>P.reduce((s,p)=>s+p[k],0)/P.length), a=mean(A), b=mean(B), sp=(P,m)=>Math.sqrt(P.reduce((s,p)=>s+norm(sub(p,m))**2,0));
  for(const i of id){ const q=mm(tr(old[i].R),cams[i].R); q.forEach((v,k)=>M[k]+=v/id.length); } const Q=orthonormal(M), s=sp(B,b)/(sp(A,a)||1); // X' = s Q (X-a) + b
  for(const c of cams)if(c.on){ const o=mv(Q,sub(C(c),a)).map((v,k)=>v*s+b[k]); c.R=mm(c.R,tr(Q)); c.t=mv(c.R,o).map(v=>-v); }
  for(const T of pts)T.X=mv(Q,sub(T.X,a)).map((v,k)=>v*s+b[k]);
}
// 撮影中の1枚が、できているモデルのどこから撮られたかを求める
function locate(st, img) {
  const f=sift(toGray(img.rgba,img.w,img.h),img.w,img.h,1400), h=head(f), on=st.cams.map((c,i)=>i).filter(i=>st.cams[i].on), H=st.H||(st.H=st.F.map(head)), at=c=>mtv(c.R,c.t).map(v=>-v);
  const list=on.map(i=>[match(h,H[i]).length,i]).sort((a,b)=>b[0]-a[0]), top=list.slice(0,5).filter(q=>q[0]>=4);
  // 直前の位置に近い写真は、粗い照合で落ちても調べる
  if(st.last){ const o=at(st.last),l=q=>norm(sub(at(st.cams[q[1]]),o)); for(const q of [...list].sort((a,b)=>l(a)-l(b)).slice(0,2))if(!top.includes(q))top.push(q); }
  const M=top.map(([,i])=>[i,match(f,st.F[i])]).filter(q=>q[1].length>=12).sort((a,b)=>b[1].length-a[1].length).slice(0,4); if(!M.length)return st.last=null;
  // 端末のズームやレンズが元の撮影と違うと、位置が前後にずれる。焦点距離を変えて試し、最も多くの点が合うものを採る
  const fit=(mul,near)=>{ const c={R:null,t:null,f0:img.f0*mul,on:true}, cor=new Map(), rots=[], nr=(F,k,im,f0)=>[(F.x[k]-im.w/2)/f0,(F.y[k]-im.h/2)/f0];
    for(const[i,m]of M){ const r=relPose(m.map(q=>nr(st.F[i],q[1],st.imgs[i],st.cams[i].f0)),m.map(q=>nr(f,q[0],img,c.f0)),3/c.f0); if(!r||r.inl.length<12)continue; rots.push(mm(r.R,st.cams[i].R));
      for(const k of r.inl){ const[a,b]=m[k],t=st.tk[i][b]; if(t<0||!st.tracks[t].X)continue; const u=f.x[a]-img.w/2,v=f.y[a]-img.h/2; cor.set(a,{X:st.tracks[t].X,u,v,q:undist(c,st.sh,u,v)}); } }
    const L=[...cor.values()],good=resect(c,st.sh,L,near?[near,...rots]:rots,80); if(good<12||good<.3*L.length)return null; let e=0; for(const q of L){ const p=project(c,st.sh,q.X),d=Math.hypot(p[0]-q.u,p[1]-q.v); e+=p[2]>0?Math.max(0,1-(d/3)**2):0; } return{R:c.R,t:c.t,n:good,e,part:e/L.length,mul}; };
  const m0=st.mul||1; let b=fit(m0); if(!b||b.part<.6){ for(const k of[1.27,.79,1.6,.62]){ const q=fit(m0*k); if(q&&(!b||q.e>b.e*1.1))b=q; } }
  if(b&&(b.part<.7||b.mul!==m0))for(const w of[1.08,1.04,1.02])for(let n=0,k=w;n<8;n++){ const q=fit(b.mul*k,b.R); if(q&&q.e>b.e*1.003)b=q; else if(k===w&&!n)k=1/w; else break; }
  if(!b)return st.last=null; if(b.part>.6)st.mul=b.mul; st.last={R:b.R,t:b.t}; return{R:b.R,t:b.t,n:b.n};
}
// prev: 前回の結果。渡すと、前回の写真を動かさずに新しい写真だけを位置合わせし、最後に全体をならす
const FEW=500; // 粗い照合に使う特徴点の数。強い順に並んでいる
const head=f=>({n:Math.min(f.n,FEW),d:f.d.slice(0,Math.min(f.n,FEW)*128)});
async function reconstruct(imgs, opt, say, pool, prev) {
  const N=imgs.length, n0=prev?prev.F.length:0, F=[...(prev?.F||[]),...await pool(imgs.slice(n0).map(m=>({key:m.id&&`s${m.id}:${m.w}x${m.h}`,kind:'sift',g:m.rgba?toGray(m.rgba,m.w,m.h):null,w:m.w,h:m.h,n:opt.maxFeat})),k=>say('特徴点を検出',k/(N-n0),`${k}/${N-n0}枚`))];
  const known=(prev?imgs.slice(0,n0):imgs).every(m=>m.known), from=prev&&!imgs.slice(n0).every(m=>m.known)?n0:undefined, th=known?1.5:2.5;
  const list=[]; for(let i=0;i<N;i++)for(let j=i+1;j<N;j++)if(i<n0?false:N-n0<=8||j-i<=4||!prev&&N-(j-i)<=1)list.push([i,j]);
  if(N>8||prev){ // 離れた写真どうしは、少ない特徴点で粗く照合し、有望な組だけを本照合へ回す。撮影の順だけに頼ると、数枚ぶれただけで前後が切れ、片方が丸ごと落ちる
    const H=F.map(head), has=new Set(list.map(p=>p.join())), js=imgs.map((_,j)=>j).slice(Math.max(1,n0)), near=await pool(js.map(j=>({kind:'near',A:H[j],Bs:H.slice(0,j),keys:imgs[j].id&&imgs.slice(0,j).map(m=>`n${m.id}:${imgs[j].id}`)})),k=>say('写真どうしを照合',.3*k/js.length,`候補 ${k}/${js.length}枚`));
    js.forEach((j,k)=>{ const add=(l,n)=>l.sort((a,b)=>b[0]-a[0]).slice(0,n).forEach(([c,i])=>{ if(c>=5&&!has.has(i+','+j)){has.add(i+','+j);list.push([i,j]);} }), all=near[k].map((c,i)=>[c,i]); add(all.filter(q=>q[1]<n0),6); add(all.filter(q=>q[1]>=n0&&j-q[1]>4),4); }); }
  const found=await pool(list.map(([i,j])=>({kind:'match',A:F[i],B:F[j],key:imgs[j].id&&`m${imgs[i].id}:${imgs[j].id}`})),k=>say('写真どうしを照合',k/list.length,`${k}/${list.length}組`));
  // 焦点距離の仮定をmul倍して組み立てる
  // warm: 撮影中に求めた位置。渡すと、そこから続きを組み立てる
  const build=(mul,only,warm)=>{ seed=1;
  const cams=imgs.map((m,i)=>i<n0?{...prev.cams[i]}:{R:[1,0,0,0,1,0,0,0,1],t:[0,0,0],f0:m.f0*mul,on:false}), sh=prev?{...prev.sh}:{g:0,k1:0,k2:0};
  const nrm=F.map((f,i)=>{ const o=[]; for(let k=0;k<f.n;k++)o.push([(f.x[k]-imgs[i].w/2)/cams[i].f0,(f.y[k]-imgs[i].h/2)/cams[i].f0]); return o; });
  const pairs=[...(prev?.pairs||[])], np=pairs.length; list.forEach(([i,j],k)=>{ const m=found[k]; if(m.length<16||only&&!(only.has(i)&&only.has(j)))return;
    const key=imgs[j].id&&!prev?`r${imgs[i].id}:${imgs[j].id}:${mul}:${cams[i].f0}:${cams[j].f0}`:''; let r=memo.get(key); if(r===undefined){ r=relPose(m.map(q=>nrm[i][q[0]]),m.map(q=>nrm[j][q[1]]),th/Math.sqrt(cams[i].f0*cams[j].f0)); if(key)memo.set(key,r); } if(!r||r.inl.length<16||r.inl.length<.2*m.length)return;
    pairs.push({i,j,R:r.R,t:r.t,ang:r.ang,front:r.front,m:r.inl.map(q=>m[q])}); });
  if(pairs.length===np)throw new Error(prev?'できているモデルとつながらない。モデルが写る写真から始める。':'写真どうしがつながらない。隣と7割重ねて撮り直す。');
  // 対応点を全写真でつなぐ
  const off=[0]; F.forEach(f=>off.push(off[off.length-1]+f.n)); const par=new Int32Array(off[N]).map((_,i)=>i);
  const find=a=>{ while(par[a]!==a){par[a]=par[par[a]];a=par[a];} return a; };
  for(const p of pairs)for(const[a,b]of p.m){ const x=find(off[p.i]+a),y=find(off[p.j]+b); if(x!==y)par[x]=y; }
  const tmap=new Map(); for(let i=0;i<N;i++)for(let k=0;k<F[i].n;k++){ const r=find(off[i]+k); if(!tmap.has(r))tmap.set(r,[]); tmap.get(r).push([i,F[i].x[k]-imgs[i].w/2,F[i].y[k]-imgs[i].h/2,k]); }
  const tracks=[], tk=F.map(f=>new Int32Array(f.n).fill(-1));
  for(const o of tmap.values()){ if(o.length<2)continue; const c={}; o.forEach(q=>c[q[0]]=(c[q[0]]||0)+1); const u=o.filter(q=>c[q[0]]===1); if(u.length<2)continue; u.forEach(q=>tk[q[0]][q[3]]=tracks.length); tracks.push({all:u,X:null,obs:[]}); }

  const center=c=>mtv(c.R,c.t).map(v=>-v);
  const triang=(T,maxE,minA)=>{ // 復元済みカメラの視線の交点
    const ob=T.all.filter(o=>cams[o[0]].on); if(ob.length<2)return false;
    const rays=ob.map(o=>{ const c=cams[o[0]],q=undist(c,sh,o[1],o[2]); return{o,c:center(c),d:unit(mtv(c.R,[q[0],q[1],1]))}; });
    let use=rays;
    for(let pass=0;pass<3;pass++){
      const A=new Array(9).fill(0),b=[0,0,0]; for(const{c,d}of use)for(let i=0;i<3;i++)for(let j=0;j<3;j++){ const m=(i===j?1:0)-d[i]*d[j]; A[i*3+j]+=m; b[i]+=m*c[j]; }
      const X=solve3(A,b); if(!X)return false;
      const er=use.map(r=>{ const q=project(cams[r.o[0]],sh,X); return q[2]<=0?1e9:Math.hypot(q[0]-r.o[1],q[1]-r.o[2]); }), mx=Math.max(...er);
      if(mx<=maxE){ let a=1; for(let i=0;i<use.length;i++)for(let j=0;j<i;j++)a=Math.min(a,dot(use[i].d,use[j].d)); if(a>Math.cos(minA*Math.PI/180))return false; T.X=X; T.obs=use.map(r=>r.o); return true; }
      if(use.length<=2)return false; const k=er.indexOf(mx); use=use.filter((_,i)=>i!==k);
    } return false; };
  const triAll=(e,a)=>{ for(const T of tracks)if(!T.X)triang(T,e,a); };
  const prune=e=>{ for(const T of tracks)if(T.X){ T.obs=T.obs.filter(o=>{ const q=project(cams[o[0]],sh,T.X); return q[2]>0&&Math.hypot(q[0]-o[1],q[1]-o[2])<e; }); if(T.obs.length<2){T.X=null;T.obs=[];continue;}
      const d=T.obs.map(o=>unit(sub(T.X,center(cams[o[0]])))); let a=1; for(let i=0;i<d.length;i++)for(let j=0;j<i;j++)a=Math.min(a,dot(d[i],d[j])); if(a>Math.cos(1.2*Math.PI/180)){T.X=null;T.obs=[];} } };
  const reobs=()=>{ for(const T of tracks)if(T.X){ const h=new Set(T.obs.map(o=>o[0])); for(const o of T.all)if(cams[o[0]].on&&!h.has(o[0])){ const q=project(cams[o[0]],sh,T.X); if(q[2]>0&&Math.hypot(q[0]-o[1],q[1]-o[2])<4)T.obs.push(o); } } };
  const live=()=>tracks.filter(T=>T.X), ba=(n,h)=>bundle(cams,sh,live(),n,{sg:known?.04:.2,huber:h,from});
  // 写真iと、共通の点が多い写真だけを調整する。枚数が増えても1枚あたりの時間が伸びない
  const local=i=>{ const c=new Map(); for(const t of tk[i])if(t>=0&&tracks[t].X)for(const o of tracks[t].obs)if(o[0]!==i)c.set(o[0],(c.get(o[0])||0)+1); const free=new Set([i,...[...c].filter(([j])=>j>=n0).sort((a,b)=>b[1]-a[1]).slice(0,6).map(q=>q[0])]); bundle(cams,sh,live().filter(T=>T.obs.some(o=>free.has(o[0]))),8,{sg:.04,huber:2,free,from}); };

  let non=2, full=0; if(prev){ triAll(4,1.5); prune(4); non=cams.filter(c=>c.on).length; }
  else if(warm){ Object.assign(sh,warm.sh); imgs.forEach((m,i)=>{ const q=warm.at.get(m.id); if(q){ cams[i].R=q.R.slice(); cams[i].t=q.t.slice(); cams[i].on=true; } }); full=non=cams.filter(c=>c.on).length;
    triAll(4,1.5); if(live().length<20)throw new Error('続きから組み立てられない'); ba(opt.light?4:8,2); prune(4); triAll(4,1.5); }
  else { const score=p=>p.m.length*(p.front/p.m.length)*Math.min(1,p.ang/8)*(p.ang<1.5?.05:1); // つながりの最も大きいまとまりから始める
  const top=imgs.map((_,i)=>i),root=a=>{ while(top[a]!==a)a=top[a]=top[top[a]]; return a; }; for(const p of pairs)top[root(p.i)]=root(p.j); const size=new Array(N).fill(0); top.forEach((_,i)=>size[root(i)]++);
  pairs.sort((a,b)=>size[root(b.i)]-size[root(a.i)]||score(b)-score(a));
  let ok=false;
  for(const p of pairs.slice(0,6)){ cams.forEach(c=>c.on=false); tracks.forEach(T=>{T.X=null;T.obs=[];}); Object.assign(sh,{g:0,k1:0,k2:0});
    cams[p.i].R=[1,0,0,0,1,0,0,0,1]; cams[p.i].t=[0,0,0]; cams[p.j].R=p.R; cams[p.j].t=p.t.slice(); cams[p.i].on=cams[p.j].on=true;
    triAll(4,1); if(live().length>=20){ok=true;break;} }
  if(!ok)throw new Error('立ち位置が変わっていない。歩いて位置を変えながら撮り直す。');
  ba(15,2); prune(4); triAll(4,1); }
  const fail=new Map();
  for(;;){ say('カメラ位置を復元',(non-n0)/(N-n0),`${non}/${N}枚`);
    let bi=-1,bn=0; for(let i=0;i<N;i++)if(!cams[i].on&&fail.get(i)!==non){ let c=0; for(const t of tk[i])if(t>=0&&tracks[t].X)c++; if(c>bn){bn=c;bi=i;} }
    if(bi<0||bn<12)break;
    const c=cams[bi], cor=[]; for(let k=0;k<F[bi].n;k++){ const t=tk[bi][k]; if(t>=0&&tracks[t].X){ const u=F[bi].x[k]-imgs[bi].w/2,v=F[bi].y[k]-imgs[bi].h/2; cor.push({X:tracks[t].X,u,v,q:undist(c,sh,u,v)}); } }
    const rots=pairs.flatMap(p=>p.i===bi&&cams[p.j].on?[mm(tr(p.R),cams[p.j].R)]:p.j===bi&&cams[p.i].on?[mm(p.R,cams[p.i].R)]:[]), good=resect(c,sh,cor,rots);
    if(good<12||good<.3*cor.length){ fail.set(bi,non); continue; }
    c.on=true; non++; reobs(); triAll(4,1.5); if(!prev&&(non<=16||non>=full*1.25)){ ba(8,2); full=non; } else local(bi); prune(4); }
  if(prev&&!cams.some((c,i)=>i>=n0&&c.on))throw new Error('できているモデルとつながらない。モデルが写る写真から始める。');
  if(opt.light){ triAll(4,1.5); reobs(); ba(6,1.5); prune(2.5); triAll(2.5,1.5); } else {
  say('全体を調整',.3,''); triAll(4,1.5); reobs(); ba(25,1.5); prune(2.5); triAll(2.5,1.5); say('全体を調整',.7,''); ba(25,1); prune(2); }
  const P=live(); if(P.length<20)throw new Error('手がかりになる模様が足りない。模様のある面を、重なりを増やして撮り直す。');
  let e=0,n=0; for(const T of P)for(const o of T.obs){ const q=project(cams[o[0]],sh,T.X); e+=(q[0]-o[1])**2+(q[1]-o[2])**2; n++; }
  if(prev)align(cams,P,prev.cams); for(const c of cams)delete c.f1;
  return { cams, sh, pts:P, rms:Math.sqrt(e/n), feats:F.map(f=>f.n), pairs:pairs.length, F, plist:pairs, tk, tracks }; };
  // 焦点距離が不明なまま広角や望遠で撮ると、26mmの仮定から始めた計算は、途中で写真を落とすか、全部つながっても歪んだ形で落ち着く。
  // 1割を超えて落ちるか、画素の誤差が大きいときは、別の仮定からもやり直す。つながった枚数がほぼ同じなら、誤差の小さい方を採る
  const count=r=>r.cams.filter(c=>c.on).length, tryAll=(muls,n,only,best,err,warm)=>{ const fine=r=>count(r)>=.9*n&&r.rms<.6;
    for(const mul of muls){ if(best&&fine(best))break; if(mul!==1)say('カメラ位置を復元',.5,'焦点距離を変えて再計算'); try{ const r=build(mul,only,warm),a=best?count(best):0,b=count(r); r.mul=mul; if(!best||b>a*1.08||b>=a*.92&&r.rms<best.rms)best=r; }catch(e){ err||=e; } } return{best,err,ok:!!best&&fine(best)}; };
  const rest=[1.4,.7,1.9,.5], warm=prev?null:opt.warm;
  if(warm){ const r=tryAll([warm.mul],N,null,null,null,warm); if(r.ok||opt.light&&r.best&&!opt.wide)return r.best; if(opt.light&&!opt.wide)throw r.err; } // 撮影中の位置から始めて、うまくいかなければ最初から組み立てる
  if(opt.light){ const r=tryAll(opt.wide&&!known?[1,...rest]:[1],N); if(!r.best)throw r.err; return r.best; }
  let{best,err,ok}=tryAll([1],N);
  if(!ok&&!known&&!prev){ if(N<=32)({best,err}=tryAll(rest,N,null,best,err));
    else { // 枚数が多いと組み直しに時間がかかる。よくつながる20枚で焦点距離を見極め、違っていたときだけ全体を組み直す
      const w=new Map(); list.forEach(([i,j],k)=>w.set(i*N+j,found[k].length)); const W=(i,j)=>w.get(Math.min(i,j)*N+Math.max(i,j))||0, deg=imgs.map((_,i)=>imgs.reduce((s,_,j)=>s+W(i,j),0)), only=new Set([deg.indexOf(Math.max(...deg))]);
      while(only.size<20){ let b=-1,m=15; for(let i=0;i<N;i++)if(!only.has(i)){ let c=0; for(const j of only)c=Math.max(c,W(i,j)); if(c>m){m=c;b=i;} } if(b<0)break; only.add(b); }
      const t=tryAll([1,...rest],only.size,only).best; if(t&&t.mul!==1||!best)({best,err}=tryAll(t?[t.mul]:rest,N,null,best,err)); } }
  if(!best)throw err; return best;
}

/* ---------- 深度 (平面掃引 + SGM) ---------- */
function prepDense(img, cam, sh, size) { // 縮小し、歪みを除いた画像を作る
  const s=Math.min(1,size/Math.max(img.w,img.h)), W=Math.round(img.w*s), H=Math.round(img.h*s), f=cam.f0*Math.exp(sh.g)*s;
  const small=resizeRGBA(img.rgba,img.w,img.h,W,H), out=new Uint8ClampedArray(W*H*4), g=new Float32Array(W*H);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const a=(x+.5-W/2)/f,b=(y+.5-H/2)/f,r=a*a+b*b,d=1+sh.k1*r+sh.k2*r*r; let u=a*d*f+W/2-.5,v=b*d*f+H/2-.5; u=Math.max(0,Math.min(W-1.001,u)); v=Math.max(0,Math.min(H-1.001,v));
    const i=Math.floor(u),j=Math.floor(v),p=u-i,q=v-j,k=(j*W+i)*4,o=(y*W+x)*4; for(let c=0;c<3;c++)out[o+c]=(small[k+c]*(1-p)+small[k+4+c]*p)*(1-q)+(small[k+W*4+c]*(1-p)+small[k+W*4+4+c]*p)*q; out[o+3]=255; g[y*W+x]=.299*out[o]+.587*out[o+1]+.114*out[o+2]; }
  return { W,H,f,rgba:out,g,R:cam.R,t:cam.t };
}
function boxSum(src, W, H, r, tmp, out) {
  for(let y=0;y<H;y++){ let s=0; const o=y*W; for(let x=0;x<r;x++)s+=src[o+x]; for(let x=0;x<W;x++){ if(x+r<W)s+=src[o+x+r]; if(x-r-1>=0)s-=src[o+x-r-1]; tmp[o+x]=s; } }
  const c=new Float32Array(W); for(let y=0;y<r;y++)for(let x=0;x<W;x++)c[x]+=tmp[y*W+x];
  for(let y=0;y<H;y++){ const o=y*W,a=(y+r)*W,b=(y-r-1)*W,ha=y+r<H,hb=y-r-1>=0; for(let x=0;x<W;x++){ if(ha)c[x]+=tmp[a+x]; if(hb)c[x]-=tmp[b+x]; out[o+x]=c[x]; } }
}
function depthMap(V, nbs, zn, zf, D) {
  if(!fast())return depthSlow(V,nbs,zn,zf,D);
  const{W,H,f,g}=V,N=W*H,n=nbs.length,Dp=D+15&~15,img=nbs.reduce((s,q)=>s+q.g.length*4+16,N*4+16); let b; try{ b=room(img+n*128+N*5+64+(N+16)*(Dp*3+16)+(W+20)*(H+5)*16+N*4+(W+20)*(20*n+12)*4+W*(Dp+34)*2+4096); }catch{ rest(); return depthSlow(V,nbs,zn,zf,D); } // 作業用メモリーを確保できない
  const buf=fw.m.buffer; let p=b;
  const put=a=>{ const q=p; new Float32Array(buf,q,a.length).set(a); p=q+a.length*4+15&~15; return q; },G=put(g),I=nbs.map(q=>put(q.g)),P=p; p+=n*128; const q64=new Float64Array(buf,P,n*16);
  nbs.forEach((q,k)=>{ const R=mm(q.R,tr(V.R)); q64.set([...R,...sub(q.t,mv(R,V.t)),q.f,q.W,q.H,I[k]],k*16); }); const Z=p; p=p+N*4+15&~15; const K=p; p+=N+16;
  const end=fw.f.depth(W,H,f,G,n,P,1/zf,1/zn,D,Z,K,p); if(end>fw.m.buffer.byteLength)throw new Error('深度の作業用メモリーが足りない'); return{z:new Float32Array(buf,Z,N).slice(),conf:new Uint8Array(buf,K,N).slice()};
}
function depthSlow(V, nbs, zn, zf, D) {
  const{W,H,f,g}=V,N=W*H,r=2,tmp=new Float32Array(N),one=new Float32Array(N).fill(1),cnt=new Float32Array(N),mI=new Float32Array(N),vI=new Float32Array(N),sq=new Float32Array(N);
  boxSum(one,W,H,r,tmp,cnt); boxSum(g,W,H,r,tmp,mI); for(let i=0;i<N;i++)sq[i]=g[i]*g[i]; boxSum(sq,W,H,r,tmp,vI); for(let i=0;i<N;i++)vI[i]=vI[i]/cnt[i]-(mI[i]/cnt[i])**2;
  const C=new Uint8Array(N*D), warp=new Float32Array(N), ok=new Uint8Array(N), sJ=new Float32Array(N), sJJ=new Float32Array(N), sIJ=new Float32Array(N), pr=new Float32Array(N), c1=new Float32Array(N), c2=new Float32Array(N);
  const rel=nbs.map(n=>{ const R=mm(n.R,tr(V.R)),q=mv(R,V.t); return{n,R,t:sub(n.t,q)}; }), iz=k=>1/zf+(1/zn-1/zf)*k/(D-1);
  for(let d=0;d<D;d++){ const z=1/iz(d); c1.fill(1); c2.fill(1);
    for(const{n,R,t}of rel){ const w=n.W,h=n.H,G=n.g,f2=n.f;
      for(let y=0;y<H;y++){ const b=(y+.5-H/2)/f; let X=z*(R[0]*(.5-W/2)/f+R[1]*b+R[2])+t[0],Y=z*(R[3]*(.5-W/2)/f+R[4]*b+R[5])+t[1],Z=z*(R[6]*(.5-W/2)/f+R[7]*b+R[8])+t[2]; const dx=z*R[0]/f,dy=z*R[3]/f,dz=z*R[6]/f;
        for(let x=0,i=y*W;x<W;x++,i++){ const u=f2*X/Z+w/2-.5,v=f2*Y/Z+h/2-.5; X+=dx;Y+=dy;Z+=dz;
          if(Z>0&&u>=0&&v>=0&&u<w-1&&v<h-1){ const a=u|0,c=v|0,p=u-a,q=v-c,k=c*w+a; warp[i]=(G[k]*(1-p)+G[k+1]*p)*(1-q)+(G[k+w]*(1-p)+G[k+w+1]*p)*q; ok[i]=1; } else { warp[i]=0; ok[i]=0; } } }
      boxSum(warp,W,H,r,tmp,sJ); for(let i=0;i<N;i++){sq[i]=warp[i]*warp[i];pr[i]=warp[i]*g[i];} boxSum(sq,W,H,r,tmp,sJJ); boxSum(pr,W,H,r,tmp,sIJ);
      for(let i=0;i<N;i++){ let c=1; if(ok[i]){ const m=cnt[i],a=mI[i]/m,b=sJ[i]/m,vj=sJJ[i]/m-b*b; c=1-(sIJ[i]/m-a*b)/Math.sqrt((vI[i]+4)*(vj+4)); if(c>1)c=1; } if(c<c1[i]){c2[i]=c1[i];c1[i]=c;}else if(c<c2[i])c2[i]=c; } }
    const two=nbs.length>1; for(let i=0;i<N;i++)C[i*D+d]=(two?(c1[i]*.6+c2[i]*.4):c1[i])*120; }
  // SGM: 6方向から費用を足す
  const S=new Uint16Array(N*D), P1=6;
  for(const[dx,dy]of[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1]]){ let prev=new Uint16Array(W*D),cur=new Uint16Array(W*D),pm=new Uint16Array(W),cm=new Uint16Array(W);
    const ys=dy<0?H-1:0, xs=dx<0?W-1:0, sy=dy<0?-1:1, sx=dx<0?-1:1;
    for(let a=0,y=ys;a<H;a++,y+=sy){ for(let b=0,x=xs;b<W;b++,x+=sx){ const i=y*W+x,px=x-dx,py=y-dy,co=i*D,lo=x*D; let mn=65535;
        if(px<0||px>=W||py<0||py>=H){ for(let d=0;d<D;d++){ const v=C[co+d]; cur[lo+d]=v; S[co+d]+=v; if(v<mn)mn=v; } }
        else { const L=dy?prev:cur,po=px*D,m=(dy?pm:cm)[px],gd=Math.abs(g[i]-g[py*W+px]),P2=m+Math.max(14,60-gd*1.6);
          for(let d=0;d<D;d++){ let v=L[po+d]; if(d>0){const q=L[po+d-1]+P1;if(q<v)v=q;} if(d<D-1){const q=L[po+d+1]+P1;if(q<v)v=q;} if(P2<v)v=P2; v=C[co+d]+v-m; cur[lo+d]=v; S[co+d]+=v; if(v<mn)mn=v; } }
        cm[x]=mn; } [prev,cur]=[cur,prev]; [pm,cm]=[cm,pm]; } }
  const Zm=new Float32Array(N), conf=new Uint8Array(N);
  for(let i=0;i<N;i++){ const o=i*D; let m=1e9,k=0; for(let d=0;d<D;d++)if(S[o+d]<m){m=S[o+d];k=d;} let s=k; if(k>0&&k<D-1){ const a=S[o+k-1],b=S[o+k+1],q=a+b-2*m; if(q>0)s=k+(a-b)/(2*q); } Zm[i]=1/iz(s); conf[i]=k>0&&k<D-1?Math.max(0,120-C[o+k]):0; }
  // 小さなメディアンで飛びを除く
  const out=new Float32Array(N), w9=new Float32Array(9); for(let y=0;y<H;y++)for(let x=0;x<W;x++){ if(!x||!y||x===W-1||y===H-1){out[y*W+x]=Zm[y*W+x];continue;} let k=0; for(let a=-1;a<2;a++)for(let b=-1;b<2;b++)w9[k++]=Zm[(y+a)*W+x+b]; w9.sort(); out[y*W+x]=w9[4]; }
  return { z:out, conf };
}
function speckle(v) { // 奥行きのつながった小さな飛び地は、物の縁や影で偶然に一致した誤りとみなして除く
  const{W,H,z,mask}=v,N=W*H,seen=new Uint8Array(N),st=new Int32Array(N),lim=Math.max(20,N*.0009);
  for(let s=0;s<N;s++){ if(!mask[s]||seen[s])continue; let n=0,h=0; st[n++]=s; seen[s]=1; while(h<n){ const q=st[h++],x=q%W,y=q/W|0; for(const[p,ok]of[[q-1,x>0],[q+1,x<W-1],[q-W,y>0],[q+W,y<H-1]])if(ok&&mask[p]&&!seen[p]&&Math.abs(z[p]-z[q])<.02*z[q]){seen[p]=1;st[n++]=p;} } if(n<lim)for(let i=0;i<n;i++)mask[st[i]]=0; }
}
const lite=v=>({W:v.W,H:v.H,f:v.f,g:v.g,R:v.R,t:v.t});
// 立ち止まって撮った写真どうしは視差が無く、深度を決められず検査にもならないので、隣に選ばない
function beside(i,ids,ctr,vis,n){ const sc=[]; for(const j of ids)if(j!==i){ const A=[]; for(const T of vis[i])if(T.obs.some(o=>o[0]===j))A.push(Math.acos(Math.min(1,dot(unit(sub(T.X,ctr[i])),unit(sub(T.X,ctr[j])))))*57.3); if(A.length<8)continue; const a=median(A); if(a<1.5)continue; sc.push([A.length*Math.exp(-((a-11)**2)/(2*(a<11?5:14)**2)),j]); }
  return sc.sort((a,b)=>b[0]-a[0]).slice(0,n).map(s=>s[1]); }
function band(v,nb,c,ctr,T,planes){ const z=Float64Array.from(T,T=>mv(v.R,T.X)[2]+v.t[2]).sort(), a=z[Math.floor(z.length*.01)]*.82, b=z[Math.floor(z.length*.98)]*1.35; let px=0; for(const j of nb){ const B=norm(sub(c,ctr[j])); px=Math.max(px,B*v.f*(1/a-1/b)); } return{a,b,D:Math.max(48,Math.min(planes,Math.round(px)))}; }
// 撮影中の深度を、撮影後の位置と焦点距離でも使えるか確かめる。同じ画素から隣の写真へ移した点が、前後で0.3画素以内に収まるときだけ、大きさを合わせて使う
function moved(q,v,V,imgs,sh){ if(!q||q.W!==v.W||q.H!==v.H)return null; const at=q.nb.map(n=>imgs.findIndex((m,j)=>m.id===n.id&&V[j])); if(at.some(j=>j<0)||v.nb.slice(0,2).some(j=>!at.includes(j)))return null;
  const rel=(R0,t0,R1,t1)=>{ const R=mm(R1,tr(R0)); return{R,t:sub(t1,mv(R,t0))}; }, L=q.nb.map(n=>rel(q.R,q.t,n.R,n.t)), M=at.map(j=>rel(v.R,v.t,V[j].R,V[j].t)), s=M.reduce((a,m)=>a+norm(m.t),0)/L.reduce((a,m)=>a+norm(m.t),0);
  const bend=(x,y,f,k)=>{ const r=x*x+y*y,d=f*(1+k.k1*r+k.k2*r*r); return[x*d,y*d]; }, flat=(u,w,f,k)=>undist({f0:f},{g:0,k1:k.k1,k2:k.k2},u,w), E=[], st=Math.max(1,Math.floor(q.z.length/400));
  for(let i=st>>1;i<q.z.length;i+=st){ if(q.conf[i]<70)continue; const x=(i%q.W+.5-q.W/2)/q.f,y=((i/q.W|0)+.5-q.H/2)/q.f,[u,w]=bend(x,y,q.f,q.sh),[X,Y]=flat(u,w,v.f,sh); E.push(Math.hypot(X*v.f-x*q.f,Y*v.f-y*q.f)*.6);
    L.forEach((l,k)=>{ const a=mv(l.R,[x*q.z[i],y*q.z[i],q.z[i]]).map((c,n)=>c+l.t[n]),z=q.z[i]*s,b=mv(M[k].R,[X*z,Y*z,z]).map((c,n)=>c+M[k].t[n]); if(a[2]<=0||b[2]<=0)return E.push(9); const m=V[at[k]],p=bend(a[0]/a[2],a[1]/a[2],q.nb[k].f,q.sh),r=bend(b[0]/b[2],b[1]/b[2],m.f,sh); if(Math.abs(p[0])<m.W/2&&Math.abs(p[1])<m.H/2)E.push(Math.hypot(p[0]-r[0],p[1]-r[1])); }); }
  if(E.length<60)return null; E.sort((a,b)=>a-b); return E[Math.floor(E.length*.9)]<.3?{z:q.z.map(z=>z*s),conf:q.conf,nb:at}:null; }
// old: 前回の深度。写真の位置がほぼ同じなら計算し直さずに使う
async function dense(rec, imgs, opt, say, pool, old={}, deep=null) {
  let reused=0;
  const ids=rec.cams.map((c,i)=>i).filter(i=>rec.cams[i].on), V={}, ctr={}; for(const i of ids){ V[i]=prepDense(imgs[i],rec.cams[i],rec.sh,opt.size); ctr[i]=mtv(V[i].R,V[i].t).map(v=>-v); }
  const vis={}; for(const i of ids)vis[i]=[]; for(const T of rec.pts)for(const o of T.obs)vis[o[0]].push(T);
  const jobs=[], own=[];
  ids.forEach(i=>{ const v=V[i]; v.nb=beside(i,ids,ctr,vis,opt.nb); if(!v.nb.length||vis[i].length<10)return;
    const q=old[i]; if(q?.z&&q.W===v.W&&norm(sub(ctr[i],mtv(q.R,q.t).map(v=>-v)))<.004&&q.R.every((r,k)=>Math.abs(r-v.R[k])<.003)){ v.z=q.z; v.conf=q.conf; v.ck=[...new Set([...v.nb,...q.nb])]; return; }
    const e=deep&&moved(deep.get(imgs[i].id),v,V,imgs,rec.sh); if(e){ v.z=e.z; v.conf=e.conf; v.ck=[...new Set([...v.nb,...e.nb])]; reused++; return; }
    own.push(v); jobs.push({kind:'depth',V:lite(v),nbs:v.nb.map(j=>lite(V[j])),...band(v,v.nb,ctr[i],ctr,vis[i],opt.planes)}); });
  const zs=await pool(jobs,k=>say('深度を計算',k/jobs.length,`${k}/${jobs.length}枚`)); zs.forEach((q,k)=>Object.assign(own[k],q));
  // 隣の写真の深度と一致する画素だけを採る
  const has=ids.filter(i=>V[i].z);
  has.forEach((i,k)=>{ say('深度を相互に検査',k/has.length,''); const v=V[i],N=v.W*v.H; v.mask=new Uint8Array(N); const need=Math.min(2,v.nb.filter(j=>V[j].z).length);
    const chk=new Uint8Array(N); for(const j of v.ck||v.nb){ const n=V[j]; if(!n.z)continue; const R=mm(n.R,tr(v.R)),t=sub(n.t,mv(R,v.t));
      for(let y=0,q=0;y<v.H;y++)for(let x=0;x<v.W;x++,q++){ const z=v.z[q],p=[(x+.5-v.W/2)/v.f*z,(y+.5-v.H/2)/v.f*z,z],r=mv(R,p),Z=r[2]+t[2]; if(Z<=0)continue; const u=Math.floor(n.f*(r[0]+t[0])/Z+n.W/2),w=Math.floor(n.f*(r[1]+t[1])/Z+n.H/2); if(u<0||w<0||u>=n.W||w>=n.H)continue; if(Math.abs(n.z[w*n.W+u]-Z)<.012*Z)chk[q]++; } }
    for(let q=0;q<N;q++)v.mask[q]=(chk[q]>=need&&v.conf[q]>25)||(chk[q]>=1&&v.conf[q]>70)?1:0; speckle(v); });
  // 統合: 1画素の大きさの升目で平均する
  say('点群を統合',0,''); const foot=median(has.map(i=>{ const z=[]; for(let q=0;q<V[i].z.length;q+=97)if(V[i].mask[q])z.push(V[i].z[q]); return median(z)/V[i].f; })), vx=foot*opt.voxel*Math.max(1,Math.sqrt(has.length/32)), map=new Map(), acc=[];
  for(const i of has){ const v=V[i]; for(let y=1,q;y<v.H-1;y++)for(let x=1;x<v.W-1;x++){ q=y*v.W+x; if(!v.mask[q])continue; const z=v.z[q]; if(Math.abs(v.z[q+1]-v.z[q-1])>.05*z||Math.abs(v.z[q+v.W]-v.z[q-v.W])>.05*z)continue;
      const X=mtv(v.R,[(x+.5-v.W/2)/v.f*z-v.t[0],(y+.5-v.H/2)/v.f*z-v.t[1],z-v.t[2]]), key=((Math.floor(X[0]/vx)&0x1ffff)*131072+(Math.floor(X[1]/vx)&0x1ffff))*131072+(Math.floor(X[2]/vx)&0x1ffff);
      let a=map.get(key); if(a===undefined){ a=acc.length; map.set(key,a); acc.push(0,0,0,0,0,0,0); } const o=q*4; acc[a]+=X[0];acc[a+1]+=X[1];acc[a+2]+=X[2];acc[a+3]+=v.rgba[o];acc[a+4]+=v.rgba[o+1];acc[a+5]+=v.rgba[o+2];acc[a+6]++; } }
  // 周りに点が無い孤立点を除く
  const M=acc.length/7, keep=[]; const nk=new Map(); const kf=(a,b,c)=>((a&0xffff)*65536+(b&0xffff))*65536+(c&0xffff), cs=vx*3; for(let k=0;k<M;k++){ const n=acc[k*7+6]; const q=kf(Math.floor(acc[k*7]/n/cs),Math.floor(acc[k*7+1]/n/cs),Math.floor(acc[k*7+2]/n/cs)); nk.set(q,(nk.get(q)||0)+1); }
  for(let k=0;k<M;k++){ const n=acc[k*7+6],a=Math.floor(acc[k*7]/n/cs),b=Math.floor(acc[k*7+1]/n/cs),c=Math.floor(acc[k*7+2]/n/cs); let s=0; for(let x=-1;x<2;x++)for(let y=-1;y<2;y++)for(let z=-1;z<2;z++)s+=nk.get(kf(a+x,b+y,c+z))||0; if(s>=14)keep.push(k); }
  const pos=new Float32Array(keep.length*3), col=new Uint8Array(keep.length*3); keep.forEach((k,m)=>{ const n=acc[k*7+6]; for(let c=0;c<3;c++){pos[m*3+c]=acc[k*7+c]/n;col[m*3+c]=acc[k*7+3+c]/n;} });
  return { V, reused, views:has.map(i=>({id:i,W:V[i].W,H:V[i].H,f:V[i].f,R:V[i].R,t:V[i].t,z:V[i].z,mask:V[i].mask,rgba:V[i].rgba,cover:V[i].mask.reduce((s,v)=>s+v,0)/V[i].mask.length})), pos, col };
}

// 並列に回せる仕事。画面側が複数の Worker に配る
const work=j=>{ if(j.kind!=='depth'&&j.kind!=='sift')rest(); return job(j); };
const job=j=>j.kind==='sift'?sift(j.g,j.w,j.h,j.n):j.kind==='match'?match(j.A,j.B):j.kind==='near'?j.Bs.map(B=>match(j.A,B).length):j.kind==='warp'?PANO.warp(j):j.kind==='merge'?PANO.merge(j,{toGray,sift,match,chol:cholSolve}):j.kind==='fill'?PANO.fill(j):j.kind==='plane'?PANO.plane(j):j.kind==='knit'?PANO.match(j):j.kind==='tsdf'?MESH.tsdf(j):depthMap(j.V,j.nbs,j.a,j.b,j.D);
// 判定では1枚を1ビットで表すため、32枚を超えたら均等に選ぶ。写真の番号→ビットの番号
// 撮影しながら進める計算。1枚届くたびに、特徴点、前後との照合、離れた写真との照合の順に片付け、写真の番号で引けるように残す。
// 本計算は、済んだ分を引き、残りだけを計算する。立体と360°で共通
const memo=new Map();
const recall=pool=>async(jobs,tick)=>{ const out=jobs.map(j=>j.key?memo.get(j.key):undefined),rest=[]; jobs.forEach((j,i)=>{ if(out[i]!==undefined)return; if(!j.keys)return rest.push([i,j]); const have=out[i]=j.keys.map(k=>memo.get(k)),miss=have.map((_,k)=>k).filter(k=>have[k]===undefined); if(miss.length)rest.push([i,{kind:j.kind,A:j.A,Bs:miss.map(k=>j.Bs[k])},miss]); });
  const n=jobs.length-rest.length; if(n)tick(n); (await pool(rest.map(r=>r[1]),k=>tick(n+k))).forEach((r,k)=>{ const[i,,miss]=rest[k]; if(miss)miss.forEach((m,q)=>out[i][m]=r[q]); else out[i]=r; }); return out; };
const ahead=(()=>{ let shots=[],Q=[[],[],[],[]],on=false,L=null,slow=false,busy=null,tried=5,seen=4; const wait=()=>Q.reduce((s,q)=>s+q.length,0);
  const pair=(a,b)=>{ const k=`m${a.id}:${b.id}`; if(!memo.has(k))memo.set(k,match(a.f,b.f)); };
  // 1つの仕事: [処理]。先の列ほど急ぐ。特徴点は、照合の前に必ず済む
  const push=(m,o,base)=>{ if(!shots.length&&base)shots=base.imgs.map((q,i)=>({id:q.id,f:base.F[i],h:head(base.F[i]),old:true})); const s={id:m.id,pose:m.pose,w:m.w,h0:m.h,f0:m.f0,known:m.known,top:m.top,up:m.up,o},j=shots.push(s)-1,n0=shots.filter(q=>q.old).length; const job=o.pano?PANO.prep(m,{toGray,shrink:resizeRGBA}):{g:toGray(m.rgba,m.w,m.h),w:m.w,h:m.h,n:o.maxFeat,key:`s${m.id}:${m.w}x${m.h}`};
    const lv=o.live&&!n0,Q1=lv?Q[0]:Q[1],Q2=lv?Q[0]:Q[2]; // 撮影中に位置まで求めるときは、1枚ずつ照合まで終える
    if(lv){ const k=Math.min(1,(o.live>1?o.size:160)/Math.max(m.w,m.h)); s.W=Math.round(m.w*k); s.H=Math.round(m.h*k); s.px=resizeRGBA(m.rgba,m.w,m.h,s.W,s.H); }
    Q[0].push(()=>{ s.f=sift(job.g,job.w,job.h,job.n); s.h=head(s.f); memo.set(job.key,s.f); job.g=null; });
    const dot=(a,b)=>a[6]*b[6]+a[7]*b[7]+a[8]*b[8]; for(let i=n0;i<j;i++)if(o.pano?i===j-1||s.pose&&shots[i].pose&&dot(s.pose,shots[i].pose)>.72:j-i<=4)Q1.push(()=>pair(shots[i],s));
    const c=[]; for(let i=0;i<j;i++)Q2.push(()=>{ const n=match(s.h,shots[i].h).length; memo.set(`n${shots[i].id}:${s.id}`,n); c.push([n,i]); });
    Q2.push(()=>{ const best=(l,n)=>l.filter(q=>q[0]>=(o.pano?6:5)).sort((a,b)=>b[0]-a[0]).slice(0,n).forEach(q=>Q[3].push(()=>pair(shots[q[1]],s))); if(o.pano)best(c,7); else{ best(c.filter(q=>q[1]<n0),6); best(c.filter(q=>q[1]>=n0&&j-q[1]>4),4); } Q[3].push(()=>{ s.done=true; }); }); };
  // 照合の済んだ写真までで位置を求める。前回の位置から続け、写真が増えて合わなくなったら焦点距離も見直す
  const pose=async tell=>{ const n=shots.findIndex(s=>!s.done),S=n<0?shots:shots.slice(0,n),o=S[0].o,imgs=S.map(s=>({id:s.id,w:s.w,h:s.h0,f0:s.f0,known:s.known,top:s.top,up:s.up})); let rec=null,msg='';
    const go=wide=>reconstruct(imgs,{maxFeat:o.maxFeat,light:true,warm:L?.at?L:null,wide},()=>{},recall(async(j,t)=>j.map((q,i)=>{ const r=work(q); t(i+1); return r; }))),fine=r=>r.cams.filter(c=>c.on).length>=.9*S.length&&r.rms<.8;
    try{ rec=await go(false); }catch(e){ msg=e.message; } if((!rec||!fine(rec))&&S.length>=8&&S.length<=20&&S.length>=tried*1.6){ tried=S.length; try{ const r=await go(true); if(!rec||r.cams.filter(c=>c.on).length>rec.cams.filter(c=>c.on).length)rec=r; }catch{} }
    const deep=L?.deep||new Map(); L={n:S.length,deep,at:L?.at,sh:L?.sh,mul:L?.mul,rec:L?.rec}; if(!rec)return tell({type:'live',n:S.length,msg});
    L={n:S.length,deep,mul:rec.mul,sh:{...rec.sh},at:new Map(S.flatMap((s,i)=>rec.cams[i].on?[[s.id,{R:rec.cams[i].R,t:rec.cams[i].t}]]:[])),rec}; await view(S,rec,tell); };
  // 画面の小さな図に出す点と位置
  const view=async(S,rec,tell)=>{ const r={cams:rec.cams.map(c=>({...c,R:[...c.R],t:[...c.t]})),pts:rec.pts.map(T=>({X:[...T.X],obs:T.obs}))},c0=c=>mtv(c.R,c.t).map(v=>-v),on=rec.cams.map((c,i)=>i).filter(i=>rec.cams[i].on),kind=normalize(r,S.map(s=>({top:s.top,up:s.up})),S[0].o.scene),a=on[0],b=on.at(-1),k=norm(sub(c0(r.cams[a]),c0(r.cams[b])))/(norm(sub(c0(rec.cams[a]),c0(rec.cams[b])))||1),P=[],K=[];
    for(let i=0,st=Math.max(1,r.pts.length/1500);i<r.pts.length;i+=st){ const T=r.pts[i|0],o=T.obs[0],s=S[o[0]],q=(Math.min(s.H-1,Math.floor((o[2]/s.h0+.5)*s.H))*s.W+Math.min(s.W-1,Math.floor((o[1]/s.w+.5)*s.W)))*4; P.push(...T.X); K.push(s.px[q],s.px[q+1],s.px[q+2]); }
    for(const i of on){ const d=L.deep.get(S[i].id),c=r.cams[i]; if(d)for(let n=0;n<d.dots.length;n+=6){ P.push(...mtv(c.R,[0,1,2].map(j=>d.dots[n+j]*k-c.t[j]))); K.push(d.dots[n+3],d.dots[n+4],d.dots[n+5]); } }
    if(kind!=='object'||S.length>=seen+4){ seen=S.length; const f=Math.ceil(on.length/12),use=new Set(on.filter((_,i)=>i%f===0)),im=S.map(s=>({w:s.W,h:s.H,rgba:s.px})); let q=null; if(kind==='object'&&use.size>3)try{ const sub={sh:rec.sh,pts:r.pts.map(T=>({X:T.X,obs:T.obs.filter(o=>use.has(o[0]))})).filter(T=>T.obs.length>1),cams:r.cams.map((c,i)=>({...c,on:use.has(i),f0:c.f0*S[i].W/S[i].w}))}; q=findRecess(sub,(await dense(sub,im,{size:160,planes:48,nb:3,voxel:1},()=>{},async j=>j.map(work))).views); }catch{} tell({type:'probe',recess:q}); } // くぼみは粗い深度で調べる
    tell({type:'live',n:S.length,ids:S.map(s=>s.id),deep:L.deep.size,info:{kind,cams:r.cams.map((c,i)=>({on:c.on,R:c.R,t:c.t,w:S[i].w,h:S[i].h0}))},pos:new Float32Array(P),col:new Uint8Array(K)}); };
  // 前後の写真がそろって位置が落ち着いたものから、深度の計算を1枚ずつ別のWorkerへ出す
  const deepen=tell=>{ if(busy||slow||!L?.at||shots[0].o.live<2)return; const rec=L.rec,S=shots.slice(0,L.n),ids=rec.cams.map((c,i)=>i).filter(i=>rec.cams[i].on),i=ids.find(i=>S[i].px&&!L.deep.has(S[i].id)&&!S[i].skip&&L.n-i>4); if(i===undefined)return;
    const ctr={},vis={}; for(const j of ids){ ctr[j]=mtv(rec.cams[j].R,rec.cams[j].t).map(v=>-v); vis[j]=[]; } for(const T of rec.pts)for(const o of T.obs)vis[o[0]]?.push(T); const nb=beside(i,ids,ctr,vis,S[0].o.nb); if(nb.length<2||vis[i].length<10){ S[i].skip=true; return; }
    const V=j=>prepDense({w:S[j].W,h:S[j].H,rgba:S[j].px},{...rec.cams[j],f0:rec.cams[j].f0*S[j].W/S[j].w},rec.sh,1e9),v=V(i),B=nb.map(V); busy={id:S[i].id,v,sh:{...rec.sh},nb:B.map((b,k)=>({id:S[nb[k]].id,R:b.R,t:b.t,f:b.f}))}; tell({type:'dwork',id:busy.id,job:{kind:'depth',V:lite(v),nbs:B.map(lite),...band(v,nb,ctr[i],ctr,vis[i],S[0].o.planes)}}); };
  const depth=(id,out,tell)=>{ const b=busy; busy=null; if(!b||b.id!==id||!L)return; if(!out){ const s=shots.find(s=>s.id===id); if(s)s.skip=true; } else { const{v}=b,dots=[]; for(let q=0,st=Math.max(1,out.z.length/500);q<out.z.length;q+=st){ const i=q|0; if(out.conf[i]<90)continue; const z=out.z[i]; dots.push((i%v.W+.5-v.W/2)/v.f*z,((i/v.W|0)+.5-v.H/2)/v.f*z,z,v.rgba[i*4],v.rgba[i*4+1],v.rgba[i*4+2]); } L.deep.set(id,{...out,W:v.W,H:v.H,f:v.f,R:v.R,t:v.t,sh:b.sh,nb:b.nb,dots}); } deepen(tell); };
  const step=async tell=>{ const t0=Date.now(),q=(shots[0]?.o?.live?[Q[3],Q[0]]:Q).find(q=>q.length),n=shots.findIndex(s=>!s.done),m=n<0?shots.length:n,due=shots[0]?.o?.live&&!shots[0].o.pano&&m>=5&&m-(L?.n||0)>=(q?3:1);
    if(!q&&!due){ on=false; return tell({type:'ahead',left:0,n:memo.size}); } if(due){ try{ await pose(tell); }catch{ L={...L,n:m,deep:L?.deep||new Map()}; } deepen(tell); } else { q.shift()(); tell({type:'ahead',left:wait(),n:memo.size}); } setTimeout(step,slow?Math.min(400,Date.now()-t0):0,tell); }; // 映像が遅れているときは、働いた分だけ休む
  return{push:(m,o,base,tell)=>{ push(m,o,base); if(!on){ on=true; setTimeout(step,0,tell); } },depth,pace:(v,tell)=>{ slow=v; if(!v)deepen(tell); },
    stop:()=>{ const w=L?.at?.size>=4?{at:L.at,sh:L.sh,mul:L.mul,deep:L.deep}:null; Q=[[],[],[],[]]; shots=[]; L=busy=null; tried=5; seen=4; slow=false; return w; },clear:()=>memo.clear()}; })();
// 360°写真。向きと、体の回転で動いた分の位置を解く
const pano=(imgs,opt,say,pool)=>PANO.run(imgs,opt,say,recall(pool),{toGray,shrink:resizeRGBA,chol:cholSolve,jpeg:JPG});
const pick32=on=>{ const m=new Map(),n=Math.min(32,on.length); for(let k=0;k<n;k++)m.set(on[Math.floor(k*on.length/n)],k); return m; };
// 深度の点と視線からくぼみを調べる。撮影中は粗い深度で、本計算では本来の深度で行う
function findRecess(rec, views) {
  const bit=pick32(rec.cams.filter(c=>c.on)), cams=[...bit.keys()], P=[], vis=[], st=Math.max(2,Math.round(Math.sqrt(views.reduce((s,v)=>s+v.W*v.H,0)/50000)));
  for(const v of views){ const k=bit.get(rec.cams[v.id]); if(k===undefined)continue; for(let y=2;y<v.H-2;y+=st)for(let x=2;x<v.W-2;x+=st){ const q=y*v.W+x; if(!v.mask[q])continue; const z=v.z[q]; P.push(...mtv(v.R,[(x+.5-v.W/2)/v.f*z-v.t[0],(y+.5-v.H/2)/v.f*z-v.t[1],z-v.t[2]])); vis.push(1<<k>>>0); } }
  return SHAPE.recess(cams,P,vis,SHAPE.scene(cams,P,vis).focus);
}
const sight=(rec,bit)=>Uint32Array.from(rec.pts,T=>T.obs.reduce((m,o)=>{ const k=bit.get(rec.cams[o[0]]); return k===undefined?m:m|1<<k; },0)>>>0);
// 上方向をカメラの上向きの平均でそろえ、中心を原点へ、中央の距離を1にする。種別を返す
function normalize(rec, imgs, scene) {
  const on=rec.cams.filter(c=>c.on); let up=[0,0,0]; for(const c of on)for(let i=0;i<3;i++)up[i]-=c.R[3+i]; up=unit(up);
  { const l=.02*on.length, A=[l,0,0,0,l,0,0,0,l]; for(const c of on)for(let i=0;i<3;i++)for(let j=0;j<3;j++)A[i*3+j]+=c.R[i]*c.R[j]; const u=solve3(A,up.map(v=>v*l)); if(u)up=unit(u); } // 水平に構えた写真の横軸と直交する向きへ寄せる
  { let g=[0,0,0]; rec.cams.forEach((c,i)=>{ if(c.on&&imgs[i].up){ const v=mtv(c.R,unit(imgs[i].up)); g=g.map((q,k)=>q+v[k]); } }); if(norm(g)>.5*on.length){ g=unit(g); const d=dot(g,up); if(Math.abs(d)>.5)up=g.map(v=>v*Math.sign(d)); } } // 加速度計の重力方向。符号は端末により逆なので映像と合わせる
  { let g=[0,0,0],n=0; rec.cams.forEach((c,i)=>{ if(c.on&&imgs[i].top){ const v=mtv(c.R,imgs[i].top); g=g.map((q,k)=>q+v[k]); n++; } }); if(n>on.length/2&&norm(g)>.5*n&&dot(g,up)<0)up=up.map(v=>-v); } // 端末を逆さに持つと写真の上は地面を向く。向きのセンサーの上は符号が決まっている
  const c0=on[0].R, zx=unit(cross(up,[c0[6],c0[7],c0[8]])), zz=cross(zx,up), G=[...zx,...up,...zz]; // 行=新しい軸
  const bit=pick32(on), mid=[0,1,2].map(k=>median(rec.pts.map(T=>T.X[k]))), kind=scene||SHAPE.scene([...bit.keys()],Float32Array.from(rec.pts.flatMap(T=>T.X)),sight(rec,bit)).kind;
  // 空間では点の中央がカメラの横や後ろに来るため、写真ごとの点までの距離を使う
  const by=new Map(on.map(c=>[c,[]])); if(kind==='space')for(const T of rec.pts)for(const o of T.obs){ const c=rec.cams[o[0]]; by.get(c).push(mv(c.R,T.X)[2]+c.t[2]); }
  const sc=1/median(kind==='space'?on.map(c=>median(by.get(c))):on.map(c=>mv(c.R,mid)[2]+c.t[2]));
  for(const c of on){ const m=mv(c.R,mid); c.t=c.t.map((v,i)=>(v+m[i])*sc); c.R=mm(c.R,tr(G)); }
  for(const T of rec.pts)T.X=mv(G,sub(T.X,mid)).map(v=>v*sc);
  return kind;
}
// 新規の計算と継ぎ足しの両方を行う。prev（前回の戻り値）があれば、imgsをそこへ足す。座標と種別は前回のまま
// 戻り値: 続きの計算に使う状態。失敗したときは例外を投げ、prevは変えない
async function run(add, opt, say, emit, pool, prev) {
  pool=recall(pool); add.forEach((m,i)=>m.id??='o'+((prev?.imgs.length||0)+i));
  seed=1; const t0=Date.now(), imgs=[...(prev?.imgs||[]),...add], rec=await reconstruct(imgs,opt,say,pool,prev), kind=prev?prev.kind:normalize(rec,imgs,opt.scene), keep=prev?.vx, groups=!prev&&opt.groups||[...(prev?.groups||[]),add.map((_,i)=>imgs.length-add.length+i)];
  const info={ kind, rms:rec.rms, f:rec.cams.map(c=>c.f0*Math.exp(rec.sh.g)), k1:rec.sh.k1, k2:rec.sh.k2, feats:rec.feats, pairs:rec.pairs, tracks:rec.pts.length, n:imgs.length, groups,
    cams:rec.cams.map((c,i)=>({id:i,on:c.on,R:c.R,t:c.t,w:imgs[i].w,h:imgs[i].h,f:c.f0*Math.exp(rec.sh.g)})) };
  const sp=new Float32Array(rec.pts.length*3), scv=new Uint8Array(sp.length); rec.pts.forEach((T,i)=>{ sp.set(T.X,i*3); const o=T.obs[0],m=imgs[o[0]],k=(Math.floor(o[2]+m.h/2)*m.w+Math.floor(o[1]+m.w/2))*4; for(let c=0;c<3;c++)scv[i*3+c]=m.rgba[k+c]; });
  emit({type:'sparse',info,pos:sp,col:scv,vis:sight(rec,pick32(rec.cams.filter(c=>c.on)))}); if(opt.sparse){ if(opt.probe)emit({type:'probe',recess:kind==='object'?findRecess(rec,(await dense(rec,imgs,{size:160,planes:48,nb:3,voxel:1},()=>{},pool)).views):null}); return; }
  const{V,reused,...d}=await dense(rec,imgs,opt,say,pool,prev?.V,opt.warm?.deep); info.early=opt.warm?{at:opt.warm.at.size,deep:reused}:null; info.recess=kind==='object'?findRecess(rec,d.views):null; for(const i in V)V[i]={W:V[i].W,H:V[i].H,R:V[i].R,t:V[i].t,z:V[i].z,conf:V[i].conf,nb:V[i].nb};
  // 範囲を変えて面だけを作り直せるよう、元の写真と深度を持っておく
  const cams=info.cams.map((c,i)=>({...c,k1:rec.sh.k1,k2:rec.sh.k2,im:imgs[i]})).filter(c=>c.on), st={imgs,F:rec.F,cams:rec.cams,sh:rec.sh,pairs:rec.plist,tk:rec.tk,tracks:rec.tracks,kind,groups,V};
  st.remesh=async o=>{ const m=await MESH.build(d.views,d.pos,cams,cams.map(c=>c.im),{res:192,faces:60000,tex:2048,crop:SHAPE.DEF[kind].crop,groups,keep,load:opt.load,...o},say,pool); st.vx=m.vx; return m; };
  let mesh=null, why=''; if(opt.mesh)try{ mesh=await st.remesh(opt.mesh); }catch(e){ why=e.message; }
  emit({type:'done',info,...d,mesh,why,ms:Date.now()-t0,added:prev?add.length:0}); return st;
}
if (typeof self!=='undefined' && typeof document==='undefined' && typeof postMessage==='function') {
  let wait=null, st=null, photo=null, repaint=null; const say=(stage,p,note)=>postMessage({type:'progress',stage,p,note});
  const pool=(jobs,tick)=>new Promise(res=>{ if(!jobs.length)return res([]); tick(0); wait={res,tick}; postMessage({type:'jobs',jobs}); });
  const give=q=>postMessage(q,q.mesh?[q.mesh.tex.buffer]:[]); // テクスチャ（最大64MB）は複製せずに渡す
  onmessage=async e=>{ const m=e.data;
    const tell=q=>postMessage(q); if(m.ahead)return ahead.push(m.ahead,m.opt,st,tell); if(m.depth)return ahead.depth(m.depth,m.out,tell); if(m.pace!==undefined)return ahead.pace(m.pace,tell); const warm=m.imgs?ahead.stop():null;
    if(m.job){ try{ postMessage({i:m.i,out:work(m.job)}); }catch(err){ postMessage({i:m.i,err:err.message}); } return; }
    if(m.tick!==undefined)return wait.tick(m.tick);
    if(m.results)return wait.res(m.results);
    if(m.photo!==undefined)return photo(m.photo);
    if(m.locate){ let p=null; try{ p=locate(st,m.locate); }catch{} return postMessage({type:'pose',pose:p,t:m.t}); }
    if(m.remesh){ try{ give({type:'mesh',mesh:await st.remesh(m.remesh)}); }catch(err){ postMessage({type:'mesh',why:err.message}); } return; }
    const load=(i,max)=>new Promise(ok=>{ photo=ok; postMessage({type:'need',i,max}); }),sendPano=(r,re)=>postMessage({...r,re},[r.px.buffer,r.jpg.buffer]);
    if(m.retone!==undefined){ try{ sendPano(await repaint(m.retone,Date.now(),say),true); }catch(err){ postMessage({type:'crash',msg:err.message}); } return; }
    if(m.opt.pano){ try{ const r=await pano(m.imgs,{...m.opt,keep:f=>{ repaint=f; },load,strip:q=>postMessage({type:'strip',...q},[q.px.buffer])},say,pool); sendPano(r); }catch(err){ postMessage({type:'error',msg:err.message}); } return; }
    try{ st=await run(m.imgs,{...m.opt,load,...(m.add?{}:{warm})},say,give,pool,m.add?st:null); }catch(err){ postMessage({type:m.add?'refused':'error',msg:err.message}); } ahead.clear(); };
}
if (typeof module!=='undefined') module.exports={matchSlow,depthMap,depthSlow,blur,fast,match,sift,toGray,run,work,ahead,memo,locate,pano,chol:cholSolve};
