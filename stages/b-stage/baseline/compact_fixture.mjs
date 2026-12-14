import fs from 'node:fs';
const src='D:/workspace/_snowfield_review_20261214/b-stage/baseline/baseline-traces.generated.json';
const dst='D:/workspace/_snowfield_review_20261214/b-stage/baseline/baseline-traces.compact.json';
const j=JSON.parse(fs.readFileSync(src,'utf8'));
const keep={ 'seed991200-apex-player-minimax-enemy':[1,600,1200,1800,2316], 'seed357108-muse070-player-apex-enemy':[1,600,1200,1800] };
for(const t of j.traces){ const ks=keep[t.id]; t.checkpoints=ks; t.samples=t.samples.filter(s=>ks.includes(s.tick)); }
fs.writeFileSync(dst, JSON.stringify(j));
console.log('size', fs.statSync(dst).size);
for(const t of j.traces) console.log(t.id, t.samples.map(s=>s.tick).join(','));
