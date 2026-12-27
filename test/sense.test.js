// node test/sense.test.js : 合成センサー記録から縮尺を正しく推定できるか
const assert=require('assert'),fs=require('fs'),path=require('path'),S=require('../docs/js/sense.js');
const read=p=>JSON.parse(fs.readFileSync(path.join(__dirname,p))),d=read('../docs/demo/sensors.json'),g=read('fixtures/poses.json');
const imu=d.imu.map(r=>({t:r[0],a:r.slice(1,4),w:r.slice(4,7)})),gps=d.gps.map(([t,lat,lon,acc])=>({t,lat,lon,acc}));
for(const step of[5,8])for(const flip of[1,-1]){ // flip=-1 は重力の符号が逆の端末(iOS)
  const cams=[]; for(let i=4;i<116;i+=step)cams.push({t:i/12,R:g.R[i].flat(),c:g.o[i].map(v=>v/60)});
  const r=S.scaleImu(cams,imu.map(m=>({...m,a:m.a.map(v=>v*flip)})));
  assert(Math.abs(r.s/.6-1)<.03,`縮尺 ${r.s}`); assert.equal(r.th,90); assert(Math.abs(r.td-.04)<.01); console.log('加速度',step,flip,'縮尺',r.s.toFixed(4),'正解0.6'); }
const q=S.scaleGps([...Array(20)].map((_,i)=>({t:i*.45+.2,c:g.o[Math.round((i*.45+.2)*12)].map(v=>v/60)})),gps);
assert(q.rel>.2,'1mの移動でGPSを採用してはいけない'); console.log('GPS 短距離は不採用: OK');
