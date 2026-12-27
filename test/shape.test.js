// node test/shape.test.js : 計算で作った形の深度から、くぼみの有無と必要な角度、対象か空間かを正しく判定するか
const assert=require('assert'),S=require('../docs/js/shape.js');
const unit=a=>{ const n=Math.hypot(...a); return a.map(v=>v/n); },cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const ray=(B,o,d,inside)=>{ let t=1e9; for(const[l,h]of B){ let a=-1e9,b=1e9; for(let k=0;k<3;k++){ let u=(l[k]-o[k])/d[k],v=(h[k]-o[k])/d[k]; if(u>v)[u,v]=[v,u]; a=Math.max(a,u); b=Math.min(b,v); } if(a<b&&a>0)t=Math.min(t,a); } if(inside){ let b=1e9; for(let k=0;k<3;k++)b=Math.min(b,Math.max((inside[0][k]-o[k])/d[k],(inside[1][k]-o[k])/d[k])); t=Math.min(t,b); } return t; };
const floor=[[-.7,-.1,-.7],[.7,0,.7]],open=(w,h,T=.02)=>[floor,[[-w,0,-w],[w,T,w]],[[-w,0,-w],[-w+T,h,w]],[[w-T,0,-w],[w,h,w]],[[-w,0,-w],[w,h,-w+T]],[[-w,0,w-T],[w,h,w]]];
const orbit=(n,e,turn=1)=>Array.from({length:n},(_,i)=>{ const a=i/n*2*Math.PI*turn,r=e*Math.PI/180; return{o:[Math.cos(a)*Math.cos(r),Math.sin(r)+.08,Math.sin(a)*Math.cos(r)],at:[0,.08,0]}; });
const shoot=(B,V,inside)=>{ const cams=[],pos=[],vis=[],W=40,H=30,F=36; V.forEach(({o,at},i)=>{ const f=unit(at.map((v,k)=>v-o[k])),r=unit(cross(f,[0,1,0])),d=cross(f,r),R=[...r,...d,...f]; cams.push({R,t:[0,1,2].map(k=>-(R[k*3]*o[0]+R[k*3+1]*o[1]+R[k*3+2]*o[2]))}); for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const q=[0,1,2].map(k=>r[k]*(x+.5-W/2)/F+d[k]*(y+.5-H/2)/F+f[k]),t=ray(B,o,q,inside); if(t<1e8){ pos.push(...o.map((v,k)=>v+q[k]*t)); vis.push(1<<i>>>0); } } }); const s=S.scene(cams,pos,vis); return{...s,recess:S.recess(cams,pos,vis,s.focus)}; };
const low=orbit(10,35),both=[...low,...orbit(8,65)];
let r=shoot(open(.2,.2),low); assert.equal(r.kind,'object'); assert(r.recess&&!r.recess.done,'斜め上だけの箱で、くぼみを検出して上からを促す'); assert(r.recess.need>35&&r.recess.need<=70);
const box=r.recess; r=shoot(open(.2,.2),both); assert(r.recess?.done,'上から一周したら充足とする'); assert(Math.abs(r.recess.depth-.18)<.05,`深さ ${r.recess.depth}`);
r=shoot(open(.2,.2),orbit(5,35,.4)); assert(r.recess,'周回の途中でも検出する');
const deep=shoot(open(.14,.26),both).recess,flat=shoot(open(.25,.12),both).recess; assert(deep&&flat&&deep.need>flat.need,'深いほど急な角度を求める');
for(const[n,B]of[['塊',[floor,[[-.2,0,-.2],[.2,.2,.2]]]],['床だけ',[floor]],['段差',[floor,[[-.2,0,-.2],[.2,.1,.2]],[[-.1,0,-.1],[.1,.25,.1]]]],['離れた2個',[floor,[[-.35,0,-.1],[-.15,.2,.1]],[[.15,0,-.1],[.35,.2,.1]]]],['L字の壁',[floor,[[-.2,0,-.2],[.2,.25,-.16]],[[-.2,0,-.2],[-.16,.25,.2]]]]])for(const V of[low,both])assert.equal(shoot(B,V).recess,null,`${n}をくぼみと誤る`);
const room=[[-1.4,-.8,-1],[1.4,.9,1]],walk=Array.from({length:14},(_,i)=>{ const a=i/14*2*Math.PI,o=[-.6*Math.sin(a),0,-.45*Math.cos(a)]; return{o,at:[o[0]+Math.sin(a),-.2,o[2]+Math.cos(a)]}; }); assert.equal(shoot([],walk,room).kind,'space'); assert.equal(shoot([],walk.slice(0,5),room).kind,'space','見回し始めでも空間とする');
console.log(`くぼみの検出 必要角${box.need.toFixed(0)}° 深い${deep.need.toFixed(0)}° 浅い${flat.need.toFixed(0)}°、誤検出なし、対象と空間の判別: OK`);
