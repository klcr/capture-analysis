# pip install playwright && playwright install chromium ; python3 test/browser.py [URL]
# 引数は[URL] [検査の名前をコンマで区切ったもの]。名前は camera switch flip offline record demo box room pano18 pano40 hdr
# 模擬撮影、360°写真（サンプルの合成と、広角・望遠寄りの仮想カメラでの撮影）、カメラ撮影の開始と誘導、箱（斜め上16枚→カメラで底を補完）、部屋（一周→写真で床の穴を補完）を検査する
import asyncio, base64, functools, hashlib, http.server, io, json, os, pathlib, re, struct, sys, tempfile, threading, time, zipfile
from playwright.async_api import async_playwright
root=pathlib.Path(__file__).resolve().parent.parent
class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self,p): return super().translate_path(p.replace('/repo/','/',1))  # Pagesと同じく /リポジトリ名/ の下で配信
    def log_message(self,*a): pass
    down=bump=False  # offlineの検査だけが使う。downは圏外、bumpは中身の違う新しい版
    def do_GET(self):
        if H.down: self.close_connection=True; return self.connection.close()
        n=self.path.split('?')[0].replace('/repo/','')
        if not H.bump or n not in('js/app.js','sw.js'): return super().do_GET()
        d=root/'docs'; new=(d/'js/app.js').read_bytes()+b'\nwindow.__NEW=1;'; t=(d/'sw.js').read_text(); F=json.loads(re.search(r'const FILES=(\[.*?\]);',t)[1].replace("'",'"')); v=hashlib.sha256(b''.join(new if f=='js/app.js' else (d/f).read_bytes() for f in F)).hexdigest()[:12]
        o=new if n=='js/app.js' else re.sub(r"const VERSION='.*?'",f"const VERSION='{v}'",t).encode(); self.send_response(200); self.send_header('Content-Type','text/javascript'); self.send_header('Content-Length',str(len(o))); self.end_headers(); self.wfile.write(o)
DONE="__S.views.length>0&&!__S.busy||!document.getElementById('err').hidden"
# 周回の中心の軸で内底の高さを、まわりで縁の高さを測り、くぼみの深さ(cm)を返す。軸の上に底より高い面があれば口がふさがっている
DEPTH='''()=>{ const S=__S,k=S.scale,P=S.mesh.pos,c=S.info.cams.slice(0,16).map(c=>[0,2].map(j=>-(c.R[j]*c.t[0]+c.R[3+j]*c.t[1]+c.R[6+j]*c.t[2]))),m=[0,1].map(j=>c.reduce((s,p)=>s+p[j],0)/c.length),a=[],b=[];
 for(let i=0;i<P.length;i+=3){ const r=Math.hypot(P[i]-m[0],P[i+2]-m[1])*k; if(r<1.3)a.push(P[i+1]*k); if(r<14)b.push(P[i+1]*k); } a.sort((x,y)=>x-y); b.sort((x,y)=>x-y); const f=a[a.length>>1]; return{depth:b[b.length*.99|0]-f,above:a.filter(v=>v>f+1).length,n:a.length}; }'''
# 誘導の言葉どおりに仮想のカメラを動かし、目標へ着くまでの手数を返す。既存の写真16枚の位置から始める
WALK='''()=>{ const C=__C,keep=[C.pose,C.at,C.found],out=[]; for(const c of __S.info.cams.slice(0,16)){ let R=c.R.slice(),o=[0,1,2].map(j=>-(c.R[j]*c.t[0]+c.R[3+j]*c.t[1]+c.R[6+j]*c.t[2])),n=0,w=''; const row=i=>R.slice(i*3,i*3+3),turn=(i,s)=>{ const f=row(2),a=row(i),q=.12*s; R.splice(6,3,...f.map((v,k)=>v*Math.cos(q)+a[k]*Math.sin(q))); R.splice(i*3,3,...a.map((v,k)=>v*Math.cos(q)-f[k]*Math.sin(q))); },go=(v,s)=>{ o=o.map((p,k)=>p+v[k]*.05*s); };
  for(;n<150;n++){ C.pose={R,t:[0,1,2].map(i=>-(R[i*3]*o[0]+R[i*3+1]*o[1]+R[i*3+2]*o[2]))}; w=C.guide(); if(w.startsWith('目標'))break; const s=/^(右|前|上|下を)/.test(w)&&!w.startsWith('上を')?1:-1; if(w.includes('向く'))turn(/右|左/.test(w)?0:1,s); else if(/^[右左]へ/.test(w))go(row(0),s); else if(/げる/.test(w))go([0,1,0],w.startsWith('上')?1:-1); else go(row(2).map((v,k)=>k===1?0:v),s); } out.push(n); } [C.pose,C.at,C.found]=keep; return out; }'''
IDLE='!__S.busy&&document.getElementById("prog").hidden'
async def page(b,url,**k):
    g=await b.new_page(viewport={'width':390,'height':844},**k); g.errs=[]; g.on('pageerror',lambda e:g.errs.append(f'{e} {e.stack}')); await g.goto(url); return g
async def end(g):
    assert await g.evaluate('document.documentElement.scrollWidth<=innerWidth'),'横スクロールが出る'; assert not g.errs,g.errs
async def open_(g,i,q='0'):  # メニューから設定を変え、デモを開く
    await g.click('#bMenu'); await g.click('#bSet'); await g.select_option('#q',q); await g.click('#shX'); await g.click('#bMenu'); await g.click(i)
async def save(g,i):
    async with g.expect_download() as d: await g.click(i)
    return pathlib.Path(await (await d.value).path()).read_bytes()
async def demo(b,url):
    g=await page(b,url); await open_(g,'#demo')
    await g.wait_for_function(DONE,timeout=180000); await g.click('[data-o=info]'); cams=await g.inner_text('#rC'); note=await g.inner_text('#fN'); print(cams,note,sep='\n')
    await g.evaluate('spin(true)'); y=await g.evaluate('String(mat())'); await g.wait_for_timeout(500); assert await g.evaluate('String(mat())')!=y,'立体が回らない'; await g.evaluate('spin(false)')
    w=await g.evaluate("()=>{ const k=__C.imu; __C.imu=[{t:1,w:[10,0,0],gy:true},{t:9,w:[90,0,0],gy:true}]; const r=turning(1.02); __C.imu=k; return r; }"); assert abs(w[0]-.1745)<.001 and abs(w[1])+abs(w[2])<1e-6,w  # 撮った瞬間の回る速さ
    a,n=map(int,cams.split('/')); assert a>=n*.8; assert '実寸: 加速度から求めた' in note; assert await g.inner_text('#rK')=='物' and not await g.evaluate('!!__S.info.recess')
    await g.click('[data-o=save]'); z=await save(g,'#ply'); print('PLY zip',len(z)); assert len(z)>1e5
    m=await save(g,'#glb'); assert m[:4]==b'glTF' and struct.unpack('<I',m[8:12])[0]==len(m); j=json.loads(m[20:20+struct.unpack('<I',m[12:16])[0]]); f=j['accessors'][3]['count']//3; print('GLB',len(m),f,'面'); assert f>5000 and j['images']
    await end(g)
# 撮影中の計算。位置と深度を撮影後の計算が引き継ぎ、途切れたらその場で知らせる
async def live(b,url):
    g=await page(b,url,permissions=['camera']); R={}
    for v in '012':
        await g.evaluate("v=>{ const e=document.getElementById('live2'); e.value=v; e.onchange(); window.__fit=[]; clearInterval(window.__iv); window.__iv=setInterval(()=>{ if(__C.on&&__C.fit)__fit.push([__C.fit.on,__C.fit.n,__C.fit.deep]); },100); }",v); await open_(g,'#demo'); await g.wait_for_function('__C.on',timeout=20000); await g.wait_for_timeout(8500); v=='1' and os.environ.get('SHOT') and await g.screenshot(path=os.environ['SHOT']); await g.wait_for_function('!__C.on&&__S.busy',timeout=30000); await g.wait_for_function(DONE,timeout=180000)
        R[v]=r=await g.evaluate("[__S.info.early,__S.info.cams.filter(c=>c.on).length,__S.info.n,document.getElementById('rT').textContent,__fit.at(-1)||null,__S.scale]"); print('撮影中の計算',v,r); assert r[1]>=r[2]*.8
        await g.click('#bBack')
    assert R['0'][0] is None and R['0'][4] is None; assert R['1'][0]['at']>=5 and R['1'][0]['deep']==0; assert R['2'][0]['deep']>0,R['2']; assert abs(R['2'][5]/R['0'][5]-1)<.05,'実寸が変わった'
    # 撮影中の位置からくぼみを見つける。くぼみの無い見本では出さない
    assert not await g.evaluate('__C.recess'),'くぼみの誤検知'
    r=await g.evaluate("async()=>{ const w=new Worker('js/core.js'),P=[]; w.onerror=e=>P.push(e.message); const done=new Promise(ok=>w.onmessage=({data:m})=>{ if(m.type==='probe'){ P.push(m.recess); ok(); } }); for(let i=1;i<=8;i++){ const b=await createImageBitmap(await(await fetch(`box/${i}.jpg`)).blob()),c=new OffscreenCanvas(b.width,b.height),x=c.getContext('2d'); x.drawImage(b,0,0); const d=x.getImageData(0,0,c.width,c.height).data; w.postMessage({ahead:{id:i,w:c.width,h:c.height,f0:26/43.27*Math.hypot(c.width,c.height),rgba:d},opt:{live:1,maxFeat:2200,size:360,planes:80,nb:3,scene:''}}); } await Promise.race([done,new Promise(r=>setTimeout(r,60000))]); w.terminate(); return P; }"); print('撮影中のくぼみ',r); assert r and r[0] and 35<r[0]['need']<70
    await g.reload(); assert await g.input_value('#live2')=='2'; await g.click('#rec'); await g.wait_for_function('__C.on&&__C.kf.length>=2',timeout=20000)
    say="on=>{ const k=__C.kf,c={R:[1,0,0,0,1,0,0,0,1],w:4,h:3}; follow({n:on.length,ids:on.map((_,i)=>k[Math.min(i,k.length-1)].id),deep:0,info:{kind:'object',cams:on.map((o,i)=>({...c,on:!!o,t:[i,0,1]}))},pos:new Float32Array(3),col:new Uint8Array(3)}); }"
    await g.evaluate("()=>{ window.__cue=[]; new MutationObserver(()=>__cue.push(document.getElementById('cue').textContent)).observe(document.getElementById('cue'),{childList:true}); }"); await g.evaluate(say,[1,1,1,0,0]); assert await g.is_visible('#goal'); await g.wait_for_function("__cue.some(t=>t.includes('途切れた'))",timeout=9000); await g.evaluate(say,[1,1,1,0,1]); assert await g.is_hidden('#goal'); await g.click('#bQuit'); await end(g); await g.context.close()
# 偽カメラに、箱を上から一周して撮った写真を順に流す。継ぎ足しの誘導から統合までを通す
async def box(b,url):
    g=await page(b,url,permissions=['camera']); await open_(g,'#sampleB')
    await g.wait_for_function(DONE,timeout=240000); assert await g.evaluate('!!__S.mesh'),await g.inner_text('#err'); assert '底が写っていない' in await g.inner_text('#err'); a=await g.evaluate('({s:__S.scale,g:__S.mesh.gaps.map(g=>[g.kind,g.size*__S.scale,g.seen,!!g.eye])})'); print('箱 欠落',a['g']); assert a['g'] and a['g'][0][1]>8 and a['g'][0][3]
    await g.click('[data-o=add]'); await g.click('#gaps button'); await g.click('#shoot'); await g.wait_for_function('__C.on&&__C.found>0&&__C.goal',timeout=60000); assert await g.is_visible('#goal'); w=await g.evaluate(WALK); print('誘導に従った手数',w); assert max(w)<150
    await g.evaluate("()=>{ window.__cue=new Set(); const c=document.getElementById('cue'),f=()=>__cue.add(c.textContent.replace(/[\\d.]+ ?cm/,'').trim()); f(); new MutationObserver(f).observe(c,{childList:true}); }")
    for _ in range(40):
        await g.wait_for_timeout(1000); await g.click('#add')
        if await g.evaluate('__C.kf.length>=11'): break
    h=await g.evaluate('__C.ahead'); print('撮り足し中に進んだ計算',h); assert h and h['n']>0; cue=await g.evaluate('[...__cue]'); print('誘導',cue); assert any(k in t for t in cue for k in('右','左','前','後','上','下','目標'))
    await g.click('#rec'); await g.wait_for_function(IDLE+'&&__S.photos.length>16',timeout=240000); print('箱',await g.inner_text('#err'),await g.inner_text('#rC') or await g.evaluate("document.getElementById('rC').textContent")); r=await g.evaluate(DEPTH); print(f"箱の内側の深さ {r['depth']:.2f}cm（正解11.4cm） 口をふさぐ点 {r['above']}"); assert abs(r['depth']-11.4)<.6 and r['above']==0 and r['n']>5
    assert await g.evaluate('__S.scale')==a['s'] and not any(q[1]>8 for q in await g.evaluate('__S.mesh.gaps.map(g=>[0,g.size*__S.scale])'))
    await g.click('[data-o=info]'); t=await g.inner_text('#rR'); print(t); assert '内側まで写っている' in t and await g.inner_text('#rK')=='物'
    # 関係の無い写真は統合せず、モデルを変えない
    n=await g.evaluate('[__S.photos.length,__S.mesh.idx.length]'); await g.evaluate("async()=>{ const d=new DataTransfer(); for(let i=1;i<4;i++)d.items.add(new File([await(await fetch(`room/${i}.jpg`)).blob()],i+'.jpg',{type:'image/jpeg'})); const f=document.getElementById('files2'); f.files=d.files; f.dispatchEvent(new Event('change')); }"); await g.wait_for_function("document.getElementById('err').textContent.includes('つながらない')&&"+IDLE,timeout=90000); assert n==await g.evaluate('[__S.photos.length,__S.mesh.idx.length]'); print('無関係の写真:',await g.inner_text('#err'))
    await g.click('[data-o=range]'); await g.evaluate("()=>{const r=document.getElementById('rng');r.value=60;r.oninput()}"); v=await g.evaluate('__S.mesh.vx'); await g.click('#redo'); await g.wait_for_function('!__S.busy',timeout=90000); assert await g.evaluate('__S.mesh.vx')<=v
    # 平面をそろえる、欠けた面を補う。どちらも切れば元の面に戻る
    assert not await g.is_visible('#rM'); await g.click('[data-o=range]'); await g.check('#even'); await g.check('#fill'); assert 'cm' in await g.inner_text('#tolV'); assert await g.evaluate('document.documentElement.scrollWidth')<=390; await g.click('#redo'); await g.wait_for_function('!__S.busy',timeout=90000); f=await g.evaluate('[__S.mesh.flat.n,__S.mesh.filled]'); r=await g.evaluate(DEPTH); await g.click('[data-o=info]'); print('面の処理',f,await g.inner_text('#rM'),f"深さ {r['depth']:.2f}cm"); assert f[0]>=5 and abs(r['depth']-11.4)<.6 and r['above']==0
    await g.click('[data-o=range]'); await g.uncheck('#even'); await g.uncheck('#fill'); await g.click('#redo'); await g.wait_for_function('!__S.busy',timeout=90000); assert await g.evaluate('!__S.mesh.flat&&!__S.mesh.filled')
    for t in '5324': await g.click(f'#tabs [data-n="{t}"]')
    await end(g)
# 部屋の内寸(cm)。面の頂点の端から2%の位置の差で測る。写真に天井は無く、写るのは高さ約210cmまで。それを超えたら、見ていない面を作っている
SIZE='()=>{ const k=__S.scale,P=__S.mesh.pos; return[0,1,2].map(j=>{ const a=[]; for(let i=j;i<P.length;i+=3)a.push(P[i]*k); a.sort((x,y)=>x-y); return a[a.length*.98|0]-a[a.length*.02|0]; }); }'
async def room(b,url):
    g=await page(b,url); await open_(g,'#sampleR')
    await g.wait_for_function(DONE,timeout=300000); assert await g.evaluate('!!__S.mesh'),await g.inner_text('#err'); await g.click('[data-o=info]'); assert await g.inner_text('#rK')=='空間'; x,y,z=await g.evaluate(SIZE); w,d=max(x,z),min(x,z); print('部屋 空間',await g.inner_text('#rC'),f'水平 {w:.0f}×{d:.0f}cm（正解400×300cm）',f'高さ {y:.0f}cm（天井240cmは写っていない）'); assert abs(w-400)<15 and abs(d-300)<15 and 150<y<215
    hole='()=>__S.mesh.gaps.filter(g=>g.kind==="hole"&&g.dir[1]>.9&&g.size*__S.scale>100).length'; assert await g.evaluate(hole)==1; await g.click('[data-o=add]'); await g.click('#more'); await g.wait_for_function(IDLE+'&&__S.photos.length>32',timeout=240000); print('部屋',await g.inner_text('#err')); assert await g.evaluate(hole)==0; assert await g.evaluate('__S.mesh.gaps.some(g=>g.dir[1]<-.9)'),'写していない天井は欠落のまま残す'
    # 明るさが4割の写真もつながる
    n=await g.evaluate('__S.photos.length'); await g.evaluate("async u=>{ const t=new DataTransfer(); for(const i of[34,37]){ const m=await createImageBitmap(await(await fetch(`room/${i}.jpg`)).blob()),c=document.createElement('canvas'); c.width=m.width; c.height=m.height; const x=c.getContext('2d'); x.filter='brightness(.4)'; x.drawImage(m,0,0); t.items.add(new File([await new Promise(r=>c.toBlob(r,'image/jpeg',.92))],i+'.jpg',{type:'image/jpeg'})); } const f=document.getElementById('files2'); f.files=t.files; f.dispatchEvent(new Event('change')); }"); await g.wait_for_function(IDLE+f'&&__S.photos.length>{n}',timeout=240000); t=await g.inner_text('#err'); print('暗い写真',t); assert t.startswith('2枚を足した') and 'つながらなかった' not in t; await end(g)
async def camera(b,url):
    g=await page(b,url,permissions=['camera']); await g.click('#rec'); await g.wait_for_function('__C.on&&__C.kf.length>0',timeout=20000)
    n=await g.evaluate('__C.kf.length'); await g.click('#add'); await g.wait_for_function(f'__C.kf.length>{n}&&__C.kf.some(k=>k.must)',timeout=10000); 
    for s,c in[("__C.recess={need:54,done:false,at:[0,0,0]};__C.liveN=1e9",'54°以上'),("__C.recess=null;__C.kind='space'",'空間')]:
        # 偽カメラの映像では位置が求まらず、その警告が誘導より優先される。誘導を見る間は、位置が分かり、枚数が目標に届かない状態を保つ
        await g.evaluate('()=>{ clearInterval(window.__hold); const f=()=>{ '+s+"; if(__C.live)__C.live.msg=''; __C.lost=0; __C.kf.length=Math.min(12,__C.kf.length); for(const k of __C.kf)k.par=9; }; f(); window.__hold=setInterval(f,30); }"); await g.evaluate("c=>{ window.__cue=[]; new MutationObserver(()=>__cue.push(document.getElementById('cue').textContent)).observe(document.getElementById('cue'),{childList:true,characterData:true,subtree:true}); __cue.push(document.getElementById('cue').textContent); }",c); await g.wait_for_function('c=>__cue.some(t=>t.includes(c))',arg=c,timeout=15000)
    await g.evaluate('clearInterval(__hold)')
    # 一時停止: 止めている間は撮らず、再開するとすぐ1枚撮る
    await g.evaluate("__C.kind='object'"); await g.click('#rest'); n=await g.evaluate('__C.kf.length'); assert await g.inner_text('#rest')=='再開' and await g.is_visible('#goal'); await g.wait_for_timeout(2500); assert await g.evaluate('__C.kf.length')==n; assert '一時停止' in await g.inner_text('#cue'); await g.click('#rest'); await g.wait_for_function('n=>__C.kf.length>n',arg=n,timeout=8000); assert await g.is_hidden('#goal') and await g.inner_text('#rest')=='一時停止'
    await g.click('#bQuit'); await g.wait_for_function('__C.pre&&!__C.on',timeout=15000)
    # 逆さ: 画面全体が回り、押し直すと戻る。撮影の画面を離れると回さない
    T="getComputedStyle(document.getElementById('app')).rotate"
    for m in('pano','solid','pano','solid'): await g.click(f'#mode [data-m={m}]'); await g.wait_for_timeout(150); assert await g.evaluate(T)=='none',m
    await g.click('#bFlip'); assert await g.evaluate(T)=='180deg' and await g.get_attribute('#bFlip','aria-pressed')=='true'; y=await g.evaluate("document.getElementById('rec').getBoundingClientRect().top"); assert y<300; assert await g.evaluate('document.documentElement.scrollWidth')<=390; await g.click('#bFlip'); assert await g.evaluate(T)=='none'; print('撮影の開始、くぼみと空間の誘導、追加、破棄: OK')
    # 撮った枚数がそのまま計算へ渡る
    await g.click('#rec'); await g.wait_for_function('__C.on&&__C.kf.length>0',timeout=20000); await g.evaluate("()=>{ window.__more=setInterval(()=>{ __C.liveN=1e9; __C.on&&document.getElementById('add').click(); },60); }"); await g.wait_for_function('__C.kf.length>=50',timeout=40000); await g.evaluate('clearInterval(__more)'); await g.click('#rec'); await g.wait_for_function('__S.photos.length>0',timeout=30000); n=await g.evaluate('[__S.photos.length,__C.kf.length]'); print('撮った枚数と渡した枚数',n[::-1]); assert n[0]==n[1]>=50; w=await g.evaluate('[__S.photos[0].w,__S.photos[0].h]'); print('映像から取り出した写真',w); assert 960<max(w)<=1920; await end(g)
# カメラの一覧と切り替え、明るさの固定。偽カメラは露出を変えられないので、設定が少し遅れて反映される端末をまねる
# 本当の露光は160×感度200なのに、自動の間は80と報告する端末。映像の明るさは露光の積で決まるものとする
TRACK="""()=>{ window.__ae=[]; const T=MediaStreamTrack.prototype,g=T.getSettings,c0=T.getCapabilities; T.getCapabilities=function(){ return{...c0.call(this),exposureMode:['continuous','manual'],exposureTime:{min:1,max:2000,step:1},iso:{min:50,max:3200,step:1},exposureCompensation:{min:-2,max:2,step:.1},zoom:{min:.5,max:8,step:.1}}; }; T.getSettings=function(){ return{...g.call(this),exposureTime:80,iso:200,zoom:this.z||1,exposureMode:this.m||'continuous'}; };
 T.applyConstraints=async function(c){ const a=c.advanced[0]; __ae.push(a); if(a.zoom)this.z=a.zoom; if(a.exposureMode)setTimeout(()=>{ this.m=a.exposureMode; window.__E=a.exposureMode==='manual'?a.exposureTime*a.iso/32000:2**(a.exposureCompensation||0); },200); }; window.__E=1; __C.luma=()=>.2*__E; }"""
NOAE="()=>{ const T=MediaStreamTrack.prototype,c0=T.getCapabilities; T.getCapabilities=function(){ const q=c0.call(this); for(const k of['exposureMode','exposureTime','iso','exposureCompensation'])delete q[k]; return q; }; }"
SET="(v)=>{ const e=document.getElementById('ev'); e.value=v; e.dispatchEvent(new Event('input')); }"
# 端末を逆さに持って撮る。ボタンを押し忘れても立体の上下が合い、押せば360°写真も指示どおりに撮れる
async def flip(b,url):
    g=await page(b,url); await open_(g,'#sampleB'); await g.wait_for_function(DONE,timeout=240000); a=await g.evaluate(DEPTH)
    await g.evaluate('''async()=>{ for(const p of __S.photos){ const i=await createImageBitmap(p.blob),c=document.createElement('canvas'); c.width=p.w; c.height=p.h; const x=c.getContext('2d'); x.translate(p.w,p.h); x.rotate(Math.PI); x.drawImage(i,0,0); p.blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.95)); p.top=[0,.8,-.6]; } }'''); await g.click('#bBack'); await g.click('#bMenu'); await g.click('#bSet'); await g.click('#again'); await g.wait_for_function('__S.busy',timeout=9000); await g.wait_for_function(DONE,timeout=240000)
    r=await g.evaluate("()=>{ let s=0; for(const c of __S.info.cams)s+=c.on?c.R[4]:0; return[s/__S.info.cams.length,__S.info.cams.filter(c=>-(c.R[1]*c.t[0]+c.R[4]*c.t[1]+c.R[7]*c.t[2])>0).length,__S.info.cams.length]; }"); print('逆さの写真16枚 縦軸の向き',round(r[0],2),f'モデルより上の撮影位置 {r[1]}/{r[2]}'); assert r[0]>.3 and r[1]==r[2]
    await end(g); g=await page(b,url); await open_(g,'#sampleP','1'); await g.wait_for_function(PEND,timeout=120000); await g.evaluate((root/'test/vcam.js').read_text(),18); await g.evaluate('window.__down=true;__S.pano=null'); await g.click('#bBack'); await g.click('#bFlip'); await g.click('#rec'); await g.wait_for_function('__C.kf.length>=3',timeout=40000); await g.screenshot(path=tempfile.gettempdir()+'/flip.png')
    await g.wait_for_function('__C.tg&&__C.tg.length&&__C.tg.every(q=>q.ok)',timeout=150000); await g.click('#rec'); await g.evaluate('clearInterval(__vc)'); await g.wait_for_function(PEND,timeout=150000); assert await g.evaluate('!!__S.pano'),await g.inner_text('#err')
    r=await g.evaluate("()=>{ const m=__S.pano,R=m.Rs.filter((r,i)=>r&&Math.abs(r[7])<.5); return[m.cover,Math.max(...R.map(r=>r[4])),m.off.length]; }"); print('逆さに持って撮った360°写真',r); assert r[0]>.98 and r[1]<-.7 and r[2]==0; await end(g)
async def switch(b,url):
    # 撮影前の映像。許可があれば開いた時点で映り、画面を離れると止まる
    g=await page(b,url); g.set_default_timeout(15000); await g.wait_for_function('__C.pre&&document.getElementById("vid").videoWidth>0',timeout=15000); await g.click('#bMenu'); await g.click('#bGuide'); await g.click('#shX'); assert not await g.is_visible('#intro'); await g.reload(); await g.wait_for_function('__C.pre',timeout=15000)
    old=await g.evaluate_handle('__C.stream'); await g.click('#mode [data-m=pano]'); await g.wait_for_function('o=>__C.pre&&__C.stream&&__C.stream!==o&&!o.active',arg=old,timeout=15000)
    assert await g.evaluate("['背面 1','背面 2','背面 超広角','背面 望遠','前面'].join()===[['camera2 0, facing back',0],['camera2 2, facing back',1],['Back Ultra Wide Camera',2],['Back Telephoto Camera',3],['Front Camera',4]].map(([label],i,a)=>{ const l=a.map(q=>({label:q[0]})); return __C.camName(l[i],l); }).join()")
    # 明るさ: 固定で暗くなる端末でも、映像の明るさを保つ。つまみは固定中も効く
    await g.evaluate(TRACK); await g.click('#bCam'); await g.wait_for_selector('#cams2 [data-cam]'); C="[...document.querySelectorAll('#cams2 [data-cam]')].map(b=>[b.textContent,b.getAttribute('aria-checked')])"; l=await g.evaluate(C); print('カメラ',l); assert len(l)==4 and l[0]==['自動（背面）','true']
    y=await g.evaluate("[...document.querySelectorAll('#cams2 [data-cam]')].map(b=>b.getBoundingClientRect().top)"); assert y==sorted(y) and len(set(y))==4,'縦に並ぶ'; await g.click('#cams2 [data-cam]:nth-of-type(4)'); now="__C.stream.getVideoTracks()[0]"; await g.wait_for_function(f'n=>__C.pre&&__C.stream&&{now}.label===n',arg=l[3][0],timeout=15000)
    # 360°写真のHDRが入なら固定のボタンは出さない。切ると、その場で固定できる
    assert await g.is_hidden('#ae'); await g.click('#bMenu'); await g.click('#bSet'); await g.uncheck('#hdr'); await g.click('#shX'); await g.wait_for_selector('#ae',state='visible',timeout=5000)
    await g.click('#ae'); await g.wait_for_function('__C.fixed&&!__C.fixing',timeout=9000); E=await g.evaluate('__E'); print('固定した明るさ',round(E,2)); assert .85<E<1.15 and await g.inner_text('#ae')=='固定中'
    await g.evaluate(SET,1); await g.wait_for_function('__E>1.8&&__E<2.2',timeout=5000); await g.evaluate(SET,-1); await g.wait_for_function('__E>.45&&__E<.55',timeout=5000); await g.evaluate(SET,.5); await g.wait_for_function('__E>1.3&&__E<1.5',timeout=5000)
    # 撮影へそのまま引き継ぐ
    st=await g.evaluate_handle('__C.stream'); await g.click('#rec'); await g.wait_for_function('__C.on&&__C.kf.length>0',timeout=20000); assert await g.evaluate('o=>__C.stream===o&&__C.fixed&&__E>1.3',st)
    await g.click('#ae'); await g.wait_for_function("!__C.fixed&&!__C.fixing&&__C.can",timeout=5000); assert await g.inner_text('#ae')=='固定'
    await g.click('#bCam'); await g.wait_for_selector('#cams2 [data-cam]'); assert '最初から' in await g.inner_text('#cams2'); assert [n for n,c in await g.evaluate(C) if c=='true']==[l[3][0]]; await g.click('#cams2 [data-cam]:nth-of-type(1)'); await g.wait_for_function('n=>__C.on&&__C.stream&&__C.stream.getVideoTracks()[0].label===n',arg=l[1][0],timeout=15000)
    await g.click('#bQuit'); await g.wait_for_function('__C.pre',timeout=15000); await g.click('#bCam'); await g.click('#cams2 button:text-is("0.5×")'); await g.wait_for_function(f"__C.pre&&__C.stream&&{now}.getSettings().zoom===.5",timeout=15000)
    await g.evaluate("__S.cam='x'"); await g.click('#rec'); await g.wait_for_function("__C.on&&__C.stream&&__S.cam===''",timeout=15000); await g.click('#bQuit'); await g.wait_for_function('__C.pre',timeout=15000); await g.click('#bCam'); await g.wait_for_selector('#cams2 [data-cam]'); await g.keyboard.press('Escape'); assert await g.is_hidden('#cams2')
    await g.click('#bCam'); await g.keyboard.press('Escape'); await g.click('#mode [data-m=pano]'); await g.click('#bCam'); await g.wait_for_function('__C.pre'); await g.click('#cams2 button:text-is("カメラを切る")'); await g.wait_for_selector('#bView'); assert await g.evaluate('!__C.stream'); await g.reload(); await g.wait_for_timeout(800); assert await g.evaluate('!__C.pre'); await g.click('#bView'); await g.wait_for_function('__C.pre'); await end(g)
    # 露出を変えられない端末では、取り込む写真に掛ける
    g=await page(b,url); await g.wait_for_function('__C.pre'); await g.evaluate(NOAE); await g.click('#mode [data-m=pano]'); await g.click('#mode [data-m=solid]'); await g.wait_for_selector('#ae',state='hidden'); await g.wait_for_function('__C.pre&&!__C.can.ae'); await g.evaluate(SET,1); await g.wait_for_function("document.getElementById('vid').style.filter.includes('1.37')",timeout=5000); await g.click('#rec'); await g.wait_for_function('__C.kf.length>0',timeout=15000)
    r=await g.evaluate("()=>{ const f=c=>{ const x=document.createElement('canvas'); x.width=x.height=1; const k=x.getContext('2d'); k.drawImage(c,0,0,1,1); return k.getImageData(0,0,1,1).data[1]; }; return[f(__C.kf[0].c),f(document.getElementById('vid'))]; }"); print('写真と映像の明るさ',r); assert r[0]>r[1]*1.1; await end(g); print('撮影前の映像、カメラと倍率の切り替え、明るさの固定: OK')
# 360°写真。サンプルを合成して保存し、その中に焦点距離f35のカメラを置いて、画面の指示の言葉だけを頼りに撮り直す
ANG="async()=>{ const T=await(await fetch('pano/poses.json')).json(),R=__S.pano.Rs,t=T.map(a=>Pano.face(...a)),G=Pano.mm(Pano.tr(t[0]),R[0]); return Math.max(...R.map((r,i)=>Pano.angle(Pano.mm(t[i],G),r))); }"
PEND="__S.pano&&!__S.busy||!document.getElementById('err').hidden"
async def pano(b,url,f35):
    g=await page(b,url); await open_(g,'#sampleP','1'); await g.wait_for_function(PEND,timeout=120000); assert await g.evaluate('!!__S.pano'),await g.inner_text('#err')
    out=lambda:g.evaluate("['pC','pN','pS','pF','pE','pL','pK'].map(i=>document.getElementById(i).textContent)"); r=await out(); e=await g.evaluate(ANG); print('360°サンプル',r,f'向きの誤差 最大{e:.2f}°（正解の焦点距離27.7mm）'); assert r[:4]==['100%','31/31','8192×4096','28mm'] and e<2; a,c=map(int,r[6].split('/')); assert c>100 and a>=c*.95,r[6]
    await g.click('[data-o=psave]'); j=await save(g,'#pSave'); assert j[:2]==b'\xff\xd8' and b'ProjectionType="equirectangular"' in j[:4000] and b'FullPanoWidthPixels="8192"' in j[:4000]; assert await g.evaluate("async()=>{ const b=await createImageBitmap(await __S.pano.blob); return b.width===8192&&b.height===4096; }"); assert len(j)==await g.evaluate('__S.pano.blob.size'); print('360° JPEG',len(j))
    await g.click('#tabsP [data-n="7"]'); await g.click('#tabsP [data-n="6"]')
    await g.evaluate((root/'test/vcam.js').read_text(),f35); await g.evaluate('__S.pano=null'); await g.click('#bBack'); assert await g.get_attribute('#mode [data-m=pano]','aria-pressed')=='true'; await g.click('#rec')
    # 揺れている間は撮らず、止まると撮る
    await g.wait_for_function('__C.kf.length>=2',timeout=30000); await g.evaluate('__jig=true'); await g.wait_for_function('__C.shake>25',timeout=8000); n=await g.evaluate('__C.kf.length'); await g.wait_for_function("document.getElementById('cue').textContent==='揺れている / 止める'",timeout=15000); await g.wait_for_timeout(1500); assert await g.evaluate('__C.kf.length')==n; await g.evaluate('__jig=false'); await g.wait_for_function('n=>__C.kf.length>n',arg=n,timeout=8000); print('揺れている間は撮らない: OK')
    await g.wait_for_function('__C.tg&&__C.tg.length&&__C.tg.every(q=>q.ok)',timeout=150000); n=await g.evaluate('__C.kf.length'); a=await g.evaluate('[__C.ahead,__C.map.z.filter(v=>v>0).length/__C.map.z.length]'); print('撮影中に進んだ計算',a[0],f'小さな全景 {a[1]:.0%}'); assert a[0]['n']>=n*3 and a[1]>.95; t=await g.evaluate("()=>{ window.__st=[]; new MutationObserver(()=>{ const s=document.getElementById('stageN').textContent; if(__st.at(-1)?.[0]!==s)__st.push([s,performance.now()|0]); }).observe(document.getElementById('stageN'),{childList:true}); }"); await g.click('#rec'); await g.evaluate('clearInterval(__vc)')
    await g.wait_for_function(PEND,timeout=150000); assert await g.evaluate('!!__S.pano'),await g.inner_text('#err'); r=await out(); print(f'360°撮影 {f35}mm 自動撮影{n}枚',r,'秒',await g.evaluate("__st.map((q,i)=>i?q[1]-__st[i-1][1]:0).join()+' '+__st.map(q=>q[0]).join()")); assert int(r[0][:-1])>=98 and abs(int(r[3][:-2])/f35-1)<.05
    # 自動で残した記録を、開き直したページで開く
    await saved(g); await g.reload(); await listed(g); await g.click('.rec .open'); await g.wait_for_function('!!__S.pano&&!__S.busy',timeout=30000); q=await out(); assert q[:4]==r[:4],(q,r); await g.wait_for_timeout(500); v=await lit(g); assert v>.5,f'開いた360°写真が黒い {v}'; print('360°写真の記録',await g.evaluate(ROW)); await end(g)
ROW="Store.list().then(a=>a.map(r=>[r.name,r.n,r.done,(Object.values(r.sizes).reduce((s,v)=>s+v,0)/1e6).toFixed(1)+'MB']))"
async def rows(g,q): # wait_for_functionはPromiseの中身を待たない
    for _ in range(200):
        if await g.evaluate(f'Store.list().then(a=>{q})'): return
        await g.wait_for_timeout(100)
    raise AssertionError('記録が '+q+' にならない')
async def saved(g): await g.wait_for_function("[...document.querySelectorAll('.kN')].some(e=>e.textContent.includes('残した'))",timeout=30000)
async def listed(g): await g.click('#bMenu'); await g.click('#bRecs'); await g.wait_for_selector('.rec .open')
async def lit(g): # 画面の中ほど（立体や360°写真が出る所）で、背景より明るい画素の割合
    im=base64.b64encode(await g.screenshot(clip={'x':95,'y':200,'width':200,'height':300})).decode(); return await g.evaluate("async b=>{ const m=await createImageBitmap(await(await fetch('data:image/png;base64,'+b)).blob()),c=document.createElement('canvas'); c.width=m.width; c.height=m.height; const x=c.getContext('2d'); x.drawImage(m,0,0); const d=x.getImageData(0,0,c.width,c.height).data; let n=0; for(let i=0;i<d.length;i+=4)if(d[i]+d[i+1]+d[i+2]>130)n++; return n/(d.length/4); }",im)
# 撮影の記録: 残す、開く、計算し直す、書き出す、読み込む、削除。撮影の開始と最後の地点、計算前に閉じたとき
# 切り取りと色の調整。画面、書き出し、保存した記録のどれにも同じ形で出る
async def edit(b,url):
    g=await page(b,url,accept_downloads=True); await open_(g,'#sample'); await g.wait_for_function(DONE,timeout=90000); await g.evaluate('spin(false)')
    def glb(m): n=struct.unpack('<I',m[12:16])[0]; j=json.loads(m[20:20+n]); a=j['accessors']; v=j['bufferViews'][4]; o=28+n+v['byteOffset']; return a[0]['min'],a[0]['max'],a[3]['count']//3,m[o:o+v['byteLength']]
    async def out(): await g.click('[data-o=save]'); return glb(await save(g,'#glb'))
    async def put(q,v): await g.evaluate("([q,v])=>{ const e=document.querySelector(q); e.value=v; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }",[q,v])
    X0="document.getElementById('shX').click()"; lo,hi,n,tx=await out(); await g.evaluate(X0); await g.wait_for_timeout(400); v0=await lit(g); await g.click('[data-o=edit]'); assert await g.is_disabled('#undo')
    # つまみを指で動かす。左右のつまみは別々につかめる
    await g.wait_for_timeout(500); r=await g.locator('#cutP .dual').first.bounding_box(); y=r['y']+r['height']/2; X=lambda f:r['x']+13+(r['width']-26)*f
    for a,z in((0,.25),(1,.75)): await g.mouse.move(X(a),y); await g.mouse.down(); await g.mouse.move(X(z),y,steps=4); await g.mouse.up()
    print('幅',await g.inner_text('#cut0')); os.environ.get('SHOT') and await g.screenshot(path=os.environ['SHOT']); a,z,*_=await out(); w=hi[0]-lo[0]; f=(a[0]-lo[0])/w,(z[0]-lo[0])/w; print('幅の割合',f); assert abs(f[0]-.25)<.02 and abs(f[1]-.75)<.02
    await g.click('[data-o=edit]'); await put('#cutP .dual:nth-of-type(2) input:nth-child(1)',200); l2,h2,n2,_=await out(); f=[(l2[1]-lo[1])/(hi[1]-lo[1])]; print('高さの下端',[round(q,3) for q in f],'面',n,'→',n2); assert abs(f[0]-.2)<.01 and n2<n
    await g.evaluate(X0); await g.wait_for_timeout(400); v1=await lit(g); print('画面に占める割合',round(v0,3),'→',round(v1,3)); assert v1<v0*.9
    k=await g.evaluate("()=>{ const q=Edit.inside(__S.edit),b=plyBytes(),h=new TextDecoder().decode(b.slice(0,400)); let n=0; for(let i=0;i<__S.pos.length;i+=3)n+=q(__S.pos[i],__S.pos[i+1],__S.pos[i+2]); return[n,+h.match(/vertex (\\d+)/)[1],__S.pos.length/3]; }"); assert k[0]==k[1]<k[2],k
    p=await g.evaluate("()=>{ const q=Edit.inside(__S.edit),W=390,H=document.getElementById('view').clientHeight; let n=0,o=0; for(let y=20;y<H;y+=40)for(let x=20;x<W;x+=40){ const p=hit(x,y,W,H); if(p){ n++; if(!q(...p))o++; } } return[n,o]; }"); assert p[0]>0 and p[1]==0,('切った所を計測できる',p)
    # 向きを変えても切る位置は残り、色は書き出す画像に入る
    await g.click('[data-o=edit]'); a=await g.evaluate('[...__S.edit.lo.map((v,i)=>v===null?0:v+__S.edit.at[i])]'); await put('#yaw',30); z=await g.evaluate('[...__S.edit.lo.map((v,i)=>v===null?0:v+__S.edit.at[i])]'); assert all(abs(q-e)<1e-6 for q,e in zip(a,z)),(a,z)
    await g.click('#part [data-p=tone]'); await put('#t_light',60); await put('#t_sat',-100); os.environ.get('SHOT') and await g.screenshot(path=os.environ['SHOT']+'2.png'); q=await out(); assert q[3]!=tx
    s=await g.evaluate("async a=>{ const m=await createImageBitmap(new Blob([new Uint8Array(a)],{type:'image/jpeg'})),c=new OffscreenCanvas(64,64),x=c.getContext('2d'); x.drawImage(m,0,0,64,64); const d=x.getImageData(0,0,64,64).data; let t=0; for(let i=0;i<d.length;i+=4)t=Math.max(t,Math.abs(d[i]-d[i+2])); return t; }",list(q[3])); print('鮮やかさ-100の赤と青の差',s); assert s<12
    # 残した記録を開くと同じ調整で出る
    await g.click('[data-s=save] .kB'); await saved(g); e=await g.evaluate('__S.edit'); await g.reload(); await listed(g); await g.click('.rec .open'); await g.wait_for_function('!!__S.mesh',timeout=30000); assert await g.evaluate('__S.edit')==e; t=await out(); assert t[2]==q[2]
    await g.click('[data-o=edit]'); await g.click('#undo'); await g.click('#part [data-p=tone]'); await g.click('#undo'); t=await out(); assert t[2]==n and all(abs(i-j)<1e-3*w for i,j in zip(t[0]+t[1],lo+hi)),'元に戻らない'; await end(g); await g.context.close()
# 長辺1920画素の写真: 計算は960で行い、貼るときだけ元の大きさで読む。作り直しと、記録を開き直した後も保つ
async def large(b,url):
    g=await page(b,url); await g.evaluate('''async()=>{ const d=new DataTransfer(); for(let i=1;i<=16;i++){ const m=await createImageBitmap(await(await fetch(`box/${i}.jpg`)).blob()),c=document.createElement('canvas'); c.width=1920; c.height=1440; const x=c.getContext('2d'); x.imageSmoothingQuality='high'; x.drawImage(m,0,0,1920,1440); const q=x.getImageData(0,0,1920,1440),a=q.data; for(let y=0;y<1440;y++)for(let u=0;u<1920;u++)for(let k=0;k<3;k++)a[(y*1920+u)*4+k]+=(u+y)%2?16:-16; x.putImageData(q,0,0); d.items.add(new File([await new Promise(r=>c.toBlob(r,'image/jpeg',.97))],i+'.jpg',{type:'image/jpeg'})); } const f=document.getElementById('files'); f.files=d.files; f.dispatchEvent(new Event('change')); }''')
    await g.wait_for_function('__S.photos.length===16&&!!__S.mesh&&!__S.busy',timeout=200000); Q='''()=>{ const m=__S.mesh,t=m.tex; let s=0,n=0; if(t)for(let i=0;i<m.idx.length;i+=30){ const x=Math.min(m.W-2,m.uv[m.idx[i]*2]*m.W|0),y=Math.min(m.H-1,m.uv[m.idx[i]*2+1]*m.H|0),o=(y*m.W+x)*4; s+=Math.abs(t[o+1]-t[o+5]); n++; } return{photo:__S.photos[0].w,cam:__S.info.cams[0].w,on:__S.info.cams.filter(c=>c.on).length,W:m.W,H:m.H,fine:s/n,t:document.getElementById('rT').textContent}; }'''; a=await g.evaluate(Q); print('大きい写真',a)
    assert a['photo']==1920 and a['cam']==960 and a['on']==16 and a['W']*a['H']>=2**23 and max(a['W'],a['H'])<=4096 and a['fine']>6
    await g.click('[data-o=range]'); await g.evaluate("()=>{const r=document.getElementById('rng');r.value=80;r.oninput()}"); await g.click('#redo'); await g.wait_for_function('!__S.busy',timeout=90000); c=await g.evaluate(Q); print('作り直し',c); assert c['W']*c['H']>=2**23 and c['fine']>6
    await saved(g); await g.reload(); await listed(g); await g.click('.rec .open'); await g.wait_for_function('!!__S.mesh',timeout=30000); e=await g.evaluate('[__S.photos[0].w,__S.mesh.W,__S.mesh.H]'); print('開き直し',e,await g.evaluate(ROW)); assert e==[1920,c['W'],c['H']]
    await g.evaluate("document.getElementById('shX').click()"); await g.wait_for_timeout(500); assert await lit(g)>.1; await end(g)
async def record(b,url):
    x=await b.new_context(viewport={'width':390,'height':844},permissions=['geolocation','camera'],geolocation={'latitude':35.1,'longitude':139.1,'accuracy':8}); g=await x.new_page(); g.errs=[]; g.on('pageerror',lambda e:g.errs.append(f'{e} {e.stack}')); await g.goto(url); await open_(g,'#sample'); await g.wait_for_function(DONE,timeout=90000)
    assert await g.evaluate(ROW)==[],'デモは自動で残さない'; await g.click('[data-o=save]'); await g.click('[data-s=save] .kB'); await saved(g); S0='[__S.info.cams.length,__S.mesh.idx.length,__S.pos.length,__S.scale,__S.mesh.gaps.length,__S.A,document.getElementById("dist").textContent]'; a=await g.evaluate(S0)
    await g.reload(); await listed(g); print('記録',await g.evaluate(ROW),await g.inner_text('#recN')); await g.click('.rec .open'); await g.wait_for_function('!!__S.mesh',timeout=30000); assert a==await g.evaluate(S0),(a,await g.evaluate(S0)); assert await g.is_disabled('#tabs [data-n="2"]') and await g.is_enabled('[data-o=measure]')
    await g.evaluate("document.getElementById('shX').click()"); await g.wait_for_timeout(500); v=await lit(g); assert v>.1,f'開いた立体が見えない {v}'
    # 計算し直しても実寸は変わらない
    d="(()=>{ const c=__S.info.cams,o=c=>[0,1,2].map(j=>-(c.R[j]*c.t[0]+c.R[3+j]*c.t[1]+c.R[6+j]*c.t[2])),p=o(c[0]),q=o(c[7]); return Math.hypot(...p.map((v,i)=>v-q[i]))*__S.scale; })()"; w=await g.evaluate(d); await g.click('[data-o=range]'); assert await g.is_disabled('#redo'); await g.click('[data-s=range] .rev button'); await g.wait_for_function('__S.views.length>0&&!__S.busy',timeout=90000); e=await g.evaluate(d); print(f'計算し直した後の実寸 {w:.2f} → {e:.2f}cm'); assert abs(e/w-1)<.01; await saved(g); assert len(await g.evaluate(ROW))==1; await g.click('[data-o=range]'); assert await g.is_enabled('#redo'); await g.click('#shX')
    # カメラで撮り、計算の途中でページを閉じる。写真と地点は残っている
    await g.click('#bBack'); await g.click('#rec'); await g.wait_for_function('__C.on&&__C.gps.length>0&&__C.live!==undefined',timeout=20000)
    for i in range(6): await g.wait_for_timeout(700); await g.click('#add')
    n=await g.evaluate('__C.gps.length'); await x.set_geolocation({'latitude':35.2,'longitude':139.2,'accuracy':5}); await g.wait_for_function('n=>__C.gps.length>n',arg=n,timeout=10000); k=await g.evaluate('__C.kf.length'); assert k>=4; await g.click('#rec'); await rows(g,'a.length===2'); await g.reload(); r=await g.evaluate('Store.list().then(a=>[a[0].done,a[0].n,a[0].geo,a.length])'); print('計算前に閉じた記録',r[:2],[r[2][q]['lat'] for q in 'ab']); assert r[0] is False and r[1]>=4 and r[2]['a']['lat']==35.1 and r[2]['b']['lat']==35.2 and abs(r[2]['b']['t']/1000-time.time())<60
    await listed(g); f=g.locator('.rec').first; assert '計算していない' in await f.inner_text(); await f.locator('.dots').click(); assert '35.200000, 139.200000' in await f.inner_text(); os.environ.get('SHOT') and await g.screenshot(path=os.environ['SHOT'])
    async def send(l):
        async with g.expect_download() as d: await l.get_by_text('書き出す',exact=True).click()
        return pathlib.Path(await (await d.value).path()).read_bytes()
    j=lambda z:json.loads(zipfile.ZipFile(io.BytesIO(z)).read('record.json')); assert j(await send(f))['geo']['a']['lat']==35.1; await f.get_by_label('書き出しに地点を含める').uncheck(); await f.get_by_text('書き出した',exact=True).evaluate('e=>e.textContent="書き出す"'); z=await send(f); assert j(z)['geo'] is None and b'35.2' not in zipfile.ZipFile(io.BytesIO(z)).read('record.json')
    await f.get_by_text('削除',exact=True).click(); assert len(await g.evaluate(ROW))==2; await f.get_by_text('元に戻せない。削除する').click(); await g.wait_for_function("document.querySelectorAll('.rec').length===1"); assert await g.evaluate("Store.files('x').then(m=>m.size)")==0
    # 圧縮し直してフォルダーに入れたZIPも読める。壊れたファイルは断り、記録を増やさない
    f=g.locator('.rec').first; await f.locator('.dots').click(); await f.locator('input[type=text]').fill('机の上'); await f.locator('input[type=text]').press('Tab'); await rows(g,"a[0].name==='机の上'"); z=zipfile.ZipFile(io.BytesIO(await send(f))); t=io.BytesIO(); o=zipfile.ZipFile(t,'w',zipfile.ZIP_DEFLATED); [o.writestr('箱/'+m,z.read(m)) for m in z.namelist()]; o.close(); bad=t.getvalue()[:-4000]
    await g.set_input_files('#recIn',{'name':'a.zip','mimeType':'application/zip','buffer':bad}); await g.wait_for_function("document.getElementById('err').textContent.includes('読み込めない')"); print(await g.inner_text('#err')); assert len(await g.evaluate(ROW))==1
    await g.set_input_files('#recIn',{'name':'a.zip','mimeType':'application/zip','buffer':t.getvalue()}); await g.wait_for_function('!!__S.mesh&&!__S.busy',timeout=30000); q=await g.evaluate(S0); assert q[0]==8 and abs(q[3]-await g.evaluate('__S.scale'))<1e-9; print('読み込み',await g.evaluate(ROW)); assert [r[0] for r in await g.evaluate(ROW)]==['机の上']*2
    # 自動で残さない設定
    await g.click('#bMenu'); await g.click('#bSet'); await g.uncheck('#auto'); await g.set_input_files('#files',[str(root/f'docs/sample/{i}.jpg') for i in range(1,9)]); await g.wait_for_function('__S.views.length>0&&!__S.busy',timeout=90000); await g.click('[data-o=save]'); assert await g.is_visible('[data-s=save] .kB') and len(await g.evaluate(ROW))==2; await end(g); await x.close()
# 圏外で開き直し、デモを計算できるか。手元では、新しい版の知らせと更新も通す
async def offline(b,url):
    x=await b.new_context(viewport={'width':390,'height':844}); g=await x.new_page(); g.errs=[]; g.on('pageerror',lambda e:g.errs.append(str(e))); u=url+'#sw'; await g.goto(u); await g.wait_for_function('!!navigator.serviceWorker.controller',timeout=60000); await g.click('#bMenu'); await g.wait_for_function("document.getElementById('appN').textContent.includes('圏外でも開く')"); await g.click('#shX')
    await open_(g,'#sample'); await g.wait_for_function(DONE,timeout=90000)
    await x.set_offline(True)
    if 'localhost' in url: H.down=True
    await g.reload(); assert await g.evaluate("fetch('js/none.js').then(()=>0,()=>1)")==1,'圏外になっていない'; assert await g.is_visible('#bMenu'); await open_(g,'#sample'); await g.wait_for_function(DONE,timeout=90000); f=await g.evaluate('__S.mesh?.idx.length/3'); print('圏外での計算',f,'面'); assert f and f>1000
    await g.click('#bBack'); await g.click('#bMenu'); await g.click('#sampleB'); await g.wait_for_function("!document.getElementById('err').hidden",timeout=20000); print('保存していないデモ:',await g.inner_text('#err'))
    if 'localhost' in url:
        H.down=False; H.bump=True; await x.set_offline(False); await g.reload(); await g.wait_for_function("document.getElementById('bMenu').classList.contains('new')",timeout=30000); assert await g.evaluate('typeof __NEW')=='undefined','知らせる前に新しい版へ変わった'; await g.click('#bMenu'); print('更新',await g.inner_text('#appN')); os.environ.get('SHOT') and await g.screenshot(path=os.environ['SHOT']); await g.click('#bUp'); await g.wait_for_function('typeof __NEW!=="undefined"',timeout=30000); assert await g.evaluate("caches.keys().then(k=>k.filter(n=>n.startsWith('core-')).length)")==1; H.bump=False
    await end(g); await x.close()
# HDR: 明るい窓のある方向だけ露出を変えて撮り足し、合成し、明るさを後から変える。記録を開き直しても同じ写真から計算できる
LUX="""()=>{ window.__win=8; window.__exp=[]; const T=MediaStreamTrack.prototype,g=T.getSettings,c0=T.getCapabilities; T.getCapabilities=function(){ return{...c0?.call(this),exposureMode:['continuous','manual'],exposureTime:{min:1,max:2000,step:1},iso:{min:50,max:3200,step:1},...(window.__noEC?{}:{exposureCompensation:{min:-3,max:3,step:.1}})}; }; T.getSettings=function(){ return{...g.call(this),exposureTime:80,iso:200,exposureMode:this.m||'continuous'}; };
 T.applyConstraints=async function(c){ const a=c.advanced[0],ev=a.exposureMode==='manual'?Math.log2(a.exposureTime*a.iso/16000):a.exposureCompensation||0; this.m=a.exposureMode; __exp.push(ev); setTimeout(()=>{ window.__ev=ev; },180); }; }"""
MID="async()=>{ const b=await createImageBitmap(await __S.pano.blob,{resizeWidth:512,resizeHeight:256}),c=document.createElement('canvas'); c.width=512; c.height=256; const x=c.getContext('2d'); x.drawImage(b,0,0); const d=x.getImageData(0,0,512,256).data,l=[]; for(let i=0;i<d.length;i+=4)l.push(.3*d[i]+.6*d[i+1]+.1*d[i+2]); l.sort((a,b)=>a-b); return[l[l.length>>1],l.filter(v=>v>250).length/l.length]; }"
async def hdr(b,url):
    g=await page(b,url); await open_(g,'#sampleP','0'); await g.wait_for_function(PEND,timeout=120000); await g.evaluate((root/'test/vcam.js').read_text(),18); await g.evaluate(LUX); await g.evaluate('__S.pano=null'); await g.click('#bBack'); assert await g.is_checked('#hdr'); await g.click('#rec'); await g.wait_for_function('__C.on&&__C.can',timeout=15000); assert await g.is_hidden('#ae'); await g.evaluate(SET,.6); assert await g.evaluate("__C.gain===1&&document.getElementById('vid').style.filter.includes('brightness')")
    await g.evaluate("()=>{ window.__cue=new Set(); new MutationObserver(()=>__cue.add(document.getElementById('cue').textContent)).observe(document.getElementById('cue'),{childList:true}); }"); await g.wait_for_function('__C.tg&&__C.tg.length&&__C.tg.every(q=>q.ok)&&!__C.brk',timeout=150000); k=await g.evaluate('Promise.all(__C.kf.map(async k=>[(await Promise.all(k.subs||[])).map(s=>s.ev),k.pose.slice(6)]))'); dark=[q for q in k if -2.5 in q[0]]; win=[q for q in k if q[1][2]<-.85]
    print('撮り足し',len(k),'枚のうち 暗め',len(dark),'明るめ',sum(2 in q[0] for q in k),'露出',sorted(set(await g.evaluate('__exp'))),'最後',await g.evaluate('__ev')); assert len(dark)>=2 and all(-2.5 in q[0] for q in win) and win and await g.evaluate('__ev')==0 and any('明暗' in c for c in await g.evaluate('[...__cue]')); await g.click('#rec'); await g.evaluate('clearInterval(__vc)')
    await g.wait_for_function(PEND,timeout=150000); assert await g.evaluate('!!__S.pano'),await g.inner_text('#err'); m=await g.evaluate('[__S.pano.hdr,__S.pano.ms,__S.pano.cover]'); a=await g.evaluate(MID); print('HDRの合成',m,'中央の明るさと白飛び',a); assert m[0]['dark']>=2 and abs(m[0]['ev']-.6)<1e-6 and m[2]>.98 and a[1]<.01; await g.click('[data-o=pinfo]'); assert '暗め' in await g.inner_text('#pL'); await saved(g)
    # 明るさだけの変更は、全体を計算し直さない
    put="v=>{ const e=document.getElementById('pev'); e.value=v; e.oninput(); e.onchange(); }"; await g.click('[data-o=ptone]'); assert await g.input_value('#pev')=='0.6'; Rs=await g.evaluate('String(__S.pano.Rs)'); await g.evaluate("__t0=performance.now()"); await g.evaluate(put,-1); await g.wait_for_function('!__S.busy&&__S.pano.hdr.ev===-1',timeout=60000); t=await g.evaluate('performance.now()-__t0'); c=await g.evaluate(MID); print(f'明るさの変更 {t:.0f}ms',c); assert c[0]<a[0]*.75 and await g.evaluate('String(__S.pano.Rs)')==Rs and t<m[1]/2; os.environ.get('SHOT') and await g.screenshot(path=os.environ['SHOT'])
    for _ in range(100):
        if await g.evaluate("Store.files(__S.rec.id).then(F=>Store.parse(F.get('record.json')).tone===-1)"): break
        await g.wait_for_timeout(100)
    n=await g.evaluate('__S.photos.reduce((s,p)=>s+(p.subs?.length||0),0)'); await g.reload(); await listed(g); await g.click('.rec .open'); await g.wait_for_function('!!__S.pano&&!__S.busy',timeout=30000); assert await g.evaluate('__S.photos.reduce((s,p)=>s+(p.subs?.length||0),0)')==n and await g.evaluate('__S.pev')==-1; await g.click('[data-o=ptone]'); assert await g.is_hidden('#pRe'); await g.evaluate(put,.5); assert await g.is_visible('#pRe'); await g.click('#pRe'); await g.wait_for_function('__S.busy'); await g.wait_for_function(PEND,timeout=150000); q=await g.evaluate('[__S.pano.hdr.dark,__S.pano.hdr.ev]'); print('開き直して計算',q); assert q==[m[0]['dark'],.5]; await end(g)
async def main():
    url=sys.argv[1] if len(sys.argv)>1 and sys.argv[1] else None
    if not url:
        s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=str(root/'docs'))); threading.Thread(target=s.serve_forever,daemon=True).start(); url=f'http://localhost:{s.server_port}/repo/'
    async with async_playwright() as p:
        arg=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream']; b=await p.chromium.launch(executable_path=os.environ.get('CHROME'),args=arg+['--use-fake-device-for-media-stream=device-count=3']); film=tempfile.NamedTemporaryFile(suffix='.mjpeg')
        for i in range(17,29): film.write((root/f'docs/box/{i}.jpg').read_bytes()*10)
        film.flush(); b2=await p.chromium.launch(executable_path=os.environ.get('CHROME'),args=arg+['--use-fake-device-for-media-stream','--use-file-for-fake-video-capture='+film.name])
        T={'record':lambda:record(b,url),'offline':lambda:offline(b,url),'switch':lambda:switch(b,url),'edit':lambda:edit(b,url),'live':lambda:live(b,url),'flip':lambda:flip(b,url),'camera':lambda:camera(b,url),'demo':lambda:demo(b,url),'box':lambda:box(b2,url),'room':lambda:room(b,url),'pano18':lambda:pano(b,url,18),'pano40':lambda:pano(b,url,40),'hdr':lambda:hdr(b,url),'large':lambda:large(b,url)}; want=sys.argv[2].split(',') if len(sys.argv)>2 else list(T)
        for k in(['camera'],['switch'],['live'],['offline'],['record','edit'],['demo','box','room'],['pano18','pano40'],['hdr'],['large']): await asyncio.gather(*[T[n]() for n in k if n in want])  # カメラの検査は時間に敏感なので、重い計算と並べない
        await b.close(); await b2.close(); print('OK')
asyncio.run(main())
