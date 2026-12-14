const fs=require('fs'),path=require('path');
const root='D:/workspace/_snowfield_review_20261214';
const report=path.join(root,'B阶段_可信评测器交付报告_20261214.md');
const text=fs.readFileSync(report,'utf8');
const links=[...text.matchAll(/\]\(([^)]+)\)/g)].map(m=>m[1]).filter(x=>!/^[a-z]+:\/\//i.test(x)&&!x.startsWith('#'));
const missing=[]; for(const l of links){ const clean=l.split('#')[0]; if(!fs.existsSync(path.join(root,clean))) missing.push(l); }
console.log(JSON.stringify({links:links.length,missing},null,2));
