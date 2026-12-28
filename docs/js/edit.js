// できた立体の切り取りと色の調整。計算の結果は変えず、表示と書き出しのときに掛ける
const Edit=(()=>{
const TONES=['light','cont','sat','warm'];
// at: 軸の中心、yaw: 上下の軸まわりの向き（ラジアン）、lo・hi: 中心から測った切る位置（nullは切らない）、残りは-1～1
const none=()=>({at:[0,0,0],yaw:0,lo:[null,null,null],hi:[null,null,null],light:0,cont:0,sat:0,warm:0});
const axes=e=>{ const c=Math.cos(e.yaw),s=Math.sin(e.yaw); return[[c,0,-s],[0,1,0],[s,0,c]]; };
const cuts=e=>e.lo.some(v=>v!==null)||e.hi.some(v=>v!==null), tinted=e=>TONES.some(k=>e[k]!==0);
const local=(e,A,x,y,z,k)=>(x-e.at[0])*A[k][0]+(y-e.at[1])*A[k][1]+(z-e.at[2])*A[k][2];
function inside(e){ const A=axes(e); return(x,y,z)=>{ for(let k=0;k<3;k++){ const v=local(e,A,x,y,z,k); if(e.lo[k]!==null&&v<e.lo[k]||e.hi[k]!==null&&v>e.hi[k])return false; } return true; }; }
function span(pos,e){ const A=axes(e),lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9]; for(let i=0;i<pos.length;i+=3)for(let k=0;k<3;k++){ const v=local(e,A,pos[i],pos[i+1],pos[i+2],k); if(v<lo[k])lo[k]=v; if(v>hi[k])hi[k]=v; } return{lo,hi}; }
const world=(e,A,q)=>[0,1,2].map(i=>e.at[i]+A[0][i]*q[0]+A[1][i]*q[1]+A[2][i]*q[2]);
// 切る面をまたぐ三角形は、面の上で切り直す。隣り合う三角形は切り口の頂点を共有する
function mesh(m,e){ if(!cuts(e))return m; const A=axes(e),P=[...m.pos],N=[...m.nor],U=[...m.uv],E=[...m.est]; let T=Array.from(m.idx);
  for(let k=0;k<3;k++)for(const s of[1,-1]){ const lim=s>0?e.lo[k]:e.hi[k]; if(lim===null)continue; const n=P.length/3,D=new Float64Array(n),mid=new Map(),out=[]; for(let i=0;i<n;i++)D[i]=s*(local(e,A,P[i*3],P[i*3+1],P[i*3+2],k)-lim);
    const cross=(a,b)=>{ if(a>b)[a,b]=[b,a]; const key=a*n+b; let v=mid.get(key); if(v!==undefined)return v; const t=D[a]/(D[a]-D[b]),mix=(X,w)=>{ for(let j=0;j<w;j++)X.push(X[a*w+j]+(X[b*w+j]-X[a*w+j])*t); }; v=P.length/3; mix(P,3); mix(N,3); mix(U,2); E.push(E[a]&&E[b]?1:0); mid.set(key,v); return v; };
    for(let i=0;i<T.length;i+=3){ const q=[]; for(let j=0;j<3;j++){ const a=T[i+j],b=T[i+(j+1)%3]; if(D[a]>=0)q.push(a); if(D[a]>=0!==D[b]>=0&&D[a]!==0&&D[b]!==0)q.push(cross(a,b)); } for(let j=2;j<q.length;j++)out.push(q[0],q[j-1],q[j]); } T=out; }
  const to=new Int32Array(P.length/3).fill(-1),from=[]; for(let i=0;i<T.length;i++){ const v=T[i]; if(to[v]<0){ to[v]=from.length; from.push(v); } T[i]=to[v]; } const pick=(X,w,C)=>{ const o=new C(from.length*w); from.forEach((v,i)=>{ for(let j=0;j<w;j++)o[i*w+j]=X[v*w+j]; }); return o; };
  return{...m,pos:pick(P,3,Float32Array),nor:pick(N,3,Float32Array),uv:pick(U,2,Float32Array),est:pick(E,1,Uint8Array),idx:Uint32Array.from(T)}; }
// 明るさは中間の調子を動かし、白と黒の端は変えない。GLSLと同じ式
const GLSL='uniform vec4 tone;vec3 tint(vec3 c){c=pow(max(c,vec3(0.)),vec3(exp2(-tone.x)));c=(c-.5)*(1.+tone.y*.6)+.5;c=mix(vec3(dot(c,vec3(.299,.587,.114))),c,1.+tone.z);return clamp(c*vec3(1.+.2*tone.w,1.,1.-.2*tone.w),0.,1.);}';
function tint(src,n,e){ if(!tinted(e))return src; const out=src.slice(),L=new Float32Array(256),g=2**-e.light,k=1+e.cont*.6,r=1+.2*e.warm,b=1-.2*e.warm,s=1+e.sat; for(let i=0;i<256;i++)L[i]=((i/255)**g-.5)*k+.5;
  const q=v=>v<=0?0:v>=1?255:Math.round(v*255); for(let i=0;i<src.length;i+=n){ const x=L[src[i]],y=L[src[i+1]],z=L[src[i+2]],l=.299*x+.587*y+.114*z; out[i]=q((l+(x-l)*s)*r); out[i+1]=q(l+(y-l)*s); out[i+2]=q((l+(z-l)*s)*b); } return out; }
// 保存した記録から戻す。壊れた値は「調整なし」にする
function open(o){ const e=none(),num=Number.isFinite; if(!o||typeof o!=='object')return e; for(const k of TONES)if(num(o[k]))e[k]=Math.max(-1,Math.min(1,o[k])); if(num(o.yaw)&&[o.at,o.lo,o.hi].every(a=>Array.isArray(a)&&a.length===3)&&o.at.every(num)&&[...o.lo,...o.hi].every(v=>v===null||num(v)))Object.assign(e,{yaw:o.yaw,at:[...o.at],lo:[...o.lo],hi:[...o.hi]}); return e; }
return{TONES,none,axes,cuts,tinted,inside,span,world,mesh,tint,open,GLSL}; })();
if(typeof module!=='undefined')module.exports=Edit;
