const fs=require('fs'); const j=JSON.parse(fs.readFileSync('D:/workspace/_snowfield_review_20261214/b-stage/baseline/baseline-traces.generated.json','utf8'));
let sizes={units:0, orders:0, unitOrders:0, runtime:0, other:0, samples:0};
for(const t of j.traces){for(const s of t.samples){sizes.samples++; sizes.units+=JSON.stringify(s.units).length; sizes.orders+=JSON.stringify(s.orders).length; sizes.unitOrders+=JSON.stringify(s.unitOrders).length; sizes.runtime+=JSON.stringify(s.runtime).length; sizes.other+=JSON.stringify({commanders:s.commanders,commandersOrders:s.commanderOrders}).length;}}
console.log(sizes);
