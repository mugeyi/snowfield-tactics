import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const root='D:/workspace/_snowfield_review_20261214';
const entries=[];
function add(rel){ const p=path.join(root,rel); entries.push({rel:rel.split(path.sep).join('/'),hash:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}); }
for(const f of ['雪原兵符_接手审阅与长期路线图.md','审阅补充_20261214.md','问题登记与合并清单_20261214.md','最小评测器修复方案_20261214.md','定向验证与小型基线计划_20261214.md']) add(f);
function walk(dir,relDir){ for(const e of fs.readdirSync(dir,{withFileTypes:true})){ const p=path.join(dir,e.name), rel=path.join(relDir,e.name); if(e.isDirectory()) walk(p,rel); else if(e.name!=='MANIFEST.sha256') { add(rel); } } }
walk(path.join(root,'evidence'),'evidence');
entries.sort((a,b)=>a.rel.localeCompare(b.rel));
const lines=entries.map(e=>`${e.hash}  ${e.rel}`);
fs.writeFileSync(path.join(root,'evidence','MANIFEST.sha256'),lines.join('\n')+'\n');
console.log('entries',entries.length); console.log(lines.slice(0,8).join('\n'));
