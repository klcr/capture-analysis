# pip install playwright && playwright install chromium ; python3 test/browser.py [URL]
import asyncio, functools, http.server, os, pathlib, sys, threading
from playwright.async_api import async_playwright
root=pathlib.Path(__file__).resolve().parent.parent
class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self,p): return super().translate_path(p.replace('/repo/','/',1))  # Pagesと同じく /リポジトリ名/ の下で配信
    def log_message(self,*a): pass
async def main():
    url=sys.argv[1] if len(sys.argv)>1 else None
    if not url:
        s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=str(root/'docs'))); threading.Thread(target=s.serve_forever,daemon=True).start(); url=f'http://localhost:{s.server_port}/repo/'
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get('CHROME'),args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        g=await b.new_page(viewport={'width':390,'height':844}); errs=[]; g.on('pageerror',lambda e:errs.append(str(e)))
        await g.goto(url); await g.select_option('#q','0'); await g.click('#demo')
        await g.wait_for_function("__S.views.length>0||!document.getElementById('err').hidden",timeout=180000)
        cams=await g.inner_text('#rC'); note=await g.inner_text('#fN'); print(cams,note,sep='\n')
        async with g.expect_download() as d: await g.click('#ply')
        size=pathlib.Path(await (await d.value).path()).stat().st_size; print('PLY zip',size)
        a,n=map(int,cams.split('/')); assert not errs,errs; assert a>=n*.8; assert '縮尺は加速度から決めた' in note; assert size>1e5
        assert await g.evaluate('document.documentElement.scrollWidth<=innerWidth'); await b.close(); print('OK')
asyncio.run(main())
