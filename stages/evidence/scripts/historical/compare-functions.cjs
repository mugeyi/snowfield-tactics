const fs=require('fs');
function extract(file){
  const s=fs.readFileSync(file,'utf8');
  const re=/^function\s+([A-Za-z0-9_$]+)\s*\(/gm; let m; const out={};
  while((m=re.exec(s))){
    let start=m.index, i=s.indexOf('{',m.index), depth=0, k=i;
    for(;k<s.length;k++){ if(s[k]==='{')depth++; else if(s[k]==='}'){depth--; if(depth===0)break;} }
    out[m[1]]=s.slice(start,k+1);
  }
  return out;
}
const a=extract(process.argv[2]), b=extract(process.argv[3]);
const norm=x=>x.replace(/\s+/g,' ').replace(/\s*([{}();,+\-*\/=<>!&|?:\[\]])\s*/g,'$1').trim();
const common=Object.keys(a).filter(k=>b[k]);
let same=[],diff=[];
for(const k of common){ (norm(a[k])===norm(b[k])?same:diff).push(k); }
console.log('functions A',Object.keys(a).length,'B',Object.keys(b).length,'common',common.length,'same',same.length,'diff',diff.length);
console.log('DIFF:',diff.join(', '));
console.log('ONLY WEB:',Object.keys(b).filter(k=>!a[k]).join(', '));
console.log('ONLY KIT:',Object.keys(a).filter(k=>!b[k]).join(', '));
