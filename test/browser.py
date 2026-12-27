# pip install playwright && playwright install chromium ; python3 test/browser.py [URL]
# 模擬撮影、箱と部屋のサンプル、カメラ撮影の開始と誘導を検査する
import asyncio, functools, http.server, json, os, pathlib, struct, sys, threading
from playwright.async_api import async_playwright
root=pathlib.Path(__file__).resolve().parent.parent
class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self,p): return super().translate_path(p.replace('/repo/','/',1))  # Pagesと同じく /リポジトリ名/ の下で配信
    def log_message(self,*a): pass
DONE="__S.views.length>0&&!__S.busy||!document.getElementById('err').hidden"
# 周回の中心の軸で内底の高さを、まわりで縁の高さを測り、くぼみの深さ(cm)を返す。軸の上に底より高い面があれば口がふさがっている
DEPTH='''()=>{ const S=__S,k=S.scale,P=S.mesh.pos,c=S.info.cams.slice(0,16).map(c=>[0,2].map(j=>-(c.R[j]*c.t[0]+c.R[3+j]*c.t[1]+c.R[6+j]*c.t[2]))),m=[0,1].map(j=>c.reduce((s,p)=>s+p[j],0)/c.length),a=[],b=[];
 for(let i=0;i<P.length;i+=3){ const r=Math.hypot(P[i]-m[0],P[i+2]-m[1])*k; if(r<1.3)a.push(P[i+1]*k); if(r<14)b.push(P[i+1]*k); } a.sort((x,y)=>x-y); b.sort((x,y)=>x-y); const f=a[a.length>>1]; return{depth:b[b.length*.99|0]-f,above:a.filter(v=>v>f+1).length,n:a.length}; }'''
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
async def box(b,url):
    g=await page(b,url); await g.click('#bSet'); await g.select_option('#q','0'); await g.click('#shX'); await g.click('#bLoad'); await g.click('#sampleB')
    await g.wait_for_function(DONE,timeout=240000); assert await g.evaluate('!!__S.mesh'),await g.inner_text('#err'); r=await g.evaluate(DEPTH); print(f"箱の内側の深さ {r['depth']:.2f}cm（正解11.4cm） 口をふさぐ点 {r['above']}"); assert abs(r['depth']-11.4)<.6 and r['above']==0 and r['n']>5
    await g.click('[data-o=info]'); t=await g.inner_text('#rR'); print('箱',await g.inner_text('#rK'),t); assert '撮影済み' in t and await g.inner_text('#rK')=='対象'
    await g.click('[data-o=range]'); await g.evaluate("()=>{const r=document.getElementById('rng');r.value=60;r.oninput()}"); v=await g.evaluate('__S.mesh.vx'); await g.click('#redo'); await g.wait_for_function('!__S.busy',timeout=90000); assert await g.evaluate('__S.mesh.vx')<=v
    for t in '5324': await g.click(f'#tabs [data-n="{t}"]')
    await end(g)
# 部屋の内寸(cm)。面の頂点の端から2%の位置の差で測る。写真に天井は無く、写るのは高さ約210cmまで。それを超えたら、見ていない面を作っている
SIZE='()=>{ const k=__S.scale,P=__S.mesh.pos; return[0,1,2].map(j=>{ const a=[]; for(let i=j;i<P.length;i+=3)a.push(P[i]*k); a.sort((x,y)=>x-y); return a[a.length*.98|0]-a[a.length*.02|0]; }); }'
async def room(b,url):
    g=await page(b,url); await g.click('#bSet'); await g.select_option('#q','0'); await g.click('#shX'); await g.click('#bLoad'); await g.click('#sampleR')
    await g.wait_for_function(DONE,timeout=300000); assert await g.evaluate('!!__S.mesh'),await g.inner_text('#err'); await g.click('[data-o=info]'); assert await g.inner_text('#rK')=='空間'; x,y,z=await g.evaluate(SIZE); w,d=max(x,z),min(x,z); print('部屋 空間',await g.inner_text('#rC'),f'水平 {w:.0f}×{d:.0f}cm（正解400×300cm）',f'高さ {y:.0f}cm（天井240cmは写っていない）'); assert abs(w-400)<15 and abs(d-300)<15 and 150<y<215; await end(g)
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
        b=await p.chromium.launch(executable_path=os.environ.get('CHROME'),args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
        await camera(b,url); await asyncio.gather(demo(b,url),box(b,url),room(b,url)); await b.close(); print('OK')
asyncio.run(main())
