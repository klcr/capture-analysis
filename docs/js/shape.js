'use strict';
// 撮影の形の判定。画面側とWorkerとNodeから読む。
// cams:[{R,t}] pos:点の並び vis:点ごとに見えている写真のビット（camsの番号、32枚まで）。yが上、撮影距離の中央値が1
const Shape=(()=>{
const axis=c=>[c.R[6],c.R[7],c.R[8]], center=c=>[0,1,2].map(j=>-(c.R[j]*c.t[0]+c.R[3+j]*c.t[1]+c.R[6+j]*c.t[2])), even=(a,n)=>Array.from({length:n},(_,i)=>a[Math.floor(i*a.length/n)]), med=a=>a.length?Float64Array.from(a).sort()[a.length>>1]:0;

/* 撮影の定義。対象: 外から一点を囲む。空間: 中から外を見回す */
const DEF={
  object:{name:'物',shots:16,max:28,crop:true,cull:false},
  space:{name:'空間',shots:28,max:48,crop:false,cull:true},
};
// 光軸が最も近づく点を求め、各写真がその点を物の距離で見ているかを数える
function scene(cams,pos,vis){
  const P=cams.map(center),F=cams.map(axis),A=new Float64Array(9),b=[0,0,0]; cams.forEach((_,i)=>{ for(let j=0;j<3;j++)for(let k=0;k<3;k++){ const m=(j===k?1.02:0)-F[i][j]*F[i][k]; A[j*3+k]+=m; b[j]+=m*P[i][k]; } });
  const x=solve(A,b),dep=cams.map(()=>[]),far=cams.map(()=>[]); for(let i=0,n=vis.length,s=Math.max(1,n/4000|0);i<n;i+=s)cams.forEach((_,k)=>{ if(vis[i]>>>k&1){ const d=[0,1,2].map(j=>pos[i*3+j]-P[k][j]),z=d[0]*F[k][0]+d[1]*F[k][1]+d[2]*F[k][2]; far[k].push(z); if(z>.94*Math.hypot(...d))dep[k].push(z); } }); // 光軸から20°以内の点で比べる。広角では近くの床が多く写り、全部の点を使うと空間を物と誤る
  dep.forEach((d,k)=>{ if(d.length<8)dep[k]=far[k]; });
  let ok=0,n=0; cams.forEach((_,k)=>{ if(dep[k].length<8)return; n++; const d=x.map((v,j)=>v-P[k][j]),l=Math.hypot(...d),c=(d[0]*F[k][0]+d[1]*F[k][1]+d[2]*F[k][2])/(l||1),r=l/med(dep[k]); if(c>.9&&r>.45&&r<1.8)ok++; });
  return{kind:n>=3&&ok<n*.6?'space':'object',focus:x,ratio:n?ok/n:1};
}
function solve(A,b){ const M=[0,1,2].map(i=>[A[i*3],A[i*3+1],A[i*3+2],b[i]]); for(let i=0;i<3;i++){ let p=i; for(let r=i+1;r<3;r++)if(Math.abs(M[r][i])>Math.abs(M[p][i]))p=r; [M[i],M[p]]=[M[p],M[i]]; for(let r=0;r<3;r++)if(r!==i){ const f=M[r][i]/M[i][i]; for(let c=i;c<4;c++)M[r][c]-=f*M[i][c]; } } return M.map((r,i)=>r[3]/r[i]); }

/* くぼみ。視線が通った高さの下限を上から見た升目に記録し、四方を高い点に囲まれた低い領域を探す */
function recess(cams,pos,vis,focus,opt={}){
  const s=opt.cell||.03,R=opt.radius||.5,N=Math.ceil(2*R/s),low=new Float32Array(N*N).fill(1e9),P=cams.map(center),n=vis.length,x0=focus[0]-R,z0=focus[2]-R,dl=opt.depth||.05;
  let Q=[]; for(let i=0;i<n;i++){ const x=pos[i*3],y=pos[i*3+1],z=pos[i*3+2]; if(Math.hypot(x-focus[0],z-focus[2])>R)continue; Q.push([x,y,z]);
    for(let k=0;k<P.length;k++){ if(!(vis[i]>>>k&1))continue; const c=P[k],dx=c[0]-x,dy=c[1]-y,dz=c[2]-z,h=Math.hypot(dx,dz),m=Math.min(h/s,2*N)|0; for(let q=1;q<=m;q++){ const t=q*s/h,a=(x+dx*t-x0)/s|0,b=(z+dz*t-z0)/s|0; if(x+dx*t<x0||z+dz*t<z0||a>=N||b>=N)break; const v=y+dy*t,o=b*N+a; if(v<low[o])low[o]=v; } } }
  if(Q.length<40)return null; if(Q.length>5000)Q=even(Q,5000);
  const K=12,rim=new Float32Array(N*N).fill(NaN); for(let b=0;b<N;b++)for(let a=0;a<N;a++){ const o=b*N+a; if(low[o]>1e8)continue; const x=x0+(a+.5)*s,z=z0+(b+.5)*s,H=Array.from({length:K},()=>[]); let top=[]; for(const q of Q){ const dx=q[0]-x,dz=q[2]-z,d=Math.hypot(dx,dz); if(d>R*.9)continue; if(d<s*1.2){top.push(q[1]);continue;} H[Math.floor((Math.atan2(dz,dx)/Math.PI+1)/2*K)%K].push(q[1]); }
    if(top.length>2&&med(top)>low[o]+dl)continue; const r=H.map(h=>{ if(h.length<6)return -1e9; h.sort((p,q)=>q-p); return h[Math.max(2,h.length*.03|0)]; }).sort((p,q)=>p-q); if(r[1]-low[o]>dl)rim[o]=r[2]; }
  const seen=new Uint8Array(N*N); let best=null; for(let i=0;i<N*N;i++){ if(rim[i]!==rim[i]||seen[i])continue; const st=[i],C=[]; seen[i]=1; while(st.length){ const o=st.pop(),a=o%N,b=o/N|0; C.push(o); for(const[p,ok]of[[o-1,a>0],[o+1,a<N-1],[o-N,b>0],[o+N,b<N-1]])if(ok&&!seen[p]&&rim[p]===rim[p]){seen[p]=1;st.push(p);} } if(!best||C.length>best.length)best=C; }
  if(!best||best.length*s*s<.008)return null; const top=med(best.map(o=>rim[o])),dep=best.map(o=>top-low[o]).sort((a,b)=>b-a)[best.length*.1|0],width=Math.sqrt(best.length*s*s),c=[0,0]; best.forEach(o=>{c[0]+=x0+(o%N+.5)*s;c[1]+=z0+((o/N|0)+.5)*s;}); const at=[c[0]/best.length,top-dep,c[1]/best.length];
  // 手前の縁越しに底の中央が見える見下ろし角。これ以上の高さから撮った写真を数える
  const need=Math.max(40,Math.min(70,Math.atan2(dep,width/2)*180/Math.PI)),hi=P.filter(p=>Math.atan2(p[1]-at[1],Math.hypot(p[0]-at[0],p[2]-at[2]))*180/Math.PI>=need),quad=new Set(hi.map(p=>Math.floor((Math.atan2(p[2]-at[2],p[0]-at[0])/Math.PI+1)*2)%4));
  return{at,top,depth:dep,width,need,high:hi.length,quads:quad.size,done:hi.length>=3&&quad.size>=3};
}
return{DEF,scene,recess,center,axis}; })();
if(typeof module!=='undefined')module.exports=Shape;
