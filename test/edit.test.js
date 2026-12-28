// 切り取りと色の調整。形の分かっている立方体を切り、面積・切り口・貼る位置を確かめる
const assert=require('assert'),Edit=require('../docs/js/edit.js');
// 1辺2の立方体。各面を8×8に分け、uvは面の中の位置
const pos=[],nor=[],uv=[],idx=[],n=8; for(let k=0;k<3;k++)for(const s of[1,-1]){ const b=pos.length/3; for(let i=0;i<=n;i++)for(let j=0;j<=n;j++){ const p=[0,0,0],q=[0,0,0]; p[k]=s; p[(k+1)%3]=i/n*2-1; p[(k+2)%3]=(j/n*2-1)*s; q[k]=s; pos.push(...p); nor.push(...q); uv.push(i/n,j/n); } for(let i=0;i<n;i++)for(let j=0;j<n;j++){ const a=b+i*(n+1)+j; idx.push(a,a+n+1,a+n+2,a,a+n+2,a+1); } }
const m={pos:new Float32Array(pos),nor:new Float32Array(nor),uv:new Float32Array(uv),est:new Uint8Array(pos.length/3),idx:new Uint32Array(idx),W:1};
const sub=(a,b)=>a.map((v,i)=>v-b[i]),cr=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],V=(m,i)=>[...m.pos.slice(m.idx[i]*3,m.idx[i]*3+3)];
const area=m=>{ let s=0; for(let i=0;i<m.idx.length;i+=3){ const a=V(m,i),c=cr(sub(V(m,i+1),a),sub(V(m,i+2),a)),N=m.nor.slice(m.idx[i]*3,m.idx[i]*3+3); assert(c[0]*N[0]+c[1]*N[1]+c[2]*N[2]>=-1e-6,'面の向きが裏返る'); s+=Math.hypot(...c)/2; } return s; };
const near=(a,b,t,w)=>assert(Math.abs(a-b)<t,`${w} ${a} 正解${b}`);
const e=Edit.none(); near(area(m),24,1e-4,'元の面積'); assert.equal(Edit.mesh(m,e),m,'切らないときは元のまま');
e.lo=[-.33,null,null]; e.hi=[null,.41,null]; const c=Edit.mesh(m,e); // 幅1.33、高さ1.41、奥行2。切り口の2面は開いたまま
near(area(c),1.41*2+1.33*2+2*1.33*1.41,1e-4,'切った後の面積'); const s=Edit.span(c.pos,Edit.none()); near(s.lo[0],-.33,1e-6,'左の端'); near(s.hi[1],.41,1e-6,'上の端');
for(let i=0;i<c.est.length;i++){ const p=c.pos.slice(i*3,i*3+3),N=c.nor.slice(i*3,i*3+3),k=N.findIndex(v=>Math.abs(v)>.5),S=N[k]; near(c.uv[i*2],(p[(k+1)%3]+1)/2,1e-5,'貼る位置'); near(c.uv[i*2+1],(p[(k+2)%3]*S+1)/2,1e-5,'貼る位置'); }
// 45°回した軸で切る。残る点は全部内側にある
const r=Edit.none(); r.yaw=Math.PI/4; r.at=[.1,0,0]; near(Edit.span(m.pos,r).hi[0],Math.SQRT2-.1*Math.SQRT1_2,1e-5,'回した軸の端'); r.hi[0]=.5; const d=Edit.mesh(m,r); near(Edit.span(d.pos,r).hi[0],.5,1e-5,'回した軸で切った端'); const W=Edit.world(r,Edit.axes(r),[.4,0,0]); assert(Edit.inside(r)(...W)); assert(!Edit.inside(r)(...Edit.world(r,Edit.axes(r),[.6,0,0])));
r.lo[0]=.499; r.hi[0]=.4; assert.equal(Edit.mesh(m,r).idx.length,0,'何も残らなくても止まらない');
// 色
const px=new Uint8ClampedArray([0,0,0,255,255,255,255,255,60,120,200,255]),t=Edit.none(); assert.equal(Edit.tint(px,4,t),px); t.light=.6; let q=Edit.tint(px,4,t); assert.deepEqual([...q.slice(0,8)],[0,0,0,255,255,255,255,255],'明るさで白と黒は動かない'); assert(q[8]>60&&q[10]>200&&q[11]===255);
t.light=0; t.sat=-1; q=Edit.tint(px,4,t); assert(q[8]===q[9]&&q[9]===q[10],'鮮やかさ-1で灰色'); t.sat=0; t.warm=1; q=Edit.tint(px,4,t); assert(q[8]>60&&q[9]===120&&q[10]<200);
assert.deepEqual(Edit.open({yaw:'x',light:9,lo:[1]}),{...Edit.none(),light:1}); assert.deepEqual(Edit.open(JSON.parse(JSON.stringify(r))),r);
console.log('切り取りと色の調整: OK');
