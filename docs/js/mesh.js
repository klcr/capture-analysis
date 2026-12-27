'use strict';
// メッシュとテクスチャ。core.js から読み込まれ、Web Worker の中で動く。
// 流れ: 深度 → TSDF（視線が通った空間を削る） → 面の抽出 → 掃除・平滑化・簡略化 → 面ごとに写真を選ぶ → 切り出してアトラスへ貼る
// 観測していない所には面を張らない。箱や器の口が蓋でふさがらないのはこのためである。
const Mesh=(()=>{
const mtv=(R,x,y,z)=>[R[0]*x+R[3]*y+R[6]*z,R[1]*x+R[4]*y+R[7]*z,R[2]*x+R[5]*y+R[8]*z];

/* ---------- 範囲 ---------- */
// 7割以上の写真に写る点の広がりを対象とみなす。scaleは利用者が決める倍率
function region(pos,views,scale=1,crop=true) { // cropが偽なら空間とみなし、写った所すべてを含める
  const n=pos.length/3, st=Math.max(1,Math.floor(n/60000)), P=[[],[],[]];
  for(const need of crop?[.7,.45,0]:[0]){ P.forEach(a=>a.length=0);
    for(let i=0;i<n;i+=st){ const x=pos[i*3],y=pos[i*3+1],z=pos[i*3+2]; let c=0; for(const v of views){ const R=v.R,Z=R[6]*x+R[7]*y+R[8]*z+v.t[2]; if(Z<=0)continue; const a=Math.abs(v.f*(R[0]*x+R[1]*y+R[2]*z+v.t[0])/Z),b=Math.abs(v.f*(R[3]*x+R[4]*y+R[5]*z+v.t[1])/Z); if(a<v.W*.46&&b<v.H*.46)c++; }
      if(c>=need*views.length){P[0].push(x);P[1].push(y);P[2].push(z);} }
    if(P[0].length>500)break; }
  if(!P[0].length)return null;
  const lo=[],hi=[]; P.forEach((a,k)=>{ const s=Float64Array.from(a).sort(),q=k===1?.002:.01,u=s[Math.floor(s.length*q)],v=s[Math.floor((s.length-1)*(1-q))],m=(v-u)*.03+.01; lo.push(u-m); hi.push(v+m); });
  const c=lo.map((v,k)=>(v+hi[k])/2), h=lo.map((v,k)=>(hi[k]-v)/2*(k===1?Math.max(1,scale):scale)); // 縦は切り詰めない
  return { lo:c.map((v,k)=>v-h[k]), hi:c.map((v,k)=>v+h[k]) };
}

/* ---------- TSDF ---------- */
function prep(v) { // 面の傾き(視線と法線の余弦)。斜めの面ほど奥行きの差は面までの距離より大きく出る
  const{W,H,f,z,mask}=v, cs=new Float32Array(W*H);
  for(let y=2;y<H-2;y++)for(let x=2;x<W-2;x++){ const i=y*W+x; if(!mask[i])continue; const Z=z[i],l=z[i-2],r=z[i+2],u=z[i-2*W],d=z[i+2*W];
    const gx=Math.abs(r-Z)<Math.abs(Z-l)?(r-Z)/2:(Z-l)/2, gy=Math.abs(d-Z)<Math.abs(Z-u)?(d-Z)/2:(Z-u)/2; // 縁をまたがない側の差分
    const a=(x+.5-W/2)/f,b=(y+.5-H/2)/f, nx=-gx*f/Z, ny=-gy*f/Z, nz=1-(a*nx+b*ny); // n ∝ (-dz/du·f/z, -dz/dv·f/z, 1+…)
    cs[i]=Math.max(.08,Math.min(1,1/Math.hypot(nx,ny,nz))); }
  return cs;
}
// views:[{W,H,f,R,t,z,mask,cs}] g:{lo,vx,nx,ny} k0..k1 の層だけを計算する
function tsdf({views,g,k0,k1}) {
  const{lo,vx,nx,ny}=g, N=nx*ny*(k1-k0), D=new Float32Array(N), A=new Float32Array(N), front=2.5*vx, back=2.2*vx;
  for(const v of views){ const{W,H,f,R,t,z,mask,cs}=v, hw=W/2, hh=H/2;
    for(let k=k0,q=0;k<k1;k++){ const Zk=lo[2]+(k+.5)*vx; for(let j=0;j<ny;j++){ const Yj=lo[1]+(j+.5)*vx, x0=lo[0]+.5*vx;
      let X=R[0]*x0+R[1]*Yj+R[2]*Zk+t[0],Y=R[3]*x0+R[4]*Yj+R[5]*Zk+t[1],Z=R[6]*x0+R[7]*Yj+R[8]*Zk+t[2]; const dx=R[0]*vx,dy=R[3]*vx,dz=R[6]*vx;
      for(let i=0;i<nx;i++,q++,X+=dx,Y+=dy,Z+=dz){ if(Z<=.05)continue; const u=f*X/Z+hw,w=f*Y/Z+hh; if(u<1||w<1||u>=W-1||w>=H-1)continue; const p=(w|0)*W+(u|0); if(!mask[p])continue; const c=cs[p]; if(!c)continue;
        let zp=z[p]; const a=u-.5,b=w-.5,m=a|0,n=b|0,o=n*W+m; if(mask[o]&mask[o+1]&mask[o+W]&mask[o+W+1]){ const e=a-m,h=b-n,z1=z[o],z2=z[o+1],z3=z[o+W],z4=z[o+W+1]; if(Math.max(z1,z2,z3,z4)-Math.min(z1,z2,z3,z4)<.02*zp)zp=(z1*(1-e)+z2*e)*(1-h)+(z3*(1-e)+z4*e)*h; }
        const s=(zp-Z)*c; if(s<-back)continue; let wt=c*c/(Z*Z); let d=s; if(s>front){d=front;wt*=.15;} // 手前は「何も無い」と分かる。面の近くほど重くはしない
        D[q]+=d*wt; A[q]+=wt; } } } }
  for(let q=0;q<N;q++)if(A[q])D[q]/=A[q]*vx;
  return { D, A };
}

// 点在する未観測の升目を、まわりの観測から補う。1回に1升しか広がらないので、口のような大きな隙間は残る
function patch(D,A,g,minW,times) {
  const{nx,ny,nz}=g,sy=nx,sz=nx*ny,off=[]; for(let c=-1;c<2;c++)for(let b=-1;b<2;b++)for(let a=-1;a<2;a++)if(a||b||c)off.push(c*sz+b*sy+a);
  for(let t=0;t<times;t++){ const at=[],val=[]; for(let k=1;k<nz-1;k++)for(let j=1;j<ny-1;j++)for(let i=1,q=k*sz+j*sy+1;i<nx-1;i++,q++){ if(A[q]>=minW||(A[q-1]<minW&&A[q+1]<minW&&A[q-sy]<minW&&A[q+sy]<minW))continue; let n=0,s=0,neg=0; for(const o of off)if(A[q+o]>=minW){n++;s+=D[q+o];if(D[q+o]<0)neg++;} if(n>=9&&neg){at.push(q);val.push(s/n);} } if(!at.length)break; at.forEach((q,i)=>{D[q]=val[i];A[q]=1;}); }
}
// 距離をまわりとならし、面と面の間にできる微小な筒や泡を消す
function calmD(D,A,g,minW,times) {
  const{nx,ny,nz}=g,o=[1,-1,nx,-nx,nx*ny,-nx*ny]; for(let t=0;t<times;t++){ const S=D.slice(); for(let k=1;k<nz-1;k++)for(let j=1;j<ny-1;j++)for(let i=1,q=k*nx*ny+j*nx+1;i<nx-1;i++,q++){ if(A[q]<minW)continue; let n=0,s=0; for(const d of o)if(A[q+d]>=minW){s+=S[q+d];n++;} if(n)D[q]=S[q]*.4+s/n*.6; } }
}

/* ---------- 面の抽出 (Surface Nets) ---------- */
function extract(D,A,g,minW) {
  const{lo,vx,nx,ny,nz}=g, sx=1,sy=nx,sz=nx*ny, id=new Int32Array(nx*ny*nz).fill(-1), P=[], F=[], co=[0,1,nx,nx+1,sz,sz+1,sz+nx,sz+nx+1];
  const E=[[0,1],[2,3],[4,5],[6,7],[0,2],[1,3],[4,6],[5,7],[0,4],[1,5],[2,6],[3,7]];
  for(let k=0;k<nz-1;k++)for(let j=0;j<ny-1;j++)for(let i=0,q=k*sz+j*nx;i<nx-1;i++,q++){ let m=0,ok=true; for(let c=0;c<8;c++){ const p=q+co[c]; if(A[p]<minW){ok=false;break;} if(D[p]<0)m|=1<<c; } if(!ok||m===0||m===255)continue;
    let x=0,y=0,z=0,n=0; for(const[a,b]of E){ if((m>>a&1)===(m>>b&1))continue; const u=D[q+co[a]],v=D[q+co[b]],t=u/(u-v); x+=(a&1)+t*((b&1)-(a&1)); y+=(a>>1&1)+t*((b>>1&1)-(a>>1&1)); z+=(a>>2)+t*((b>>2)-(a>>2)); n++; }
    id[q]=P.length/3; P.push(lo[0]+(i+.5+x/n)*vx,lo[1]+(j+.5+y/n)*vx,lo[2]+(k+.5+z/n)*vx); }
  const quad=(a,b,c,d,flip)=>{ if(a<0||b<0||c<0||d<0)return; const e=(p,q)=>(P[p*3]-P[q*3])**2+(P[p*3+1]-P[q*3+1])**2+(P[p*3+2]-P[q*3+2])**2; const f=e(a,c)<=e(b,d)?[a,b,c,a,c,d]:[a,b,d,b,c,d]; if(flip)f.reverse(); F.push(...f); };
  for(let k=1;k<nz-1;k++)for(let j=1;j<ny-1;j++)for(let i=1,q=k*sz+j*nx+1;i<nx-1;i++,q++){ if(A[q]<minW)continue; const s=D[q]<0;
    if(A[q+sx]>=minW&&s!==D[q+sx]<0)quad(id[q-sy-sz],id[q-sz],id[q],id[q-sy],!s);
    if(A[q+sy]>=minW&&s!==D[q+sy]<0)quad(id[q-sx-sz],id[q-sx],id[q],id[q-sz],!s);
    if(A[q+sz]>=minW&&s!==D[q+sz]<0)quad(id[q-sx-sy],id[q-sy],id[q],id[q-sx],!s); }
  return { P:Float32Array.from(P), F:Uint32Array.from(F) };
}

/* ---------- 掃除 ---------- */
function compact(P,F) { const m=new Int32Array(P.length/3).fill(-1),Q=[]; const G=F.map(a=>{ if(m[a]<0){m[a]=Q.length/3;Q.push(P[a*3],P[a*3+1],P[a*3+2]);} return m[a]; }); return{P:Float32Array.from(Q),F:G}; }
function dropSmall(P,F,rel) { // 浮いた小片を除く
  const n=P.length/3,p=new Int32Array(n).map((_,i)=>i),find=a=>{ while(p[a]!==a){p[a]=p[p[a]];a=p[a];} return a; };
  for(let i=0;i<F.length;i+=3){ const a=find(F[i]); p[find(F[i+1])]=a; p[find(F[i+2])]=a; }
  const c=new Uint32Array(n); let mx=0; for(let i=0;i<F.length;i+=3){ const r=find(F[i]); if(++c[r]>mx)mx=c[r]; }
  const lim=Math.max(60,mx*rel),G=[]; for(let i=0;i<F.length;i+=3)if(c[find(F[i])]>=lim)G.push(F[i],F[i+1],F[i+2]); return compact(P,Uint32Array.from(G));
}
const ekey=(a,b)=>a<b?a*4294967296+b:b*4294967296+a;
function borders(F) { // 片側にしか面が無い辺。向き付きで返す
  const m=new Map(); for(let i=0;i<F.length;i+=3)for(let k=0;k<3;k++){ const e=ekey(F[i+k],F[i+(k+1)%3]); m.set(e,(m.get(e)||0)+1); }
  const nx=new Map(); for(let i=0;i<F.length;i+=3)for(let k=0;k<3;k++){ const a=F[i+k],b=F[i+(k+1)%3]; if(m.get(ekey(a,b))===1)nx.has(a)?nx.set(a,-1):nx.set(a,b); } return nx;
}
function fillHoles(P,F,maxLen) { // 小さな欠けだけを埋める。周長がmaxLenを超える穴は、開いた口かもしれないので残す
  const nx=borders(F),seen=new Set(),G=[],Q=Array.from(P); let n=0;
  for(const s of nx.keys()){ if(seen.has(s))continue; const L=[]; let a=s,len=0,ok=true; while(true){ const b=nx.get(a); if(b===undefined||b<0||seen.has(a)){ok=false;break;} seen.add(a); L.push(a); len+=Math.hypot(P[a*3]-P[b*3],P[a*3+1]-P[b*3+1],P[a*3+2]-P[b*3+2]); a=b; if(a===s)break; if(L.length>400){ok=false;break;} }
    if(!ok||L.length<3||len>maxLen)continue; n++; if(L.length===3){G.push(L[1],L[0],L[2]);continue;}
    const c=[0,0,0]; for(const v of L)for(let k=0;k<3;k++)c[k]+=P[v*3+k]/L.length; const m=Q.length/3; Q.push(...c); L.forEach((v,i)=>G.push(L[(i+1)%L.length],v,m)); }
  const O=new Uint32Array(F.length+G.length); O.set(F); O.set(G,F.length); return{P:Float32Array.from(Q),F:O,n};
}
function neighbors(n,F) { // 頂点の隣(CSR)。重複を含む
  const c=new Uint32Array(n+1); for(let i=0;i<F.length;i++)c[F[i]+1]+=2; for(let i=0;i<n;i++)c[i+1]+=c[i]; const o=c.slice(),a=new Uint32Array(F.length*2);
  for(let i=0;i<F.length;i+=3)for(let k=0;k<3;k++){ const v=F[i+k]; a[o[v]++]=F[i+(k+1)%3]; a[o[v]++]=F[i+(k+2)%3]; } return{c,a};
}
function smooth(P,F,it) { // Taubin法。縮まない平滑化
  const n=P.length/3,{c,a}=neighbors(n,F),bd=new Uint8Array(n); for(const[u,v]of borders(F)){bd[u]=1;if(v>=0)bd[v]=1;} let A=P,B=new Float32Array(P.length);
  for(let s=0;s<it*2;s++){ const l=s&1?-.53:.5; for(let i=0;i<n;i++){ const m=c[i+1]-c[i]; if(!m||bd[i]){B[i*3]=A[i*3];B[i*3+1]=A[i*3+1];B[i*3+2]=A[i*3+2];continue;} let x=0,y=0,z=0; for(let k=c[i];k<c[i+1];k++){ const j=a[k]*3; x+=A[j];y+=A[j+1];z+=A[j+2]; } B[i*3]=A[i*3]+l*(x/m-A[i*3]); B[i*3+1]=A[i*3+1]+l*(y/m-A[i*3+1]); B[i*3+2]=A[i*3+2]+l*(z/m-A[i*3+2]); } [A,B]=[B,A]; }
  return A;
}
function normals(P,F) { const N=new Float32Array(P.length); for(let i=0;i<F.length;i+=3){ const a=F[i]*3,b=F[i+1]*3,c=F[i+2]*3,ux=P[b]-P[a],uy=P[b+1]-P[a+1],uz=P[b+2]-P[a+2],vx=P[c]-P[a],vy=P[c+1]-P[a+1],vz=P[c+2]-P[a+2],x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx; for(const q of[a,b,c]){N[q]+=x;N[q+1]+=y;N[q+2]+=z;} } for(let i=0;i<N.length;i+=3){ const l=Math.hypot(N[i],N[i+1],N[i+2])||1; N[i]/=l;N[i+1]/=l;N[i+2]/=l; } return N; }

/* ---------- 簡略化 (二次誤差による辺の縮約) ---------- */
function simplify(P0,F0,target) {
  const n=P0.length/3,P=Float64Array.from(P0),Q=new Float64Array(n*10); let F=Uint32Array.from(F0);
  const cr=(a,b,c)=>{ const ux=P[b*3]-P[a*3],uy=P[b*3+1]-P[a*3+1],uz=P[b*3+2]-P[a*3+2],vx=P[c*3]-P[a*3],vy=P[c*3+1]-P[a*3+1],vz=P[c*3+2]-P[a*3+2]; return[uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx]; };
  const add=(v,a,b,c,d,w)=>{ const o=v*10; Q[o]+=w*a*a;Q[o+1]+=w*a*b;Q[o+2]+=w*a*c;Q[o+3]+=w*a*d;Q[o+4]+=w*b*b;Q[o+5]+=w*b*c;Q[o+6]+=w*b*d;Q[o+7]+=w*c*c;Q[o+8]+=w*c*d;Q[o+9]+=w*d*d; };
  for(let i=0;i<F.length;i+=3){ const m=cr(F[i],F[i+1],F[i+2]),l=Math.hypot(...m)||1e-30,[a,b,c]=m.map(v=>v/l),q=F[i]*3,d=-(a*P[q]+b*P[q+1]+c*P[q+2]); for(let k=0;k<3;k++)add(F[i+k],a,b,c,d,l); }
  const err=(u,v,x,y,z)=>{ const a=u*10,b=v*10,q=k=>Q[a+k]+Q[b+k]; return q(0)*x*x+2*q(1)*x*y+2*q(2)*x*z+2*q(3)*x+q(4)*y*y+2*q(5)*y*z+2*q(6)*y+q(7)*z*z+2*q(8)*z+q(9); };
  const best=(u,v)=>{ const o=u*10,p=v*10,q=k=>Q[o+k]+Q[p+k],a=q(0),b=q(1),c=q(2),e=q(4),f=q(5),h=q(7),A=e*h-f*f,B=c*f-b*h,C=b*f-c*e,D=a*A+b*B+c*C,t=a+e+h; const L=Math.hypot(P[u*3]-P[v*3],P[u*3+1]-P[v*3+1],P[u*3+2]-P[v*3+2]); const cand=[];
    if(D>1e-4*t*t*t){ const r=-q(3),s=-q(6),w=-q(8),x=(A*r+B*s+C*w)/D,y=(B*r+(a*h-c*c)*s+(b*c-a*f)*w)/D,z=(C*r+(b*c-a*f)*s+(a*e-b*b)*w)/D; if(Math.hypot(x-P[u*3],y-P[u*3+1],z-P[u*3+2])<2*L)cand.push([x,y,z]); }
    const U=[P[u*3],P[u*3+1],P[u*3+2]],V=[P[v*3],P[v*3+1],P[v*3+2]]; cand.push(U,V,U.map((q,i)=>(q+V[i])/2)); let m=null,me=1e99; for(const X of cand){ const e2=err(u,v,...X); if(e2<me){me=e2;m=X;} } return[Math.max(0,me)+1e-9*t*L*L,m]; }; // 平らな所では短い辺から縮める
  for(let pass=0;pass<40&&F.length/3>target;pass++){ // 1巡ごとに誤差の小さい辺から、互いに隣り合わないものを縮約する
    const bd=new Uint8Array(n); for(const[a,b]of borders(F)){bd[a]=1;if(b>=0)bd[b]=1;} const st=new Uint32Array(n+1); for(const v of F)st[v+1]++; for(let i=0;i<n;i++)st[i+1]+=st[i]; const o=st.slice(),inc=new Uint32Array(F.length); for(let i=0;i<F.length;i++)inc[o[F[i]]++]=i/3|0;
    const eu=[],ev=[],ec=[],ex=[]; for(let i=0;i<F.length;i+=3)for(let k=0;k<3;k++){ const a=F[i+k],b=F[i+(k+1)%3]; if(a<b&&!bd[a]&&!bd[b]){ const[c,x]=best(a,b); eu.push(a);ev.push(b);ec.push(c);ex.push(x); } }
    const ord=Uint32Array.from(ec,(_,i)=>i).sort((a,b)=>ec[a]-ec[b]),lock=new Uint8Array(n),dead=new Uint8Array(F.length/3); let left=F.length/3,done=0; const cap=Math.max(200,ord.length*.35|0);
    for(let r=0;r<cap&&left>target;r++){ const e=ord[r],u=eu[e],v=ev[e],x=ex[e]; if(lock[u]||lock[v])continue;
      const ru=new Set(),rv=new Set(); for(let k=st[u];k<st[u+1];k++)for(let j=0;j<3;j++)ru.add(F[inc[k]*3+j]); for(let k=st[v];k<st[v+1];k++)for(let j=0;j<3;j++)rv.add(F[inc[k]*3+j]); let com=0,free=true; for(const w of ru){ if(rv.has(w))com++; if(lock[w])free=false; } for(const w of rv)if(lock[w])free=false; if(!free||com!==4)continue; // 共有する隣が2つでない辺を縮めると形が壊れる
      let ok=true; for(const s of[u,v])for(let k=st[s];k<st[s+1]&&ok;k++){ const f=inc[k]*3,t=[F[f],F[f+1],F[f+2]]; if(t.includes(u)&&t.includes(v))continue; const n0=cr(...t),sv=[P[s*3],P[s*3+1],P[s*3+2]]; P[s*3]=x[0];P[s*3+1]=x[1];P[s*3+2]=x[2]; const n1=cr(...t); P[s*3]=sv[0];P[s*3+1]=sv[1];P[s*3+2]=sv[2]; const l0=Math.hypot(...n0),l1=Math.hypot(...n1); if(n0[0]*n1[0]+n0[1]*n1[1]+n0[2]*n1[2]<.35*l0*l1||l1<1e-14)ok=false; } if(!ok)continue;
      P[u*3]=x[0];P[u*3+1]=x[1];P[u*3+2]=x[2]; for(let k=0;k<10;k++)Q[u*10+k]+=Q[v*10+k]; for(let k=st[v];k<st[v+1];k++){ const f=inc[k]; let has=false; for(let j=0;j<3;j++)if(F[f*3+j]===u)has=true; if(has){dead[f]=1;left--;}else for(let j=0;j<3;j++)if(F[f*3+j]===v)F[f*3+j]=u; } for(const w of ru)lock[w]=1; for(const w of rv)lock[w]=1; done++; }
    const G=new Uint32Array(left*3); let m=0; for(let f=0;f<dead.length;f++)if(!dead[f]){G[m++]=F[f*3];G[m++]=F[f*3+1];G[m++]=F[f*3+2];} F=G; if(done<20)break; }
  return compact(P,F);
}

/* ---------- 写真の割り当て ---------- */
function zbuffer(P,F,c,s) { // メッシュを写真の位置から描いた深度。隠れた面を見分ける
  const W=Math.ceil(c.w*s),H=Math.ceil(c.h*s),f=c.f*s,R=c.R,t=c.t,n=P.length/3,U=new Float32Array(n),V=new Float32Array(n),I=new Float32Array(n),B=new Float32Array(W*H);
  for(let i=0;i<n;i++){ const x=P[i*3],y=P[i*3+1],z=P[i*3+2],Z=R[6]*x+R[7]*y+R[8]*z+t[2]; I[i]=Z>.02?1/Z:0; U[i]=f*(R[0]*x+R[1]*y+R[2]*z+t[0])/Z+W/2; V[i]=f*(R[3]*x+R[4]*y+R[5]*z+t[1])/Z+H/2; }
  for(let i=0;i<F.length;i+=3){ const a=F[i],b=F[i+1],d=F[i+2]; if(!I[a]||!I[b]||!I[d])continue; const D=(U[b]-U[a])*(V[d]-V[a])-(V[b]-V[a])*(U[d]-U[a]); if(Math.abs(D)<1e-9)continue; const x0=Math.max(0,Math.floor(Math.min(U[a],U[b],U[d]))),x1=Math.min(W-1,Math.ceil(Math.max(U[a],U[b],U[d]))),y0=Math.max(0,Math.floor(Math.min(V[a],V[b],V[d]))),y1=Math.min(H-1,Math.ceil(Math.max(V[a],V[b],V[d])));
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){ const p=x+.5-U[a],q=y+.5-V[a],g=(p*(V[d]-V[a])-q*(U[d]-U[a]))/D,h=(q*(U[b]-U[a])-p*(V[b]-V[a]))/D; if(g<0||h<0||g+h>1)continue; const w=I[a]+g*(I[b]-I[a])+h*(I[d]-I[a]); if(w>B[y*W+x])B[y*W+x]=w; } }
  return{W,H,B,U,V,I,s};
}
function faceAdj(F) { const m=new Map(),A=new Int32Array(F.length).fill(-1); for(let i=0;i<F.length;i++){ const f=i-i%3,e=ekey(F[i],F[f+(i+1-f)%3]),o=m.get(e); if(o===undefined)m.set(e,i); else{A[i]=o/3|0;A[o]=i/3|0;} } return A; }
// cams:[{id,w,h,f,R,t,sharp}] 写真ごとの見え方の良さを面×写真で返す
function choose(P,F,cams,eps) {
  const nf=F.length/3,nc=cams.length,sc=new Float32Array(nf*nc),N=P.length/3,vis=new Uint8Array(N*nc),zs=cams.map(c=>zbuffer(P,F,c,Math.min(1,480/Math.max(c.w,c.h))));
  const area=new Float32Array(nf),nr=new Float32Array(nf*3); for(let i=0;i<nf;i++){ const a=F[i*3]*3,b=F[i*3+1]*3,c=F[i*3+2]*3,ux=P[b]-P[a],uy=P[b+1]-P[a+1],uz=P[b+2]-P[a+2],vx=P[c]-P[a],vy=P[c+1]-P[a+1],vz=P[c+2]-P[a+2],x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx,l=Math.hypot(x,y,z)||1e-30; area[i]=l/2; nr[i*3]=x/l;nr[i*3+1]=y/l;nr[i*3+2]=z/l; }
  cams.forEach((c,k)=>{ const z=zs[k],o=mtv(c.R,-c.t[0],-c.t[1],-c.t[2]); for(let i=0;i<N;i++){ const x=z.U[i],y=z.V[i],w=z.I[i]; if(!w||x<2||y<2||x>=z.W-2||y>=z.H-2)continue; let m=9,M=0; for(let q=-1;q<2;q++)for(let p=-1;p<2;p++){ const b=z.B[(y+q|0)*z.W+(x+p|0)]; m=Math.min(m,b); M=Math.max(M,b); } if(m===0||1/w<1/m+eps*2)vis[i*nc+k]=M&&1/w>1/M+eps*4?1:2; } // 1=手前の物の縁に接していて色が混ざる 2=よく見える
    for(let i=0;i<nf;i++){ const a=F[i*3],b=F[i*3+1],d=F[i*3+2]; if(!vis[a*nc+k]||!vis[b*nc+k]||!vis[d*nc+k])continue; const x=(P[a*3]+P[b*3]+P[d*3])/3,y=(P[a*3+1]+P[b*3+1]+P[d*3+1])/3,q=(P[a*3+2]+P[b*3+2]+P[d*3+2])/3,L=Math.hypot(o[0]-x,o[1]-y,o[2]-q),cs=((o[0]-x)*nr[i*3]+(o[1]-y)*nr[i*3+1]+(o[2]-q)*nr[i*3+2])/L; if(cs<.12)continue;
      const u=(z.U[a]+z.U[b]+z.U[d])/3|0,v=(z.V[a]+z.V[b]+z.V[d])/3|0,w=(z.I[a]+z.I[b]+z.I[d])/3; if(1/w>1/(z.B[v*z.W+u]||w)+eps)continue; const e=Math.max(Math.abs(u/z.W-.5),Math.abs(v/z.H-.5))*2; sc[i*nc+k]=cs*(c.f/L)**2*(c.sharp||1)*(e>.85?(1-e)/.15*.8+.2:1)*(vis[a*nc+k]+vis[b*nc+k]+vis[d*nc+k]<6?.03:1); } });
  // 最良の写真を1とし、隣の面と同じ写真を選ぶほど得にする
  const lab=new Int16Array(nf).fill(-1),A=faceAdj(F); for(let i=0;i<nf;i++){ let m=0; for(let k=0;k<nc;k++)if(sc[i*nc+k]>m){m=sc[i*nc+k];lab[i]=k;} if(m)for(let k=0;k<nc;k++)sc[i*nc+k]/=m; }
  for(let it=0;it<24;it++){ let ch=0; for(let i=0;i<nf;i++){ if(lab[i]<0)continue; let bk=lab[i],bv=-1; for(let k=0;k<nc;k++){ const s=sc[i*nc+k]; if(!s)continue; let v=s; for(let j=0;j<3;j++){ const q=A[i*3+j]; if(q>=0&&lab[q]===k)v+=.42; } if(v>bv+(k===lab[i]?-1e-6:1e-6)){bv=v;bk=k;} } if(bk!==lab[i]){lab[i]=bk;ch++;} } if(ch<nf*.0005)break; }
  // 小さな切れ端は、まとめて隣の写真へ移す
  for(let it=0;it<3;it++){ const{comp,n,size}=charts(lab,A),wish=new Map(); for(let i=0;i<nf;i++){ const c=comp[i]; if(lab[i]<0||size[c]>=24)continue; for(let j=0;j<3;j++){ const q=A[i*3+j]; if(q>=0&&comp[q]!==c&&lab[q]>=0&&size[comp[q]]>size[c]){ const m=wish.get(c)||wish.set(c,new Map()).get(c); m.set(lab[q],(m.get(lab[q])||0)+1); } } }
    const mem=new Map(); for(let i=0;i<nf;i++)if(wish.has(comp[i]))(mem.get(comp[i])||mem.set(comp[i],[]).get(comp[i])).push(i); let ch=0; for(const[c,m]of wish)for(const[k]of[...m].sort((a,b)=>b[1]-a[1]))if(mem.get(c).every(i=>sc[i*nc+k]>.15)){ mem.get(c).forEach(i=>lab[i]=k); ch++; break; } if(!ch)break; }
  return{lab,A,zs,vis,area};
}
function charts(lab,A) { const n=lab.length,comp=new Int32Array(n).fill(-1),size=[]; let c=0; const st=[]; for(let i=0;i<n;i++){ if(comp[i]>=0)continue; comp[i]=c; st.push(i); let s=0; while(st.length){ const f=st.pop(); s++; for(let j=0;j<3;j++){ const q=A[f*3+j]; if(q>=0&&comp[q]<0&&lab[q]===lab[f]){comp[q]=c;st.push(q);} } } size.push(s); c++; } return{comp,n:c,size}; }

/* ---------- テクスチャ ---------- */
const warpUV=(c,x,y)=>{ const a=(x-c.w/2)/c.f,b=(y-c.h/2)/c.f,r=a*a+b*b,d=1+c.k1*r+c.k2*r*r; return[a*d*c.f+c.w/2-.5,b*d*c.f+c.h/2-.5]; }; // 歪みを除いた座標 → 元の写真
function pix(im,x,y,o) { const W=im.w,H=im.h,d=im.rgba; x=x<0?0:x>W-1.001?W-1.001:x; y=y<0?0:y>H-1.001?H-1.001:y; const i=x|0,j=y|0,p=x-i,q=y-j,k=(j*W+i)*4,a=(1-p)*(1-q),b=p*(1-q),c=(1-p)*q,e=p*q,l=k+W*4; o[0]=d[k]*a+d[k+4]*b+d[l]*c+d[l+4]*e; o[1]=d[k+1]*a+d[k+5]*b+d[l+1]*c+d[l+5]*e; o[2]=d[k+2]*a+d[k+6]*b+d[l+2]*c+d[l+6]*e; }
function texture(P,F,cams,imgs,eps,maxSize) {
  const nc=cams.length,nf=F.length/3,N=P.length/3,{lab,A,zs,vis}=choose(P,F,cams,eps),{comp,n:cn,size}=charts(lab,A),tmp=[0,0,0];
  const uvIn=(v,k)=>{ const z=zs[k]; return[z.U[v]/z.s,z.V[v]/z.s]; }, colAt=(v,k)=>{ const[x,y]=uvIn(v,k),[a,b]=warpUV(cams[k],x,y); const o=[0,0,0]; for(const[p,q]of[[0,0],[2,0],[-2,0],[0,2],[0,-2]]){ pix(imgs[k],a+p,b+q,tmp); o[0]+=tmp[0]/5;o[1]+=tmp[1]/5;o[2]+=tmp[2]/5; } return o; };
  // 写真ごとの明るさと色の差（自動露出）をそろえる
  const gain=Array.from({length:nc},()=>[1,1,1]); { const obs=[],st=Math.max(1,N/6000|0); for(let i=0;i<N;i+=st){ const o=[]; for(let k=0;k<nc;k++)if(vis[i*nc+k]===2){ const c=colAt(i,k); if(Math.min(...c)>12&&Math.max(...c)<244)o.push([k,c.map(Math.log)]); } if(o.length>1)obs.push(o); }
    const L=Array.from({length:nc},()=>[0,0,0]); if(obs.length>50)for(let it=0;it<20;it++){ const s=Array.from({length:nc},()=>[0,0,0,0]); for(const o of obs)for(let c=0;c<3;c++){ let m=0; for(const[k,q]of o)m+=q[c]+L[k][c]; m/=o.length; for(const[k,q]of o){ const d=m-q[c]; s[k][c]+=Math.max(-.7,Math.min(.7,d)); if(!c)s[k][3]++; } } for(let k=0;k<nc;k++)if(s[k][3]>10)for(let c=0;c<3;c++)L[k][c]=s[k][c]/s[k][3]; for(let c=0;c<3;c++){ const m=L.reduce((a,q)=>a+q[c],0)/nc; L.forEach(q=>q[c]-=m); } } L.forEach((q,k)=>gain[k]=q.map(Math.exp)); }
  // 切り出す四角を決め、棚に詰める
  const R=Array.from({length:cn},()=>[1e9,1e9,-1e9,-1e9]),lb=new Int16Array(cn); for(let i=0;i<nf;i++){ const c=comp[i],k=lab[i]; lb[c]=k; if(k<0)continue; for(let j=0;j<3;j++){ const[x,y]=uvIn(F[i*3+j],k),r=R[c]; r[0]=Math.min(r[0],x);r[1]=Math.min(r[1],y);r[2]=Math.max(r[2],x);r[3]=Math.max(r[3],y); } }
  let S=1,W=0,H=0,pos; const ord=[...Array(cn).keys()].sort((a,b)=>(R[b][3]-R[b][1])-(R[a][3]-R[a][1])),pad=2;
  for(let tr=0;tr<40;tr++,S*=.93){ let tot=0,mw=0; const sz=R.map((r,c)=>{ const w=lb[c]<0?6:Math.ceil((r[2]-r[0])*S)+2*pad+1,h=lb[c]<0?6:Math.ceil((r[3]-r[1])*S)+2*pad+1; tot+=w*h; mw=Math.max(mw,w); return[w,h]; }); W=512; while(W<maxSize&&(W*W<tot*1.08||W<mw))W*=2; if(W<mw)continue; let x=0,y=0,h=0; pos=[]; for(const c of ord){ const[w,q]=sz[c]; if(x+w>W){x=0;y+=h;h=0;} pos[c]=[x,y,w,q]; x+=w; h=Math.max(h,q); } if(y+h<=maxSize){ H=256; while(H<y+h)H*=2; if(H<=maxSize)break; } }
  // 頂点を切れ端ごとに分ける
  const map=new Map(),op=[],uv=[],src=[],ch=[],idx=new Uint32Array(F.length); for(let i=0;i<nf;i++)for(let j=0;j<3;j++){ const v=F[i*3+j],c=comp[i],key=c*4194304+v; let m=map.get(key); if(m===undefined){ m=src.length; map.set(key,m); src.push(v); ch.push(c); op.push(P[v*3],P[v*3+1],P[v*3+2]); const p=pos[c]; if(lb[c]<0)uv.push(p[0]+3,p[1]+3); else{ const[x,y]=uvIn(v,lb[c]); uv.push((x-R[c][0])*S+p[0]+pad,(y-R[c][1])*S+p[1]+pad); } } idx[i*3+j]=m; }
  // 継ぎ目の色の差を、切れ端の中でなだらかに分ける
  const M=src.length,off=new Float32Array(M*3),fix=new Uint8Array(M),own=new Float32Array(M*3),by=Array.from({length:N},()=>null); for(let m=0;m<M;m++){ const k=lb[ch[m]]; if(k<0)continue; const c=colAt(src[m],k); for(let q=0;q<3;q++)own[m*3+q]=c[q]*gain[k][q]; (by[src[m]]=by[src[m]]||[]).push(m); }
  for(const l of by)if(l&&l.length>1){ for(let q=0;q<3;q++){ let s=0; for(const m of l)s+=own[m*3+q]; s/=l.length; for(const m of l)off[m*3+q]=Math.max(-40,Math.min(40,s-own[m*3+q])); } for(const m of l)fix[m]=1; }
  { const{c,a}=neighbors(M,idx); for(let it=0;it<80;it++)for(let m=0;m<M;m++){ if(fix[m])continue; const n=c[m+1]-c[m]; if(!n)continue; for(let q=0;q<3;q++){ let s=0; for(let e=c[m];e<c[m+1];e++)s+=off[a[e]*3+q]; off[m*3+q]=s/n*.995; } } }
  // 貼り付け。四角全体を写し取るので、境目の外側にも写真の続きが入る
  const tex=new Uint8ClampedArray(W*H*4).fill(255),O=[0,0,0]; for(let c=0;c<cn;c++){ const k=lb[c],[x0,y0,w,h]=pos[c]; if(k<0)continue; const g=gain[k]; for(let y=0;y<h;y++)for(let x=0;x<w;x++){ const[a,b]=warpUV(cams[k],(x+.5-pad)/S+R[c][0],(y+.5-pad)/S+R[c][1]); pix(imgs[k],a,b,O); const o=((y0+y)*W+x0+x)*4; tex[o]=O[0]*g[0];tex[o+1]=O[1]*g[1];tex[o+2]=O[2]*g[2]; } }
  const base=tex.slice(); for(const grow of[1.6,0])for(let i=0;i<nf;i++){ if(lab[i]<0)continue; const a=idx[i*3],b=idx[i*3+1],c=idx[i*3+2],ax=uv[a*2],ay=uv[a*2+1],bx=uv[b*2]-ax,by2=uv[b*2+1]-ay,cx=uv[c*2]-ax,cy=uv[c*2+1]-ay,D=bx*cy-by2*cx; if(Math.abs(D)<1e-6)continue; const pr=pos[comp[i]],e=grow?-grow*Math.max(Math.hypot(bx,by2),Math.hypot(cx,cy),Math.hypot(bx-cx,by2-cy))/Math.abs(D):-1e-4;
    const x0=Math.max(pr[0],Math.floor(ax+Math.min(0,bx,cx)-grow)),x1=Math.min(pr[0]+pr[2]-1,Math.ceil(ax+Math.max(0,bx,cx)+grow)),y0=Math.max(pr[1],Math.floor(ay+Math.min(0,by2,cy)-grow)),y1=Math.min(pr[1]+pr[3]-1,Math.ceil(ay+Math.max(0,by2,cy)+grow));
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){ const p=x+.5-ax,q=y+.5-ay; let g=(p*cy-q*cx)/D,h=(q*bx-p*by2)/D; if(g<e||h<e||g+h>1-e)continue; g=Math.max(0,Math.min(1,g)); h=Math.max(0,Math.min(1-g,h)); const o=(y*W+x)*4,l=1-g-h; for(let t=0;t<3;t++)tex[o+t]=base[o+t]+off[a*3+t]*l+off[b*3+t]*g+off[c*3+t]*h; } }
  // どの写真にも写らない面は、まわりの色で塗る
  { const col=new Map(); for(let i=0;i<nf;i++)if(lab[i]<0)for(let j=0;j<3;j++){ const l=by[F[i*3+j]]; if(l)for(const m of l){ const s=col.get(comp[i])||col.set(comp[i],[0,0,0,0]).get(comp[i]); for(let q=0;q<3;q++)s[q]+=own[m*3+q]+off[m*3+q]; s[3]++; } } for(let c=0;c<cn;c++)if(lb[c]<0){ const s=col.get(c),[x0,y0,w,h]=pos[c]; for(let y=0;y<h;y++)for(let x=0;x<w;x++){ const o=((y0+y)*W+x0+x)*4; for(let q=0;q<3;q++)tex[o+q]=s?s[q]/s[3]:120; } } }
  const UV=new Float32Array(uv.length); for(let i=0;i<uv.length;i+=2){UV[i]=uv[i]/W;UV[i+1]=uv[i+1]/H;}
  const N0=normals(P,F),nor=new Float32Array(M*3); for(let m=0;m<M;m++)for(let q=0;q<3;q++)nor[m*3+q]=N0[src[m]*3+q]; let un=0; for(const l of lab)if(l<0)un++;
  return{pos:Float32Array.from(op),nor,uv:UV,idx,tex,W,H,charts:cn,scale:S,unseen:un/nf};
}

/* ---------- まとめ ---------- */
// views: 深度 pos: 点群 cams/imgs: 元の写真 opt:{res,faces,tex,range} pool: 並列計算
async function build(views,pos,cams,imgs,opt,say,pool) {
  const box=region(pos,views,opt.range||1,opt.crop); if(!box)throw new Error('深度不足。');
  const ext=box.hi.map((v,k)=>v-box.lo[k]), foot=views.map(v=>1/v.f).sort((a,b)=>a-b)[views.length>>1], vx=Math.max(Math.max(...ext)/opt.res,foot*1.2), g={lo:box.lo,vx,nx:Math.ceil(ext[0]/vx)+1,ny:Math.ceil(ext[1]/vx)+1,nz:Math.ceil(ext[2]/vx)+1};
  say('面を作る',0,`${g.nx}×${g.ny}×${g.nz}の升目`);
  const lite=views.map(v=>({W:v.W,H:v.H,f:v.f,R:v.R,t:v.t,z:v.z,mask:v.mask,cs:prep(v)})),J=8,jobs=Array.from({length:J},(_,i)=>({kind:'tsdf',views:lite,g,k0:Math.floor(g.nz*i/J),k1:Math.floor(g.nz*(i+1)/J)})), out=await pool(jobs,k=>say('面を作る',k/J*.6,''));
  const D=new Float32Array(g.nx*g.ny*g.nz),A=new Float32Array(D.length); let o=0; for(const q of out){D.set(q.D,o);A.set(q.A,o);o+=q.D.length;}
  patch(D,A,g,.12,3); calmD(D,A,g,.12,2); let m=extract(D,A,g,.12); if(m.F.length<300)throw new Error('深度不足。'); say('面を作る',.7,''); m=dropSmall(m.P,m.F,.02); m=fillHoles(m.P,m.F,vx*14); m.P=smooth(m.P,m.F,10); const raw=m.F.length/3; say('面を作る',.8,'');
  m=simplify(m.P,m.F,opt.faces); say('写真を貼る',.1,`${(m.F.length/3).toLocaleString()}面`);
  const t=texture(m.P,m.F,cams,imgs,vx*2.5,opt.tex); return{...t,raw,box,base:region(pos,views,1,opt.crop),vx};
}
return{build,tsdf,region,prep,extract,simplify,fillHoles,smooth,dropSmall,normals,borders,texture}; })();
if(typeof module!=='undefined')module.exports=Mesh;
