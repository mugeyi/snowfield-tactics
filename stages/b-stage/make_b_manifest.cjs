const fs=require('fs'),path=require('path'),crypto=require('crypto');
const root='D:/workspace/_snowfield_review_20261214';
const files=['B阶段_可信评测器交付报告_20261214.md','b-stage/targeted_verification.mjs','b-stage/measure_overhead.mjs','b-stage/identity_check.mjs','b-stage/verify_evidence_manifest.cjs','b-stage/check_report_links.cjs','b-stage/上一轮审阅证据包_原样_20261214.zip'];
function walk(dir,rel){ for(const ent of fs.readdirSync(dir,{withFileTypes:true})){ const p=path.join(dir,ent.name); if(ent.isDirectory()) walk(p,rel); else files.push(rel+'/'+ent.name); } }
walk(path.join(root,'b-stage/raw'),'b-stage/raw');
walk(path.join(root,'b-stage/patches'),'b-stage/patches');
walk(path.join(root,'b-stage/baseline'),'b-stage/baseline');
const unique=[...new Set(files)].sort();
const lines=[]; for(const rel of unique){const buf=fs.readFileSync(path.join(root,rel)); lines.push(crypto.createHash('sha256').update(buf).digest('hex')+'  '+rel);}
fs.writeFileSync(path.join(root,'b-stage/MANIFEST.sha256'),lines.join('\n')+'\n');
console.log('entries',lines.length); console.log(lines.slice(0,5).join('\n'));
