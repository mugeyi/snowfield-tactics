import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import {execFileSync} from 'node:child_process';
const target='d06d0711e04660516a95bcfe47511987ac68574b8d0936d3bdbfe27f6b46e27a';
const roots=['D:/workspace/_snowfield_review_20261214/repo','D:/workspace/_snowfield_review_20261214/analysis'];
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
let hits=[]; let n=0;
function walk(dir){ for(const e of fs.readdirSync(dir,{withFileTypes:true})){ if(e.name==='.git') continue; const p=path.join(dir,e.name); if(e.isDirectory()) walk(p); else { n++; const b=fs.readFileSync(p); if(sha(b)===target) hits.push('raw:'+p); const s=b.toString('utf8'); if(s.includes('\r\n')){ const lf=Buffer.from(s.replace(/\r\n/g,'\n')); if(sha(lf)===target) hits.push('lf:'+p); } } } }
for(const root of roots){ if(fs.existsSync(root)) walk(root); }
// all git blobs at all commits in the repo clone
const repo='D:/workspace/_snowfield_review_20261214/repo';
const lines=execFileSync('git',['-C',repo,'rev-list','--objects','--all']).toString().split('\n').filter(Boolean);
let blobs=0;
for(const line of lines){ const m=line.match(/^([0-9a-f]{40}) (.+)$/); if(!m) continue; const typ=execFileSync('git',['-C',repo,'cat-file','-t',m[1]]).toString().trim(); if(typ!=='blob') continue; blobs++; const b=execFileSync('git',['-C',repo,'cat-file','-p',m[1]],{maxBuffer:20_000_000}); if(sha(b)===target) hits.push('gitblob:'+m[1]+':'+m[2]); const s=b.toString('utf8'); if(s.includes('\r\n')){ const lf=Buffer.from(s.replace(/\r\n/g,'\n')); if(sha(lf)===target) hits.push('gitblob-lf:'+m[1]+':'+m[2]); } }
console.log('files_scanned',n,'git_blobs_scanned',blobs,'hits',hits.length);
for(const h of hits) console.log(h);
