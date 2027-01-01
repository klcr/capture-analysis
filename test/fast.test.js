// 速い版（docs/js/fast.js）とJavaScript版が、同じ入力で同じ深度とぼかしを返すかを調べる。大きさ、段数、隣の数を変える
const C=require('../docs/js/core.js'),assert=require('assert'); assert(C.fast(),'WebAssemblyが使えない');
const tex=(x,y)=>128+60*Math.sin(x*23+Math.sin(y*17))+40*Math.sin(y*31+x*9)+20*Math.sin((x+y)*71);
// z=2の傾いた壁を、横へずらしたカメラで写す
const cam=(W,H,cx,cy,a)=>{ const f=W>H?W:H,c=Math.cos(a),s=Math.sin(a),R=[c,0,-s,0,1,0,s,0,c],o=[cx,cy,0],t=[-(R[0]*cx+R[2]*0),-cy,-(R[6]*cx)],g=new Float32Array(W*H); for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const q=[(x+.5-W/2)/f,(y+.5-H/2)/f,1],d=[R[0]*q[0]+R[3]*q[1]+R[6],R[1]*q[0]+R[4]*q[1]+R[7],R[2]*q[0]+R[5]*q[1]+R[8]],k=2/(d[2]-.3*d[0]-.1*d[1])*(1+.3*cx/2+.1*cy/2); g[y*W+x]=tex(o[0]+d[0]*k,o[1]+d[1]*k); } return{W,H,f,g,R,t}; };
for(const[W,H,D,n]of[[160,120,48,3],[120,160,80,3],[203,151,77,2],[97,64,33,1],[270,360,96,4]]){ const V=cam(W,H,0,0,0),N=[[.15,0,.05],[-.16,.02,-.06],[.02,.14,0],[.1,-.12,.03]].slice(0,n).map(q=>cam(W,H,...q));
  const A=C.depthSlow(V,N,1,4,D),B=C.depthMap(V,N,1,4,D),L=N[0].g; let same=0,near=0,good=0,conf=0,wall=0; const ea=[],eb=[]; for(let i=0;i<W*H;i++){ if(A.conf[i]===B.conf[i])conf++; if(A.conf[i]<=70)continue; good++; const e=Math.abs(B.z[i]/A.z[i]-1); if(e<1e-3)near++; const a=(i%W+.5-W/2)/V.f,b=((i/W|0)+.5-H/2)/V.f; const k=(1-.3*a-.1*b)/2; ea.push(Math.abs(A.z[i]*k-1)); eb.push(Math.abs(B.z[i]*k-1)); if(eb.at(-1)<.02)wall++; }
  const at=(e,q)=>e.sort((x,y)=>x-y)[e.length*q|0],r=[.5,.9].map(q=>[at(ea,q),at(eb,q)]);
  console.log(`${W}×${H} 段${D} 隣${n} 確かな画素${(good/W/H*100).toFixed(0)}% 深度の一致${(near/good*100).toFixed(2)}% 確かさの一致${(conf/W/H*100).toFixed(1)}% 正しい壁${(wall/good*100).toFixed(1)}% 正解との差 中央・90%点 ${r.map(q=>q.map(v=>(v*100).toFixed(4)).join('→')).join(' ')}%`); assert(good>W*H*.4&&near>good*.94&&conf>W*H*.95&&wall>good*.97&&r.every(([a,b])=>b<a*1.03+1e-5));
  for(const s of[.8,1.6,3.1]){ const a=C.blur(L,W,H,s,true),b=C.blur(L,W,H,s); let m=0; for(let i=0;i<a.length;i++)m=Math.max(m,Math.abs(a[i]-b[i])); assert(m<2e-3,'ぼかしの差 '+m); } }
console.log('OK');
