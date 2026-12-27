# pip install playwright && playwright install chromium ; python3 test/browser.py [URL]
# 模擬撮影、カメラ撮影の開始と誘導、箱（斜め上16枚→カメラで底を補完）、部屋（一周→写真で床の穴を補完）を検査する
import asyncio, functools, http.server, json, os, pathlib, struct, sys, tempfile, threading
from playwright.async_api import async_playwright
root=pathlib.Path(__file__).resolve().parent.parent
class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self,p): return super().translate_path(p.replace('/repo/','/',1))  # Pagesと同じく /リポジトリ名/ の下で配信
    def log_message(self,*a): pass
DONE="__S.views.length>0&&!__S.busy||!document.getElementById('err').hidden"
# 周回の中心の軸で内底の高さを、まわりで縁の高さを測り、くぼみの深さ(cm)を返す。軸の上に底より高い面があれば口がふさがっている
DEPTH='''()=>{ const S=__S,k=S.scale,P=S.mesh.pos,c=S.info.cams.slice(0,16).map(c=>[0,2].map(j=>-(c.R[j]*c.t[0]+c.R[3+j]*c.t[1]+c.R[6+j]*c.t[2]))),m=[0,1].map(j=>c.reduce((s,p)=>s+p[j],0)/c.length),a=[],b=[];
 for(let i=0;i<P.length;i+=3){ const r=Math.hypot(P[i]-m[0],P[i+2]-m[1])*k; if(r<1.3)a.push(P[i+1]*k); if(r<14)b.push(P[i+1]*k); } a.sort((x,y)=>x-y); b.sort((x,y)=>x-y); const f=a[a.length>>1]; return{depth:b[b.length*.99|0]-f,above:a.filter(v=>v>f+1).length,n:a.length}; }'''
# 誘導の言葉どおりに仮想のカメラを動かし、目標へ着くまでの手数を返す。既存の写真16枚の位置から始める
WALK='''()=>{ const C=__C,keep=[C.pose,C.at,C.found],out=[]; for(const c of __S.info.cams.slice(0,16)){ let R=c.R.slice(),o=[0,1,2].map(j=>-(c.R[j]*c.t[0]+c.R[3+j]*c.t[1]+c.R[6+j]*c.t[2])),n=0,w=''; const row=i=>R.slice(i*3,i*3+3),turn=(i,s)=>{ const f=row(2),a=row(i),q=.12*s; R.splice(6,3,...f.map((v,k)=>v*Math.cos(q)+a[k]*Math.sin(q))); R.splice(i*3,3,...a.map((v,k)=>v*Math.cos(q)-f[k]*Math.sin(q))); },go=(v,s)=>{ o=o.map((p,k)=>p+v[k]*.05*s); };
  for(;n<150;n++){ C.pose={R,t:[0,1,2].map(i=>-(R[i*3]*o[0]+R[i*3+1]*o[1]+R[i*3+2]*o[2]))}; w=C.guide(); if(w.startsWith('目標'))break; const s=/^(右|前|上|下を)/.test(w)&&!w.startsWith('上を')?1:-1; if(w.includes('向く'))turn(/右|左/.test(w)?0:1,s); else if(/^[右左]へ/.test(w))go(row(0),s); else if(/げる/.test(w))go([0,1,0],w.startsWith('上')?1:-1); else go(row(2).map((v,k)=>k===1?0:v),s); } out.push(n); } [C.pose,C.at,C.found]=keep; return out; }'''
IDLE='!__S.busy&&document.getElementById("prog").hidden'
async def page(b,url,**k):
    g=await b.new_page(viewport={'width':390,'height':844},**k); g.errs=[]; g.on('pageerror',lambda e:g.errs.append(str(e))); await g.goto(url); return g
async def end(g):
    assert await g.evaluate('document.documentElement.scrollWidth<=innerWidth'),'横スクロールが出る'; assert not g.errs,g.errs
async def save(g,i):
    async with g.expect_download() as d: await g.click(i)
    return pathlib.Path(await (await d.value).path()).read_bytes()
async def demo(b,url):
    g=await page(b,url); await g.click('#bSet'); await g.select_option('#q','0'); await g.click('#shX'); await g.click('#demo')
    await g.wait_for_function(DONE,timeout=180000); await g.click('[data-o=info]'); cams=await g.inner_text('#rC'); note=await g.inner_text('#fN'); print(cams,note,sep='\n')
    a,n=map(int,cams.split('/')); assert a>=n*.8; assert '縮尺: 加速度から確定' in note; assert await g.inner_text('#rK')=='対象' and not await g.evaluate('!!__S.info.recess')
    await g.click('[data-o=save]'); z=await save(g,'#ply'); print('PLY zip',len(z)); assert len(z)>1e5
    m=await save(g,'#glb'); assert m[:4]==b'glTF' and struct.unpack('<I',m[8:12])[0]==len(m); j=json.loads(m[20:20+struct.unpack('<I',m[12:16])[0]]); f=j['accessors'][3]['count']//3; print('GLB',len(m),f,'面'); assert f>5000 and j['images']
    await end(g)
# 偽カメラに、箱を上から一周して撮った写真を順に流す。継ぎ足しの誘導から統合までを通す
async def box(b,url):
    g=await page(b,url,permissions=['camera']); await g.click('#bSet'); await g.select_option('#q','0'); await g.click('#shX'); await g.click('#bLoad'); await g.click('#sampleB')
    await g.wait_for_function(DONE,timeout=240000); assert await g.evaluate('!!__S.mesh'),await g.inner_text('#err'); assert '未撮影' in await g.inner_text('#err'); a=await g.evaluate('({s:__S.scale,g:__S.mesh.gaps.map(g=>[g.kind,g.size*__S.scale,g.seen,!!g.eye])})'); print('箱 欠落',a['g']); assert a['g'] and a['g'][0][1]>8 and a['g'][0][3]
    await g.click('[data-o=add]'); await g.click('#gaps button'); await g.click('#shoot'); await g.wait_for_function('__C.on&&__C.found>0&&__C.goal',timeout=60000); assert await g.is_visible('#goal'); w=await g.evaluate(WALK); print('誘導に従った手数',w); assert max(w)<150
    await g.evaluate("()=>{ window.__cue=new Set(); const c=document.getElementById('cue'),f=()=>__cue.add(c.textContent.replace(/[\\d.]+ ?cm/,'').trim()); f(); new MutationObserver(f).observe(c,{childList:true}); }")
    for _ in range(40):
        await g.wait_for_timeout(1000); await g.click('#add')
        if await g.evaluate('__C.kf.length>=11'): break
    cue=await g.evaluate('[...__cue]'); print('誘導',cue); assert any(k in t for t in cue for k in('右','左','前','後','上','下','目標'))
    await g.click('#rec'); await g.wait_for_function(IDLE+'&&__S.photos.length>16',timeout=240000); print('箱',await g.inner_text('#err'),await g.inner_text('#rC') or await g.evaluate("document.getElementById('rC').textContent")); r=await g.evaluate(DEPTH); print(f"箱の内側の深さ {r['depth']:.2f}cm（正解11.4cm） 口をふさぐ点 {r['above']}"); assert abs(r['depth']-11.4)<.6 and r['above']==0 and r['n']>5
    assert await g.evaluate('__S.scale')==a['s'] and not any(q[1]>8 for q in await g.evaluate('__S.mesh.gaps.map(g=>[0,g.size*__S.scale])'))
    await g.click('[data-o=info]'); t=await g.inner_text('#rR'); print(t); assert '撮影済み' in t and await g.inner_text('#rK')=='対象'
    # 関係の無い写真は統合せず、モデルを変えない
    n=await g.evaluate('[__S.photos.length,__S.mesh.idx.length]'); await g.evaluate("async()=>{ const d=new DataTransfer(); for(let i=1;i<4;i++)d.items.add(new File([await(await fetch(`room/${i}.jpg`)).blob()],i+'.jpg',{type:'image/jpeg'})); const f=document.getElementById('files2'); f.files=d.files; f.dispatchEvent(new Event('change')); }"); await g.wait_for_function("document.getElementById('err').textContent.includes('接続不可')&&"+IDLE,timeout=90000); assert n==await g.evaluate('[__S.photos.length,__S.mesh.idx.length]'); print('無関係の写真:',await g.inner_text('#err'))
    await g.click('[data-o=range]'); await g.evaluate("()=>{const r=document.getElementById('rng');r.value=60;r.oninput()}"); v=await g.evaluate('__S.mesh.vx'); await g.click('#redo'); await g.wait_for_function('!__S.busy',timeout=90000); assert await g.evaluate('__S.mesh.vx')<=v
    for t in '5324': await g.click(f'#tabs [data-n="{t}"]')
    await end(g)
# 部屋の内寸(cm)。面の頂点の端から2%の位置の差で測る。写真に天井は無く、写るのは高さ約210cmまで。それを超えたら、見ていない面を作っている
SIZE='()=>{ const k=__S.scale,P=__S.mesh.pos; return[0,1,2].map(j=>{ const a=[]; for(let i=j;i<P.length;i+=3)a.push(P[i]*k); a.sort((x,y)=>x-y); return a[a.length*.98|0]-a[a.length*.02|0]; }); }'
async def room(b,url):
    g=await page(b,url); await g.click('#bSet'); await g.select_option('#q','0'); await g.click('#shX'); await g.click('#bLoad'); await g.click('#sampleR')
    await g.wait_for_function(DONE,timeout=300000); assert await g.evaluate('!!__S.mesh'),await g.inner_text('#err'); await g.click('[data-o=info]'); assert await g.inner_text('#rK')=='空間'; x,y,z=await g.evaluate(SIZE); w,d=max(x,z),min(x,z); print('部屋 空間',await g.inner_text('#rC'),f'水平 {w:.0f}×{d:.0f}cm（正解400×300cm）',f'高さ {y:.0f}cm（天井240cmは写っていない）'); assert abs(w-400)<15 and abs(d-300)<15 and 150<y<215
    hole='()=>__S.mesh.gaps.filter(g=>g.kind==="hole"&&g.dir[1]>.9&&g.size*__S.scale>100).length'; assert await g.evaluate(hole)==1; await g.click('[data-o=add]'); await g.click('#more'); await g.wait_for_function(IDLE+'&&__S.photos.length>32',timeout=240000); print('部屋',await g.inner_text('#err')); assert await g.evaluate(hole)==0; assert await g.evaluate('__S.mesh.gaps.some(g=>g.dir[1]<-.9)'),'写していない天井は欠落のまま残す'; await end(g)
async def camera(b,url):
    g=await page(b,url,permissions=['camera']); await g.click('#rec'); await g.wait_for_function('__C.on&&__C.kf.length>0',timeout=20000)
    n=await g.evaluate('__C.kf.length'); await g.click('#add'); await g.wait_for_function(f'__C.kf.length>{n}&&__C.kf.some(k=>k.must)',timeout=10000); 
    for s,c in[("__C.recess={need:54,done:false,at:[0,0,0]};__C.liveN=1e9",'54°以上'),("__C.recess=null;__C.kind='space'",'空間')]:
        await g.evaluate(s); await g.evaluate("c=>{ window.__cue=[]; new MutationObserver(()=>__cue.push(document.getElementById('cue').textContent)).observe(document.getElementById('cue'),{childList:true,characterData:true,subtree:true}); __cue.push(document.getElementById('cue').textContent); }",c); await g.wait_for_function('c=>__cue.some(t=>t.includes(c))',arg=c,timeout=15000)
    await g.click('#bQuit'); assert await g.is_visible('#intro') and not await g.evaluate('__C.on||!!__C.stream'); print('撮影の開始、くぼみと空間の誘導、追加、破棄: OK'); await end(g)
async def main():
    url=sys.argv[1] if len(sys.argv)>1 else None
    if not url:
        s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=str(root/'docs'))); threading.Thread(target=s.serve_forever,daemon=True).start(); url=f'http://localhost:{s.server_port}/repo/'
    async with async_playwright() as p:
        arg=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']; b=await p.chromium.launch(executable_path=os.environ.get('CHROME'),args=arg); film=tempfile.NamedTemporaryFile(suffix='.mjpeg')
        for i in range(17,29): film.write((root/f'docs/box/{i}.jpg').read_bytes()*10)
        film.flush(); b2=await p.chromium.launch(executable_path=os.environ.get('CHROME'),args=arg+['--use-file-for-fake-video-capture='+film.name])
        await camera(b,url); await asyncio.gather(demo(b,url),box(b2,url),room(b,url)); await b.close(); await b2.close(); print('OK')
asyncio.run(main())
