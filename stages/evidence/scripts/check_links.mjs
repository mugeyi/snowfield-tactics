import fs from 'node:fs'; import path from 'node:path';
const root='D:/workspace/_snowfield_review_20261214';
const md=[]; function walk(d){ for(const e of fs.readdirSync(d,{withFileTypes:true})){ const p=path.join(d,e.name); if(e.isDirectory()){ if(e.name==='repo'||e.name==='mirror.git'||e.name==='analysis') continue; walk(p); } else if(e.name.endsWith('.md')) md.push(p); } } walk(root);
let bad=0, count=0; for(const f of md){ const s=fs.readFileSync(f,'utf8'); const re=/\[[^\]]*\]\(([^)]+)\)/g; let m; while((m=re.exec(s))){ let t=m[1].trim(); if(/^(https?:|mailto:|#)/.test(t)) continue; t=t.split('#')[0]; if(!t) continue; const target=path.resolve(path.dirname(f), decodeURIComponent(t)); count++; if(!fs.existsSync(target)){ console.log('BROKEN', path.relative(root,f), '->', t); bad++; } } }
console.log('md_files',md.length,'local_links',count,'broken',bad);
