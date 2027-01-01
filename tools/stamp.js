// node tools/stamp.js : docs/sw.js の版を、保存するファイルの中身に合わせる。--check なら合っているかだけを調べる
const fs=require('fs'),path=require('path'),D=path.join(__dirname,'../docs/'),f=D+'sw.js',s=fs.readFileSync(f,'utf8');
const files=JSON.parse(s.match(/const FILES=(\[.*?\]);/)[1].replace(/'/g,'"')),v=require('crypto').createHash('sha256').update(Buffer.concat(files.map(p=>fs.readFileSync(D+p)))).digest('hex').slice(0,12),now=s.match(/const VERSION='(.*?)'/)[1];
const lack=[...fs.readdirSync(D+'js').map(n=>'js/'+n),...fs.readdirSync(D+'icon').map(n=>'icon/'+n)].filter(n=>!files.includes(n)); if(lack.length){ console.error('sw.jsのFILESに無い: '+lack); process.exit(1); }
// 同じファイルに同名の関数があると、後の方が黙って上書きする
for(const p of files.filter(p=>p.endsWith('.js'))){ const n=[...fs.readFileSync(D+p,'utf8').matchAll(/^(?:.*[;}] *)?(?:async )?function ([\w$]+)\(/gm)].map(m=>m[1]),d=n.filter((x,i)=>n.indexOf(x)!==i); if(d.length){ console.error(`${p}に同名の関数がある: ${d}`); process.exit(1); } }
if(process.argv[2]==='--check'){ if(v!==now){ console.error(`版が古い（${now} → ${v}）。node tools/stamp.js を実行する`); process.exit(1); } console.log('オフラインの版 '+v+': OK'); }
else{ fs.writeFileSync(f,s.replace(/const VERSION='.*?'/,`const VERSION='${v}'`)); console.log(v); }
