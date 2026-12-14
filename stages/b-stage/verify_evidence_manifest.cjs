const fs=require('fs'),path=require('path'),crypto=require('crypto');
const root='D:/workspace/_snowfield_review_20261214';
const lines=fs.readFileSync(path.join(root,'evidence/MANIFEST.sha256'),'utf8').split(/\r?\n/).filter(Boolean);
let bad=0,ok=0; for(const line of lines){ const m=line.match(/^([0-9a-f]{64})\s+(.+)$/); if(!m){console.log('bad line',line);bad++;continue;} const p=path.join(root,m[2]); const h=crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); if(h!==m[1]){console.log('MISMATCH',m[2]);bad++;} else ok++; }
console.log(JSON.stringify({manifestEntries:lines.length,verified:ok,mismatches:bad,manifestFile:'evidence/MANIFEST.sha256'}));
