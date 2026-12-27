// 映像の追跡と、加速度・GPSを使った縮尺の推定
const Sense=(()=>{
const D2R=Math.PI/180;
const mm=(A,B)=>{ const C=new Array(9); for(let i=0;i<3;i++)for(let j=0;j<3;j++)C[i*3+j]=A[i*3]*B[j]+A[i*3+1]*B[3+j]+A[i*3+2]*B[6+j]; return C; };
const T=A=>[A[0],A[3],A[6],A[1],A[4],A[7],A[2],A[5],A[8]], mv=(R,X)=>[R[0]*X[0]+R[1]*X[1]+R[2]*X[2],R[3]*X[0]+R[4]*X[1]+R[5]*X[2],R[6]*X[0]+R[7]*X[1]+R[8]*X[2]];
const exp=w=>{ const t=Math.hypot(...w); if(t<1e-12)return[1,-w[2],w[1],w[2],1,-w[0],-w[1],w[0],1]; const[x,y,z]=w.map(v=>v/t),c=Math.cos(t),s=Math.sin(t),v=1-c; return[c+x*x*v,x*y*v-z*s,x*z*v+y*s,y*x*v+z*s,c+y*y*v,y*z*v-x*s,z*x*v-y*s,z*y*v+x*s,c+z*z*v]; };
const log=R=>{ const c=Math.max(-1,Math.min(1,(R[0]+R[4]+R[8]-1)/2)),t=Math.acos(c),k=t<1e-6?.5:t/(2*Math.sin(t)); return[(R[7]-R[5])*k,(R[2]-R[6])*k,(R[3]-R[1])*k]; };
// 端末の軸(右,上,手前) → 背面カメラの軸(右,下,奥)。thは画面の向き(度)
const toCam=(th,d)=>{ const c=Math.cos(th*D2R),s=Math.sin(th*D2R); return[c*d[0]-s*d[1],-(s*d[0]+c*d[1]),-d[2]]; };

/* 区間 [a,b] のIMUを積分する。a,wはカメラ軸 */
function lerpIdx(imu,t){ let l=0,h=imu.length-1; while(l<h-1){ const m=(l+h)>>1; if(imu[m].t<=t)l=m; else h=m; } return l; }
function integrate(imu,a,b,th,bw){ let R=[1,0,0,0,1,0,0,0,1]; const al=[0,0,0],be=[0,0,0],A=new Array(9).fill(0),B=new Array(9).fill(0); let i=lerpIdx(imu,a),t=a;
  while(t<b-1e-9){ while(i<imu.length-2&&imu[i+1].t<=t+1e-9)i++; const n=Math.min(b,imu[i+1].t>t?imu[i+1].t:b),dt=n-t,p=imu[i],q=imu[i+1],k=Math.max(0,Math.min(1,((t+n)/2-p.t)/((q.t-p.t)||1))),mix=(u,v)=>u.map((x,j)=>x+(v[j]-x)*k);
    const w=toCam(th,mix(p.w,q.w)).map((v,j)=>(v*D2R-bw[j])*dt),f=toCam(th,mix(p.a,q.a)),M=mm(R,exp(w.map(v=>v/2))),g=mv(M,f);
    for(let j=0;j<3;j++){ al[j]+=be[j]*dt+g[j]*dt*dt/2; be[j]+=g[j]*dt; } for(let j=0;j<9;j++){ A[j]+=B[j]*dt+M[j]*dt*dt/2; B[j]+=M[j]*dt; } R=mm(R,exp(w)); t=n; }
  return{R,al,be,A,B}; }
function chol(A,b,n){ const L=A.slice(); for(let j=0;j<n;j++){ let d=L[j*n+j]; for(let k=0;k<j;k++)d-=L[j*n+k]**2; if(!(d>0))return null; d=Math.sqrt(d); L[j*n+j]=d; for(let i=j+1;i<n;i++){ let s=L[i*n+j]; for(let k=0;k<j;k++)s-=L[i*n+k]*L[j*n+k]; L[i*n+j]=s/d; } }
  return y=>{ const x=Float64Array.from(y); for(let i=0;i<n;i++){ for(let k=0;k<i;k++)x[i]-=L[i*n+k]*x[k]; x[i]/=L[i*n+i]; } for(let i=n-1;i>=0;i--){ for(let k=i+1;k<n;k++)x[i]-=L[k*n+i]*x[k]; x[i]/=L[i*n+i]; } return x; }; }

/* 映像から求めた撮影位置(縮尺なし)の動きと加速度を突き合わせ、模型の1が何mかを求める
   cams:[{t,R(世界→カメラ),c(位置)}] 時刻順, imu:[{t,a:[m/s2 重力込み],w:[度/s]}] */
function scaleImu(cams,imu){
  if(cams.length<5||imu.length<50)return{why:'撮影位置か加速度の記録が足りない'};
  const iv=cams.slice(1).map((c,i)=>({a:cams[i],b:c,V:mm(cams[i].R,T(c.R))})).filter(q=>q.b.t-q.a.t<4&&q.a.t-.2>imu[0].t&&q.b.t+.2<imu[imu.length-1].t);
  if(iv.length<4)return{why:'加速度の記録が撮影の区間を覆っていない'};
  // 画面の向きと、映像とセンサーの時刻差を、回転の一致から決める
  const bias=[0,0,0]; const err=(th,td,bw)=>{ let e=0,n=0; const m=[0,0,0]; for(const q of iv){ const I=integrate(imu,q.a.t+td,q.b.t+td,th,bw),r=log(mm(T(I.R),q.V)),dt=q.b.t-q.a.t; e+=r[0]**2+r[1]**2+r[2]**2; n++; r.forEach((v,j)=>m[j]-=v/dt/iv.length); } return{e:Math.sqrt(e/n)/D2R,m}; };
  let best={e:1e9}; for(const th of[0,90,180,270])for(let td=-.2;td<=.2001;td+=.04){ const r=err(th,td,bias); if(r.e<best.e)best={e:r.e,th,td,m:r.m}; }
  for(let p=0,st=.02;p<4;p++,st/=2){ const bw=best.m&&p?bias.slice():best.m.map(v=>v*.9); bw.forEach((v,j)=>bias[j]=v); let c={e:1e9}; for(const td of[best.td-st,best.td,best.td+st]){ const r=err(best.th,td,bias); if(r.e<c.e)c={e:r.e,td,m:r.m}; } best={...best,e:c.e,td:c.td,m:c.m}; c.m.forEach((v,j)=>bias[j]+=v*.9); }
  if(best.e>4)return{why:`角速度と映像の回転が合わない（差${best.e.toFixed(1)}度）`,rot:best.e};
  const N=cams.length,n=10+3*N,id=new Map(cams.map((c,i)=>[c,i])),rows=[];
  for(const q of iv){ const k=id.get(q.a),l=id.get(q.b),dt=q.b.t-q.a.t,Ra=T(q.a.R),Rb=T(q.b.R),I=integrate(imu,q.a.t+best.td,q.b.t+best.td,best.th,bias),al=mv(Ra,I.al),be=mv(Ra,I.be),A=mm(Ra,I.A),B=mm(Ra,I.B);
    for(let j=0;j<3;j++){ const r=[[0,q.b.c[j]-q.a.c[j]],[1+j,-dt*dt/2],[10+3*k+j,-dt]],s=[[1+j,-dt],[10+3*l+j,1],[10+3*k+j,-1]]; for(let m=0;m<3;m++){ r.push([4+m,A[j*3+m]],[7+m,Rb[j*3+m]-Ra[j*3+m]]); s.push([4+m,B[j*3+m]]); } rows.push([r,al[j],1/.008],[s,be[j],1/.03]); } }
  let x=null,rel=1,H=null; for(let it=0;it<4;it++){ const M=new Float64Array(n*n),y=new Float64Array(n),R=rows.slice(); for(let m=0;m<3;m++)R.push([[[4+m,1]],0,1/.1],[[[7+m,1]],0,1/.05]);
    if(x){ const g=[x[1],x[2],x[3]],G=Math.hypot(...g); R.push([g.map((v,m)=>[1+m,v/G]),9.81,1/.05]); }
    for(const[r,b,w]of R)for(const[i,v]of r){ y[i]+=w*w*v*b; for(const[j,u]of r)M[i*n+j]+=w*w*v*u; } for(let i=0;i<n;i++)M[i*n+i]+=1e-9; H=chol(M,y,n); if(!H)return{why:'縮尺の方程式を解けない'}; x=H(y);
    if(!it&&Math.abs(Math.hypot(x[1],x[2],x[3])-9.81)>2.5)return{why:'重力の大きさが9.8 m/s²に合わない',rot:best.e};
    let c=0; for(const[r,b,w]of rows){ let s=-b; for(const[i,v]of r)s+=v*x[i]; c+=s*s*w*w; } const e=new Float64Array(n); e[0]=1; rel=Math.sqrt(H(e)[0]*Math.max(1,c/Math.max(1,rows.length-3*N-4)))/Math.abs(x[0]); }
  return{s:Math.abs(x[0]),rel,rot:best.e,td:best.td,th:best.th}; }

/* GPSの軌跡と撮影位置の軌跡を重ね、縮尺を求める */
const enu=(p,o)=>[(p.lon-o.lon)*111320*Math.cos(o.lat*D2R),(p.lat-o.lat)*110574];
function scaleGps(cams,gps){ if(gps.length<4)return{why:'GPSの測位が足りない'}; const o=gps[0],P=[],Q=[]; for(const c of cams){ let i=gps.findIndex(g=>g.t>c.t); if(i<=0)continue; const a=gps[i-1],b=gps[i]; if(b.t-a.t>5)continue; const k=(c.t-a.t)/(b.t-a.t),u=enu(a,o),v=enu(b,o); P.push([c.c[0],c.c[2]]); Q.push([u[0]+(v[0]-u[0])*k,u[1]+(v[1]-u[1])*k]); }
  if(P.length<4)return{why:'GPSの測位が足りない'}; const mean=A=>[0,1].map(j=>A.reduce((s,p)=>s+p[j],0)/A.length),mp=mean(P),mq=mean(Q); let a=0,b=0,vp=0,vq=0; P.forEach((p,i)=>{ const x=p[0]-mp[0],z=p[1]-mp[1],e=Q[i][0]-mq[0],n=Q[i][1]-mq[1]; a+=x*e-z*n; b+=x*n+z*e; vp+=x*x+z*z; vq+=e*e+n*n; }); // z軸は北と逆回りなので符号を反転
  let acc=gps.map(g=>g.acc).sort((x,y)=>x-y)[gps.length>>1]; const s=Math.hypot(a,b)/vp,ext=Math.sqrt(vq/P.length); return{s,rel:acc*.6/Math.max(ext,1e-6),ext,acc}; }

/* 追跡: 角を選び、粗→密の2段のLucas-Kanade法で追う */
const gray=(d,n)=>{ const g=new Float32Array(n); for(let i=0,j=0;i<n;i++,j+=4)g[i]=.299*d[j]+.587*d[j+1]+.114*d[j+2]; return g; };
const half=(g,w,h)=>{ const W=w>>1,H=h>>1,o=new Float32Array(W*H); for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const i=2*y*w+2*x; o[y*W+x]=(g[i]+g[i+1]+g[i+w]+g[i+w+1])/4; } return{g:o,w:W,h:H}; };
const pyr=(g,w,h)=>{ const p=[{g,w,h}]; for(let i=0;i<2;i++)p.push(half(p[i].g,p[i].w,p[i].h)); return p; };
function sharp({g,w,h}){ let s=0,m=0,n=0; for(let y=1;y<h-1;y+=1)for(let x=1;x<w-1;x+=2){ const i=y*w+x,v=4*g[i]-g[i-1]-g[i+1]-g[i-w]-g[i+w]; s+=v*v; m+=v; n++; } return s/n-(m/n)**2; }
function corners({g,w,h},nx,ny){ const out=[]; for(let b=0;b<ny;b++)for(let a=0;a<nx;a++){ let best=0,bx=0,by=0; const x0=Math.max(8,a*w/nx|0),x1=Math.min(w-8,(a+1)*w/nx|0),y0=Math.max(8,b*h/ny|0),y1=Math.min(h-8,(b+1)*h/ny|0);
    for(let y=y0;y<y1;y+=2)for(let x=x0;x<x1;x+=2){ let A=0,B=0,C=0; for(let v=-2;v<=2;v++)for(let u=-2;u<=2;u++){ const i=(y+v)*w+x+u,p=g[i+1]-g[i-1],q=g[i+w]-g[i-w]; A+=p*p;B+=p*q;C+=q*q; } const e=(A+C-Math.sqrt((A-C)**2+4*B*B))/2; if(e>best){best=e;bx=x;by=y;} } if(best>900)out.push([bx,by]); } return out; }
const samp=(I,x,y)=>{ const a=x|0,b=y|0,p=x-a,q=y-b,i=b*I.w+a,g=I.g; return(g[i]*(1-p)+g[i+1]*p)*(1-q)+(g[i+I.w]*(1-p)+g[i+I.w+1]*p)*q; };
function track(P,Q,pt){ let dx=0,dy=0,res=0; const r=4; for(let l=2;l>=0;l--){ const s=1<<l,I=P[l],J=Q[l],x=pt[0]/s,y=pt[1]/s; if(l<2){dx*=2;dy*=2;} if(x<r+2||y<r+2||x>=I.w-r-2||y>=I.h-r-2){ if(l)continue; return null; } let A=0,B=0,C=0; const px=[],gx=[],gy=[]; for(let v=-r;v<=r;v++)for(let u=-r;u<=r;u++){ const a=samp(I,x+u,y+v),p=(samp(I,x+u+1,y+v)-samp(I,x+u-1,y+v))/2,q=(samp(I,x+u,y+v+1)-samp(I,x+u,y+v-1))/2; px.push(a);gx.push(p);gy.push(q); A+=p*p;B+=p*q;C+=q*q; }
    const D=A*C-B*B; if(D<1e-3){ if(l)continue; return null; } for(let it=0;it<8;it++){ const X=x+dx,Y=y+dy; if(X<r+1||Y<r+1||X>=J.w-r-2||Y>=J.h-r-2){ if(l)break; return null; } let e=0,f=0,k=0; res=0; for(let v=-r;v<=r;v++)for(let u=-r;u<=r;u++,k++){ const d=samp(J,X+u,Y+v)-px[k]; e+=d*gx[k]; f+=d*gy[k]; res+=Math.abs(d); } const a=-(C*e-B*f)/D,b=-(A*f-B*e)/D; dx+=a; dy+=b; if(a*a+b*b<4e-4)break; } }
  return res/81>14?null:[pt[0]+dx,pt[1]+dy]; }
// 画面全体の一様な動き(アフィン)を除いた残り = 奥行きの違いによる動き
function parallax(a,b){ if(a.length<12)return 0; const M=new Float64Array(9),y=[[0,0,0],[0,0,0]]; a.forEach((p,i)=>{ const v=[p[0]/100,p[1]/100,1]; for(let j=0;j<3;j++){ for(let k=0;k<3;k++)M[j*3+k]+=v[j]*v[k]; y[0][j]+=v[j]*b[i][0]; y[1][j]+=v[j]*b[i][1]; } }); const S=chol(M,null,3); if(!S)return 0; const X=S(y[0]),Y=S(y[1]); const r=a.map((p,i)=>Math.hypot(X[0]*p[0]/100+X[1]*p[1]/100+X[2]-b[i][0],Y[0]*p[0]/100+Y[1]*p[1]/100+Y[2]-b[i][1])).sort((u,v)=>u-v); return r[r.length*.7|0]; }
return{toCam,scaleImu,scaleGps,enu,gray,pyr,sharp,corners,track,parallax}; })();
if(typeof module!=='undefined')module.exports=Sense;
