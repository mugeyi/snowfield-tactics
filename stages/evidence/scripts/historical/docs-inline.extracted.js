<script>
(function(){
"use strict";
var veil=document.getElementById("loading-veil");
var loadText=document.getElementById("loading-text");
if(!window.THREE){
  loadText.textContent="三维引擎加载失败，请检查网络后刷新页面。";
  return;
}
try{
  var testCanvas=document.createElement("canvas");
  if(!(testCanvas.getContext("webgl2")||testCanvas.getContext("webgl"))){
    loadText.textContent="当前浏览器不支持 WebGL，无法呈现三维战场。请换用支持 WebGL 的浏览器打开。";
    return;
  }
}catch(e){
  loadText.textContent="当前浏览器不支持 WebGL，无法呈现三维战场。请换用支持 WebGL 的浏览器打开。";
  return;
}

/* ============ 数据与核心规则（与原版 unit-definitions / battle-core / tactics-core 一致） ============ */
var TYPE_ORDER=["spear","sword","archer","lancer","horsearcher"];
var TYPES={
  spear:{name:"长枪兵",glyph:"枪",role:"infantry",price:50,description:"五米长枪 · 盾 · 短剑",hp:95,speed:3.15,armor:0.16,shield:0.24,meleeRange:4.8,damage:14,attackInterval:0.92},
  sword:{name:"刀盾兵",glyph:"刀",role:"infantry",price:80,description:"重甲抗线 · 盾 · 刀",hp:172,speed:3.1,armor:0.46,shield:0.19,meleeRange:1.45,damage:20,attackInterval:0.8},
  archer:{name:"弓兵",glyph:"弓",role:"archer",price:56,description:"四十支箭 · 射程八十米",hp:68,speed:3.35,armor:0.08,shield:0.05,meleeRange:1.35,damage:9,attackInterval:1.1,rangedRange:80,ammo:40,arrowDamage:19,arrowInterval:2.1,projectileSpeed:48},
  lancer:{name:"枪骑兵",glyph:"骑",role:"cavalry",price:118,description:"长枪冲锋 · 刀盾",hp:132,speed:7,armor:0.25,shield:0.13,meleeRange:4.3,damage:18,chargeDamage:48,attackInterval:0.85,horse:true},
  horsearcher:{name:"弓骑兵",glyph:"骠",role:"cavalry",price:130,description:"四十支箭 · 骑射六十八米 · 疾驰游斗",hp:110,speed:6.2,armor:0.18,shield:0.09,meleeRange:1.5,damage:12,attackInterval:0.95,rangedRange:68,ammo:40,arrowDamage:15,arrowInterval:2,projectileSpeed:46,horse:true}
};
var DEFAULT_ROSTER={spear:8,sword:4,archer:6,lancer:2,horsearcher:1};
/* P2：主帅从单骑怪物改回指挥核心——常态约 37 DPS，纵马冲锋有加成但不再一人破军 */
var COMMANDER_STATS={name:"主帅",role:"commander",hp:210,speed:7.2,armor:0.34,shield:0.12,meleeRange:2.2,damage:26,chargeDamage:55,attackInterval:0.7,horse:true};
/* 亲卫护主：14 米内友军共同分担主帅所受伤害的一半（在格挡/护甲/侧背修正之后分摊）；
   主帅孤军深入时无人分担，仍可被猎杀。胜负应由军队与战术决定，而非隔阵狙帅。 */
var COMMANDER_GUARD={radius:14,share:0.5};
function commanderGuards(commander){
  if(!commander||commander.dead||typeof game==="undefined"||!game.units)return[];
  return game.units.filter(function(unit){
    return unit.side===commander.side&&unit.type!=="commander"&&!unit.dead
      &&distance2D(unit.pos,commander.pos)<=COMMANDER_GUARD.radius;
  });
}
var FORMATIONS={line:"横列",wedge:"楔形",square:"方阵",loose:"散阵"};
var GROUP_NAMES={all:"全军",infantry:"步兵",cavalry:"骑兵",spear:"长枪兵",sword:"刀盾兵",archer:"弓兵",lancer:"枪骑兵",horsearcher:"弓骑兵",commander:"主帅"};
var ACTION_NAMES={charge:"冲锋",line:"横列",hold:"坚守",skirmish:"游斗",flank:"侧击",focus:"合击",follow:"随我",regroup:"重整",volley:"齐射",ceasefire:"停射",move:"移动"};
var UNIT_COMMAND_LABELS={move:"移动到位置",advance:"持续前进",attackMove:"攻击前进",retreat:"撤退",holdPosition:"原地坚守",follow:"跟随主帅",regroup:"重新集结",charge:"冲锋",flank:"侧翼包抄",focus:"集中攻击",prioritize:"优先兵种",protect:"保护友军",pursue:"追击",stopPursuit:"停止追击",defendArea:"防守区域",volley:"齐射",fireAtWill:"连续射击",ceasefire:"停止射击"};
var UNIT_COMMANDS={
  move:{target:"position"},advance:{target:"position"},attackMove:{target:"position"},retreat:{target:"position"},
  holdPosition:{target:"none"},follow:{target:"none"},regroup:{target:"position"},charge:{target:"none"},
  flank:{target:"position"},focus:{target:"enemy"},prioritize:{target:"position"},protect:{target:"ally"},
  pursue:{target:"enemy"},stopPursuit:{target:"none"},defendArea:{target:"position"},volley:{target:"position"},
  fireAtWill:{target:"none"},ceasefire:{target:"none"}
};
/* 部署纵深：前排（枪骑 z=45）相距 90 米，弓兵相距 118 米，开局不在射程内，先机动后接战 */
var LANES={spear:{x:-8,z:51},sword:{x:7,z:50},archer:{x:0,z:59},lancer:{x:-24,z:45},horsearcher:{x:24,z:46}};
var TYPE_RANK={spear:0,sword:1,archer:2,lancer:3,horsearcher:4};

/* seeded RNG (mulberry32) — 同种子可复现 */
var rngState=1;
function seedRng(seed){rngState=(seed>>>0)||1;}
/* 新种子生成（真随机，只用于抽种子本身，不进战斗模拟） */
function randomSeed(exclude){
  var seed;
  do{seed=Math.floor(Math.random()*900000000)+1;}while(seed===exclude);
  return seed;
}
function normalizeSeed(value){
  var seed=Math.floor(Number(value));
  return isFinite(seed)?(seed>>>0):randomSeed();
}
function rng(){
  rngState=(rngState+0x6D2B79F5)>>>0;
  var t=rngState;
  t=Math.imul(t^(t>>>15),t|1);
  t^=t+Math.imul(t^(t>>>7),t|61);
  return ((t^(t>>>14))>>>0)/4294967296;
}
function clamp(v,min,max){return Math.max(min,Math.min(max,v));}
function distance2D(a,b){var dx=a.x-b.x,dz=a.z-b.z;return Math.hypot(dx,dz);}

function calculateDamage(damage,armor,randomValue){
  if(!isFinite(damage)||damage<=0)return 0;
  var safeArmor=isFinite(armor)?clamp(armor,0,0.95):0;
  var safeRandom=isFinite(randomValue)?clamp(randomValue,0,1):0.5;
  return damage*(0.84+safeRandom*0.32)*(1-safeArmor);
}
/* 朝向弧区：以防守者 facing 为准，攻击者方位点积 >0.5 为正面 120°，<-0.5 为背面 */
function arcDotTo(unit,fromPos){
  if(!unit||!fromPos)return 1;
  var dx=fromPos.x-unit.pos.x,dz=fromPos.z-unit.pos.z;
  var len=Math.hypot(dx,dz);
  if(len<0.0001)return 1;
  return (unit.facing.x*dx+unit.facing.z*dz)/len;
}
function arcName(arcDot){return arcDot>0.5?"front":arcDot<-0.5?"rear":"side";}
function flankFactor(kind,arc){
  if(kind==="charge")return 1;/* 冲锋方向性已在 evaluateChargeImpact 计入 */
  if(kind==="arrow")return arc==="rear"?1.15:1;
  return arc==="rear"?1.35:arc==="side"?1.15:1;
}
function blockChanceFor(defender,kind,arc){
  if(!defender||!(defender.shield>0))return 0;
  if((defender.guardBrokenT||0)>0)return 0;
  if(arc==="rear")return 0;
  if(kind==="arrow"&&arc!=="front")return 0;/* 箭矢只能举盾挡正面 */
  var chance=defender.shield*(arc==="front"?1:0.5);
  if(kind==="charge")chance*=0.45;
  /* 盾墙抗箭：刀盾正面举盾是全场最可靠的防箭手段，长枪盾次之；
     但箭从侧背来仍无从格挡，集火破防后盾墙也会崩 */
  if(kind==="arrow"&&arc==="front"){
    if(defender.type==="sword")chance*=2.2;
    else if(defender.type==="spear")chance*=1.35;
  }
  return Math.min(0.65,chance);
}
/* 拒马：长枪兵静止列阵超过 0.8 秒且正面对着来骑 */
function isBracedSpear(unit,fromPos){
  return !!unit&&unit.type==="spear"&&!unit.dead
    &&(unit.stillTime||0)>0.6&&(unit.speedCurrent||0)<0.9
    &&arcDotTo(unit,fromPos)>0.5;
}
function rollCombatDamage(defender,damage,opts){
  opts=opts||{};
  var kind=opts.kind||"melee";
  var arc=arcName(opts.arcDot==null?1:opts.arcDot);
  if(!defender||defender.dead)return{blocked:false,damage:0,defeated:!!(defender&&defender.dead),arc:arc,guardBreak:false};
  var blockChance=blockChanceFor(defender,kind,arc);
  if(blockChance>0&&rng()<blockChance){
    /* 格挡耗体力：重击耗得更多；体力见底即破防，2.5 秒无盾并踉跄 */
    /* 举盾挡箭耗力远小于硬接近战重击，盾墙能顶着箭雨推进；集火齐射仍可破防 */
    defender.blockStamina=(defender.blockStamina==null?100:defender.blockStamina)
      -(16+damage*0.7)*(kind==="arrow"?0.45:1);
    var guardBreak=false;
    if(defender.blockStamina<=0){
      defender.blockStamina=0;
      defender.guardBrokenT=2.5;
      defender.staggerT=Math.max(defender.staggerT||0,0.8);
      guardBreak=true;
    }
    return{blocked:true,damage:0,defeated:false,arc:arc,guardBreak:guardBreak};
  }
  var effectiveArmor=defender.armor||0;
  /* 正面盾墙对箭矢还有一层等效防护（盾面卸力）；侧背箭不享受 */
  if(kind==="arrow"&&arc==="front"){
    if(defender.type==="sword")effectiveArmor+=0.15;
    else if(defender.type==="spear")effectiveArmor+=0.08;
  }
  var applied=calculateDamage(damage*flankFactor(kind,arc),effectiveArmor,rng());
  return{blocked:false,damage:applied,defeated:defender.hp-applied<=0,arc:arc,guardBreak:false};
}
function resolveEffectiveOrder(orders,unit){
  if(!orders||!unit)return null;
  var keys=["all",unit.group,unit.type].filter(Boolean);
  var effective=null;
  for(var i=0;i<keys.length;i++){
    var candidate=orders[keys[i]];
    if(!candidate||typeof candidate.action!=="string")continue;
    var version=Number(candidate.version);
    if(!isFinite(version))continue;
    if(!effective||version>effective.version){
      effective={};for(var k in candidate)effective[k]=candidate[k];
      effective.key=keys[i];effective.version=version;
    }
  }
  return effective;
}
function setVersionedOrder(orders,group,action,target,version,issuedAt){
  var aliases={infantry:1,cavalry:1,spear:1,sword:1,archer:1,lancer:1,horsearcher:1,all:1};
  if(!orders||!aliases[group]||!action||!isFinite(version))return false;
  orders[group]={action:action,target:target||null,version:version,issuedAt:issuedAt||0};
  return true;
}
function makeFormationOffsets(count,formation){
  var safeCount=Math.max(0,Math.floor(Number(count)||0));
  var offsets=[];
  if(safeCount===0)return offsets;
  if(formation==="wedge"){
    var row=0,placed=0;
    while(placed<safeCount){
      var width=Math.min(safeCount-placed,row+1);
      for(var column=0;column<width;column++){
        offsets.push({x:(column-(width-1)/2)*1.75,z:row*1.9});
      }
      placed+=width;row++;
    }
    return offsets;
  }
  var columns,spacingX,spacingZ;
  if(formation==="square"){columns=Math.ceil(Math.sqrt(safeCount));spacingX=1.55;spacingZ=1.55;}
  else if(formation==="loose"){columns=Math.min(8,Math.max(3,Math.ceil(safeCount/4)));spacingX=3.1;spacingZ=3.0;}
  else{columns=Math.min(11,Math.max(2,Math.ceil(Math.sqrt(safeCount*2.4))));spacingX=1.75;spacingZ=1.9;}
  for(var index=0;index<safeCount;index++){
    var r=Math.floor(index/columns),c=index%columns;
    offsets.push({x:(c-(columns-1)/2)*spacingX,z:r*spacingZ});
  }
  return offsets;
}
function sortForFormation(units){
  return units.slice().sort(function(a,b){
    var td=(TYPE_RANK[a.type]==null?99:TYPE_RANK[a.type])-(TYPE_RANK[b.type]==null?99:TYPE_RANK[b.type]);
    if(td!==0)return td;
    var sd=(a.slot||0)-(b.slot||0);
    if(sd!==0)return sd;
    return a.id-b.id;
  });
}
function formationHomesAtCenter(units,center,formation,facingSign){
  var ordered=sortForFormation(units);
  var offsets=makeFormationOffsets(ordered.length,formation);
  return ordered.map(function(unit,index){
    return{unit:unit,x:center.x+offsets[index].x,z:center.z+offsets[index].z*(facingSign||1),formation:formation};
  });
}
function assignFormationHomes(units,formation,facingSign){
  if(!units.length)return[];
  var center=units.reduce(function(sum,u){sum.x+=u.pos.x;sum.z+=u.pos.z;return sum;},{x:0,z:0});
  center.x/=units.length;center.z/=units.length;
  return formationHomesAtCenter(units,center,formation,facingSign);
}
function unitCollisionRadius(unit){return unit.type==="commander"||unit.group==="cavalry"?0.56:0.4;}
function unitCollisionHeight(unit){return unit.type==="commander"||unit.group==="cavalry"?2.45:1.95;}
function arrowPointAt(start,end,arc,t){
  var c=clamp(t,0,1);
  return{x:start.x+(end.x-start.x)*c,y:start.y+(end.y-start.y)*c+Math.sin(c*Math.PI)*arc,z:start.z+(end.z-start.z)*c};
}
function segmentHitsUnit(start,end,unit){
  if(!unit||unit.dead)return null;
  var radius=unitCollisionRadius(unit);
  var dx=end.x-start.x,dz=end.z-start.z;
  var lenSq=dx*dx+dz*dz;
  var t=lenSq===0?0:((unit.pos.x-start.x)*dx+(unit.pos.z-start.z)*dz)/lenSq;
  t=clamp(t,0,1);
  var cx=start.x+dx*t,cz=start.z+dz*t;
  if(Math.hypot(cx-unit.pos.x,cz-unit.pos.z)>radius)return null;
  var y=start.y+(end.y-start.y)*t;
  if(y<0.04||y>unitCollisionHeight(unit))return null;
  return t;
}
function findArrowCollision(start,end,units,shooterSide){
  var hit=null;
  for(var i=0;i<units.length;i++){
    var unit=units[i];
    if(!unit||unit.dead||unit.side===shooterSide)continue;
    var t=segmentHitsUnit(start,end,unit);
    if(t!==null&&(!hit||t<hit.t))hit={unit:unit,t:t};
  }
  return hit;
}
function beginArrowShot(unit,arrowInterval){
  if(!unit||unit.dead||!(unit.ammo>0))return false;
  unit.ammo-=1;
  unit.attackTimer=arrowInterval*(0.88+rng()*0.24);
  return true;
}

/* spatial hash + collision (tactics-core) */
function SpatialHash(cellSize){this.cellSize=cellSize||2.4;this.cells=new Map();}
SpatialHash.prototype.key=function(x,z){return Math.floor(x/this.cellSize)+","+Math.floor(z/this.cellSize);};
SpatialHash.prototype.rebuild=function(units){
  this.cells.clear();
  for(var i=0;i<units.length;i++){
    var unit=units[i];
    if(!unit||unit.dead)continue;
    var key=this.key(unit.pos.x,unit.pos.z);
    var bucket=this.cells.get(key);
    if(!bucket){bucket=[];this.cells.set(key,bucket);}
    bucket.push(unit);
  }
  return this;
};
SpatialHash.prototype.queryCircle=function(x,z,radius){
  var minX=Math.floor((x-radius)/this.cellSize),maxX=Math.floor((x+radius)/this.cellSize);
  var minZ=Math.floor((z-radius)/this.cellSize),maxZ=Math.floor((z+radius)/this.cellSize);
  var found=[],seen=new Set();
  for(var cx=minX;cx<=maxX;cx++)for(var cz=minZ;cz<=maxZ;cz++){
    var bucket=this.cells.get(cx+","+cz);
    if(!bucket)continue;
    for(var i=0;i<bucket.length;i++){
      var unit=bucket[i];
      if(seen.has(unit.id))continue;
      seen.add(unit.id);
      var dx=unit.pos.x-x,dz=unit.pos.z-z;
      if(dx*dx+dz*dz<=radius*radius)found.push(unit);
    }
  }
  return found;
};
SpatialHash.prototype.nearest=function(x,z,maxDistance,predicate){
  var centerX=Math.floor(x/this.cellSize),centerZ=Math.floor(z/this.cellSize);
  var maxRing=Math.ceil(maxDistance/this.cellSize);
  var best=null,bestDistance=maxDistance;
  for(var ring=0;ring<=maxRing;ring++){
    var minX=centerX-ring,maxX=centerX+ring,minZ=centerZ-ring,maxZ=centerZ+ring;
    var cells=[];
    if(ring===0)cells.push([centerX,centerZ]);
    else{
      for(var cx=minX;cx<=maxX;cx++){cells.push([cx,minZ]);cells.push([cx,maxZ]);}
      for(var cz=minZ+1;cz<maxZ;cz++){cells.push([minX,cz]);cells.push([maxX,cz]);}
    }
    for(var ci=0;ci<cells.length;ci++){
      var bucket=this.cells.get(cells[ci][0]+","+cells[ci][1]);
      if(!bucket)continue;
      for(var i=0;i<bucket.length;i++){
        var unit=bucket[i];
        if(!predicate(unit))continue;
        var d=Math.hypot(unit.pos.x-x,unit.pos.z-z);
        if(d<bestDistance){best=unit;bestDistance=d;}
      }
    }
    if(best&&ring*this.cellSize>bestDistance)break;
  }
  return best?{unit:best,distance:bestDistance}:{unit:null,distance:Infinity};
};
function collisionMass(unit){
  if(unit.group==="cavalry"&&(unit.speedCurrent||0)>4.5)return 3.2;/* 疾驰骑兵动量 */
  if(unit.group==="cavalry"||unit.type==="commander")return 1.8;
  return 1;
}
function computeCollisionCorrections(units){
  var hash=new SpatialHash(2.4).rebuild(units);
  var corrections=new Map();
  for(var ui=0;ui<units.length;ui++){
    var unit=units[ui];
    if(unit.dead)continue;
    var unitRadius=unitCollisionRadius(unit);
    var neighbors=hash.queryCircle(unit.pos.x,unit.pos.z,1.8);
    for(var ni=0;ni<neighbors.length;ni++){
      var other=neighbors[ni];
      if(other.id<=unit.id||other.dead)continue;
      var dx=other.pos.x-unit.pos.x,dz=other.pos.z-unit.pos.z;
      var distance=Math.hypot(dx,dz);
      var sameSide=unit.side===other.side;
      var bothCavalry=unit.group==="cavalry"&&other.group==="cavalry";
      /* 同侧骑兵保持更大间距，避免撞成一团原地转圈 */
      var required=(unitRadius+unitCollisionRadius(other))
        *(sameSide?(bothCavalry?1.45:1.05):0.96);
      if(distance>=required)continue;
      var nx,nz;
      if(distance>0.0001){nx=dx/distance;nz=dz/distance;}
      else{
        var angle=((unit.id*37+other.id*71)%360)*Math.PI/180;
        nx=Math.cos(angle);nz=Math.sin(angle);distance=0;
      }
      /* 推挤按动量分配：疾驰的枪骑撞开轻步兵与友军，自己几乎不被顶停；
         静止步兵之间仍近似均分 */
      var unitMass=collisionMass(unit),otherMass=collisionMass(other);
      var overlap=(required-distance)*1.08;
      var unitPush=overlap*otherMass/(unitMass+otherMass);
      var otherPush=overlap*unitMass/(unitMass+otherMass);
      var uc=corrections.get(unit.id)||{dx:0,dz:0};
      var oc=corrections.get(other.id)||{dx:0,dz:0};
      uc.dx-=nx*unitPush;uc.dz-=nz*unitPush;
      oc.dx+=nx*otherPush;oc.dz+=nz*otherPush;
      corrections.set(unit.id,uc);corrections.set(other.id,oc);
    }
  }
  return{corrections:corrections};
}
function applyCollisionCorrections(units,result,maxDisplacement){
  for(var i=0;i<units.length;i++){
    var unit=units[i];
    if(unit.dead)continue;
    var correction=result.corrections.get(unit.id);
    if(!correction)continue;
    var magnitude=Math.hypot(correction.dx,correction.dz);
    if(magnitude<0.0001)continue;
    var scale=Math.min(1,maxDisplacement/magnitude);
    unit.pos.x=clamp(unit.pos.x+correction.dx*scale,-87,87);
    unit.pos.z=clamp(unit.pos.z+correction.dz*scale,-87,87);
  }
}
function calculateFormationQuality(units){
  var active=units.filter(function(u){return !u.dead&&u.formationTarget;});
  if(!active.length)return 1;
  var total=0;
  for(var i=0;i<active.length;i++)total+=Math.hypot(active[i].pos.x-active[i].formationTarget.x,active[i].pos.z-active[i].formationTarget.z);
  return clamp(1-(total/active.length)/12,0,1);
}
/* prepare 为攻击前摇，约占攻击间隔 40%；命中在出手瞬间按距离+朝向扇区判定 */
var WEAPON_RULES={
  spear:{reach:4.8,prepare:0.37,closeRange:1.9,closeDamageFactor:0.58,disorderThreshold:0.62,disorderDamageFactor:0.7},
  sword:{reach:1.45,prepare:0.29},
  archer:{reach:1.35,prepare:0.44},
  lancer:{mountedReach:4.3,dismountedReach:1.45,prepare:0.34},
  horsearcher:{reach:1.5,prepare:0.38},
  commander:{reach:2.2,prepare:0.22}
};
function weaponReach(unit){
  if(unit.type==="lancer"){
    return unit.chargePhase==="charging"||unit.chargePhase==="impact"?WEAPON_RULES.lancer.mountedReach:WEAPON_RULES.lancer.dismountedReach;
  }
  var rules=WEAPON_RULES[unit.type];
  return (rules&&rules.reach)||unit.meleeRange||1.4;
}
function createPreparedAttack(unit,target,distance,formationQuality){
  if(!unit||!target||unit.dead||target.dead)return null;
  var rules=WEAPON_RULES[unit.type]||WEAPON_RULES.commander;
  var reach=weaponReach(unit);
  if(distance>reach)return null;
  var damageFactor=1;
  if(unit.type==="spear"&&distance<rules.closeRange)damageFactor*=rules.closeDamageFactor;
  if(unit.type==="spear"&&formationQuality<rules.disorderThreshold)damageFactor*=rules.disorderDamageFactor;
  if(unit.type==="spear"&&target.group==="cavalry"&&formationQuality>0.55)damageFactor*=1.25;
  if(unit.type==="lancer"&&unit.chargePhase!=="charging"&&unit.chargePhase!=="impact")damageFactor*=0.72;
  if(unit.type==="commander"&&(unit.speedCurrent||0)>4.5)
    damageFactor*=Math.min(1.35,1+(unit.speedCurrent-4.5)*0.1);/* 主帅纵马冲锋动量（P2 上限 1.35） */
  var prepared=rules.prepare||0.12;
  return{targetId:target.id,remaining:prepared,reach:reach,damage:unit.damage*damageFactor};
}
function resolvePreparedAttack(pending,attacker,target,distance){
  if(!pending||!attacker||!target||attacker.dead||target.dead)return{hit:false,damage:0,whiff:false};
  if(distance>pending.reach*1.08)return{hit:false,damage:0,whiff:true};
  if(arcDotTo(attacker,target.pos)<0.64)return{hit:false,damage:0,whiff:true};/* 出手瞬间目标不在正面 100° 扇区 */
  return{hit:true,damage:pending.damage,whiff:false};
}
function initializeChargeState(unit){
  if(!unit||unit.type!=="lancer")return;
  if(unit.chargePhase==null)unit.chargePhase="ready";
  if(unit.chargePhaseTime==null)unit.chargePhaseTime=0;
  if(unit.chargeCooldown==null)unit.chargeCooldown=0;
  if(unit.chargeDistance==null)unit.chargeDistance=0;
  if(unit.chargeImpacts==null)unit.chargeImpacts=0;
  if(unit.chargeAttempts==null)unit.chargeAttempts=0;
}
function advanceChargeState(unit,opts,dt){
  if(!unit||unit.type!=="lancer"||unit.dead)return"unavailable";
  initializeChargeState(unit);
  unit.chargeCooldown=Math.max(0,unit.chargeCooldown-dt);
  unit.chargePhaseTime=Math.max(0,unit.chargePhaseTime-dt);
  var chargeOrdered=opts.orderAction==="charge"||opts.orderAction==="flank";
  if(unit.chargePhase==="recovering"){
    if(unit.chargePhaseTime<=0)unit.chargePhase="ready";
    return unit.chargePhase;
  }
  if(!chargeOrdered||!opts.targetAlive){
    if(unit.chargePhase==="charging"||unit.chargePhase==="accelerating"){
      unit.chargePhase="recovering";unit.chargePhaseTime=0.7;
    }else if(unit.chargePhase!=="impact")unit.chargePhase="ready";
    return unit.chargePhase;
  }
  if(unit.chargePhase==="ready"){
    if(unit.chargeCooldown<=0&&opts.distanceToTarget>7){
      unit.chargePhase="accelerating";unit.chargePhaseTime=1.1;
      unit.chargeDistance=0;unit.chargeImpacts=0;unit.chargeAttempts+=1;
    }
  }else if(unit.chargePhase==="accelerating"){
    unit.chargeDistance+=Math.max(0,opts.speed)*dt;
    if(opts.speed>=4.35&&unit.chargeDistance>=4&&opts.distanceToTarget<=18){
      unit.chargePhase="charging";unit.chargePhaseTime=3.6;
    }else if(opts.speed<1.8&&unit.chargePhaseTime<=0){
      unit.chargePhase="recovering";unit.chargePhaseTime=0.65;
    }
  }else if(unit.chargePhase==="charging"){
    unit.chargeDistance+=Math.max(0,opts.speed)*dt;
    if(opts.distanceToTarget<=Math.max(2.2,weaponReach(unit)*0.88)){
      unit.chargePhase="impact";unit.chargePhaseTime=0;
    }else if(opts.speed<2.8||unit.chargePhaseTime<=0){
      unit.chargePhase="recovering";unit.chargePhaseTime=1.1;
    }
  }
  return unit.chargePhase;
}
function evaluateChargeImpact(attacker,target,opts){
  if(!attacker||!target||attacker.type!=="lancer"||attacker.chargeImpacts>0){
    return{allowed:false,damage:0,counterDamage:0,blocked:true,momentum:0,braced:false};
  }
  /* 动量：低速短冲约 40% 基础伤害，全速长距离加速至 130% */
  var momentum=clamp(0.4
    +0.5*clamp((attacker.speedCurrent||0)/6.65,0,1)
    +0.4*clamp((attacker.chargeDistance||0)/26,0,1),0.4,1.3);
  var base=attacker.chargeDamage*momentum;
  if(opts.braced){
    /* 拒马：冲锋伤害几乎被枪阵吃掉，骑兵自撞枪尖受反伤 */
    return{allowed:true,damage:base*0.12,
      counterDamage:base*0.5*(1-attacker.armor),
      blocked:true,braced:true,momentum:momentum};
  }
  var targetFactors={archer:1.65,horsearcher:1.35,sword:0.55,spear:0.42,lancer:0.62,commander:0.7};
  var targetFactor=targetFactors[target.type]||0.8;
  var frontFactor=opts.targetFrontal?0.68:1.32;
  var formationFactor=target.type==="spear"
    ?0.45+(1-opts.targetFormationQuality)*0.55
    :0.72+(1-opts.targetFormationQuality)*0.42;
  var variance=0.9+rng()*0.2;
  var damage=base*targetFactor*frontFactor*formationFactor*variance;
  var spearRisk=target.type==="spear"&&opts.targetFrontal&&opts.targetFormationQuality>0.45;
  var counterDamage=spearRisk?base*0.35*opts.targetFormationQuality*(1-attacker.armor):0;
  return{allowed:true,damage:damage,counterDamage:counterDamage,
    blocked:target.type==="spear"&&opts.targetFormationQuality>0.55,
    braced:false,momentum:momentum};
}
function completeChargeImpact(unit){
  if(!unit)return;
  unit.chargeImpacts=(unit.chargeImpacts||0)+1;
  unit.chargeCooldown=5.5;
  unit.chargePhase="recovering";
  unit.chargePhaseTime=1.35;
}
function priorityBonus(type,priority){
  if(!priority||priority==="nearest")return 0;
  if(priority===type)return 100;
  if(priority==="infantry"&&(type==="spear"||type==="sword"))return 80;
  if(priority==="cavalry"&&(type==="lancer"||type==="horsearcher"))return 85;
  if(priority==="archer"&&(type==="archer"||type==="horsearcher"))return 75;
  return 0;
}
function selectPriorityTarget(shooter,candidates,priority,maxRange){
  var best=null,bestScore=Infinity;
  for(var i=0;i<candidates.length;i++){
    var target=candidates[i];
    if(!target||target.dead||target.side===shooter.side)continue;
    var distance=Math.hypot(target.pos.x-shooter.pos.x,target.pos.z-shooter.pos.z);
    if(distance>maxRange)continue;
    var score=distance-priorityBonus(target.type,priority)*0.9;
    if(score<bestScore){bestScore=score;best=target;}
  }
  return best;
}
function volleyShotDue(unit,order,now){
  if(!order||order.action!=="volley")return false;
  return now>=(Number(order.issuedAt)||0)+((Number(unit.slot)||0)%8)*0.11;
}
function gaussRng(){
  var u=0,v=0;
  while(!u)u=rng();
  while(!v)v=rng();
  return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);
}
/* 箭矢瞄准模型（物理落点）：按目标当前速度预判提前量，预判不完全（横向 85% / 径向 95%），
   瞄准误差随距离与目标速度增长，横向速度惩罚最重——疾驰横过的骑兵最难射中，
   静止或挤成一团停下的目标最好射中。射手自身移动不额外惩罚（后退放风筝不扣精度，
   克制来自目标速度本身）。校准（弓兵 40 米）：静止步兵约 94%，步兵正面推进约 71%，
   枪骑横向疾驰约 33%，枪骑迎面冲锋约 71%。 */
function computeArrowAim(shooterPos,target,projectileSpeed){
  var dx=target.pos.x-shooterPos.x,dz=target.pos.z-shooterPos.z;
  var distance=Math.hypot(dx,dz);
  var ux=distance>0.0001?dx/distance:0,uz=distance>0.0001?dz/distance:1;
  var px=-uz,pz=ux;/* 横向单位向量 */
  var vel=target.velocity||{x:0,z:0};
  var vRad=vel.x*ux+vel.z*uz;/* 径向速度：正为远离射手 */
  var vLat=vel.x*px+vel.z*pz;/* 横向速度 */
  var speed=Math.hypot(vel.x,vel.z);
  var duration=clamp(distance/projectileSpeed,0.16,1.25);
  var centerX=target.pos.x+(ux*vRad*0.95+px*vLat*0.85)*duration;
  var centerZ=target.pos.z+(uz*vRad*0.95+pz*vLat*0.85)*duration;
  var base=0.095+distance*0.0027;
  var sigmaLat=base+(0.065*Math.abs(vLat)+0.055*speed)*duration;
  var sigmaRad=base*0.8+0.045*Math.abs(vRad)*duration;
  var errLat=gaussRng()*sigmaLat,errRad=gaussRng()*sigmaRad;
  return{
    x:centerX+px*errLat+ux*errRad,
    z:centerZ+pz*errLat+uz*errRad,
    duration:duration,distance:distance
  };
}
function canShootAtAngle(unit,target){
  var dx=target.pos.x-unit.pos.x,dz=target.pos.z-unit.pos.z;
  var length=Math.hypot(dx,dz);
  var dot=length<0.0001?1:unit.facing.x*(dx/length)+unit.facing.z*(dz/length);
  /* 弓骑回马箭：鞍上扭身可向后射击，这是其游斗身份；步弓仍须大体面敌 */
  return dot>=(unit.type==="horsearcher"?-1:0.35);
}
function assessArmy(units,side){
  var alive=units.filter(function(u){return u.side===side&&!u.dead&&u.type!=="commander";});
  var enemy=units.filter(function(u){return u.side!==side&&!u.dead&&u.type!=="commander";});
  var countByType={},enemyCount={},centers={},hp=0,enemyHp=0;
  TYPE_ORDER.forEach(function(type){countByType[type]=0;enemyCount[type]=0;});
  alive.forEach(function(u){countByType[u.type]++;hp+=Math.max(0,u.hp);});
  enemy.forEach(function(u){enemyCount[u.type]++;enemyHp+=Math.max(0,u.hp);});
  TYPE_ORDER.forEach(function(type){
    var group=enemy.filter(function(u){return u.type===type;});
    centers[type]=group.length?{
      x:group.reduce(function(s,u){return s+u.pos.x;},0)/group.length,
      z:group.reduce(function(s,u){return s+u.pos.z;},0)/group.length,
      count:group.length
    }:null;
  });
  return{side:side,own:{total:alive.length,hp:hp,countByType:countByType},
    enemy:{total:enemy.length,hp:enemyHp,countByType:enemyCount,centers:centers},
    hpRatio:hp/Math.max(1,hp+enemyHp)};
}
function planCpuTactics(units,side,elapsed,formationQuality){
  var assessment=assessArmy(units,side);
  if(assessment.own.total===0||assessment.enemy.total===0)return{assessment:assessment,commands:[]};
  var commands=[];
  var enemy=assessment.enemy,own=assessment.own;
  var enemyCavalry=enemy.countByType.lancer+enemy.countByType.horsearcher;
  var ownSpear=own.countByType.spear;
  var ownInfantry=own.countByType.spear+own.countByType.sword;
  var ownArchers=own.countByType.archer;
  var ownCavalry=own.countByType.lancer+own.countByType.horsearcher;
  var weakEnemyType=["archer","horsearcher","sword","spear","lancer"]
    .filter(function(type){return enemy.countByType[type]>0;})
    .sort(function(a,b){return enemy.countByType[a]-enemy.countByType[b];})[0];
  var weakTarget=enemy.centers[weakEnemyType];
  var nearestCenter=Object.values(enemy.centers).filter(Boolean)
    .sort(function(a,b){return Math.hypot(a.x,a.z)-Math.hypot(b.x,b.z);})[0];
  if(formationQuality<0.48&&elapsed>5)commands.push({type:"order",group:"all",action:"regroup"});
  if(ownSpear>0){
    commands.push({type:"formation",group:"spear",formation:"line"});
    commands.push({type:"order",group:"spear",action:"hold"});
  }
  if(ownArchers>0){
    commands.push({type:"order",group:"archer",action:"volley",target:{
      x:(weakTarget&&weakTarget.x)||(nearestCenter&&nearestCenter.x)||0,
      z:(weakTarget&&weakTarget.z)||(nearestCenter&&nearestCenter.z)||0,
      priority:enemy.countByType.archer>0?"archer":enemyCavalry>0?"cavalry":"infantry"
    }});
  }
  if(own.countByType.sword>0){
    commands.push({type:"order",group:"sword",
      action:ownInfantry>enemyCavalry||assessment.hpRatio>0.55?"charge":"hold"});
  }
  if(ownCavalry>0&&weakTarget){
    commands.push({type:"order",group:"cavalry",action:"flank",target:{x:weakTarget.x,z:weakTarget.z}});
  }
  return{assessment:assessment,commands:commands};
}
function resolveUnitOrder(globalOrder,individualOrder,manuallyControlled){
  if(manuallyControlled&&individualOrder)return individualOrder;
  if(!individualOrder)return globalOrder;
  if(!globalOrder)return individualOrder;
  return individualOrder.version>globalOrder.version?individualOrder:globalOrder;
}
function cameraPose(focus,yaw,pitch,distance){
  var horizontal=Math.cos(pitch)*distance;
  return{
    position:{x:focus.x+Math.sin(yaw)*horizontal,y:focus.y+Math.sin(pitch)*distance+1.2,z:focus.z+Math.cos(yaw)*horizontal},
    target:{x:focus.x,y:focus.y+0.8,z:focus.z}
  };
}
function panCameraFocus(focus,deltaX,deltaY,yaw,scale){
  var s=scale||0.055;
  var rightX=Math.cos(yaw),rightZ=-Math.sin(yaw);
  var forwardX=-Math.sin(yaw),forwardZ=-Math.cos(yaw);
  return{x:focus.x-rightX*deltaX*s+forwardX*deltaY*s,y:focus.y,z:focus.z-rightZ*deltaX*s+forwardZ*deltaY*s};
}

/* ============ 场景 ============ */
var $=function(id){return document.getElementById(id);};
var canvas=$("battlefield");
var renderer=new THREE.WebGLRenderer({canvas:canvas,antialias:true,powerPreference:"high-performance"});
renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.75));
renderer.outputEncoding=THREE.sRGBEncoding;
var scene=new THREE.Scene();
scene.background=new THREE.Color(0xf8f8f4);
scene.fog=new THREE.Fog(0xf8f8f4,150,360);
var camera=new THREE.PerspectiveCamera(42,1,0.1,700);
scene.add(new THREE.HemisphereLight(0xffffff,0xdfe3e6,0.95));
var sun=new THREE.DirectionalLight(0xfff6e8,0.85);
sun.position.set(-30,55,35);
scene.add(sun);
var fill=new THREE.DirectionalLight(0xdfeaf5,0.3);
fill.position.set(40,25,-40);
scene.add(fill);

var world=new THREE.Group();scene.add(world);
var ground=new THREE.Mesh(
  new THREE.CircleGeometry(320,48),
  new THREE.MeshStandardMaterial({color:0xf9f9f5,roughness:1,metalness:0})
);
ground.rotation.x=-Math.PI/2;ground.position.y=-0.03;
world.add(ground);
var grid=new THREE.GridHelper(180,36,0xcfcfc8,0xe2e2dc);
grid.position.y=0.002;
grid.material.transparent=true;grid.material.opacity=0.16;grid.material.depthWrite=false;
world.add(grid);
/* 战场边界 */
(function(){
  var pts=[[-90,-90],[90,-90],[90,90],[-90,90],[-90,-90]].map(function(p){return new THREE.Vector3(p[0],0.03,p[1]);});
  var geo=new THREE.BufferGeometry().setFromPoints(pts);
  world.add(new THREE.Line(geo,new THREE.LineBasicMaterial({color:0xb8b4a6,transparent:true,opacity:0.7})));
  var mid=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-90,0.03,0),new THREE.Vector3(90,0.03,0)]);
  world.add(new THREE.Line(mid,new THREE.LineBasicMaterial({color:0xcac6b8,transparent:true,opacity:0.55})));
})();
/* 雪丘 / 松林 / 岩石（战场外围装饰） */
(function decorate(){
  var seed=987654321;
  function rand(){seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;}
  var driftGeo=new THREE.SphereGeometry(1,10,7);
  var driftMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:1,flatShading:true});
  var drifts=new THREE.InstancedMesh(driftGeo,driftMat,46);
  var m=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler(),v=new THREE.Vector3(),s=new THREE.Vector3();
  for(var i=0;i<46;i++){
    var ang=rand()*Math.PI*2,rad=104+rand()*130;
    v.set(Math.cos(ang)*rad,-0.25,Math.sin(ang)*rad);
    e.set(0,rand()*Math.PI,0);q.setFromEuler(e);
    s.set(7+rand()*15,1.1+rand()*2.2,5+rand()*10);
    m.compose(v,q,s);drifts.setMatrixAt(i,m);
  }
  world.add(drifts);
  var trunkGeo=new THREE.CylinderGeometry(0.14,0.2,1.1,6);
  var trunkMat=new THREE.MeshStandardMaterial({color:0x5d4a38,roughness:1,flatShading:true});
  var pineMat=new THREE.MeshStandardMaterial({color:0x47614f,roughness:1,flatShading:true});
  var snowMat=new THREE.MeshStandardMaterial({color:0xf4f7f5,roughness:1,flatShading:true});
  var coneGeo=new THREE.ConeGeometry(1,2.4,8);
  var N=90;
  var trunks=new THREE.InstancedMesh(trunkGeo,trunkMat,N);
  var conesLow=new THREE.InstancedMesh(coneGeo,pineMat,N);
  var conesHigh=new THREE.InstancedMesh(coneGeo,snowMat,N);
  for(var j=0;j<N;j++){
    var a2=rand()*Math.PI*2,r2=102+rand()*120;
    var x=Math.cos(a2)*r2,z=Math.sin(a2)*r2,sc=0.9+rand()*1.5;
    e.set(0,rand()*Math.PI,0);q.setFromEuler(e);
    v.set(x,0.55*sc,z);s.set(sc,sc,sc);m.compose(v,q,s);trunks.setMatrixAt(j,m);
    v.set(x,1.9*sc,z);s.set(1.5*sc,sc,1.5*sc);m.compose(v,q,s);conesLow.setMatrixAt(j,m);
    v.set(x,3.1*sc,z);s.set(1.0*sc,0.85*sc,1.0*sc);m.compose(v,q,s);conesHigh.setMatrixAt(j,m);
  }
  world.add(trunks);world.add(conesLow);world.add(conesHigh);
  var rockGeo=new THREE.DodecahedronGeometry(0.8,0);
  var rockMat=new THREE.MeshStandardMaterial({color:0xb9bcb4,roughness:1,flatShading:true});
  var rocks=new THREE.InstancedMesh(rockGeo,rockMat,36);
  for(var k=0;k<36;k++){
    var a3=rand()*Math.PI*2,r3=96+rand()*90;
    v.set(Math.cos(a3)*r3,0.15,Math.sin(a3)*r3);
    e.set(rand(),rand()*3,rand());q.setFromEuler(e);
    var rs=0.5+rand()*1.6;s.set(rs,rs*0.7,rs);
    m.compose(v,q,s);rocks.setMatrixAt(k,m);
  }
  world.add(rocks);
})();
/* 飘雪 */
var snowPoints,snowVel;
(function makeSnow(){
  var N=700,pos=new Float32Array(N*3);snowVel=new Float32Array(N);
  for(var i=0;i<N;i++){
    pos[i*3]=(Math.random()-0.5)*220;
    pos[i*3+1]=Math.random()*42;
    pos[i*3+2]=(Math.random()-0.5)*220;
    snowVel[i]=1.1+Math.random()*1.6;
  }
  var geo=new THREE.BufferGeometry();
  geo.setAttribute("position",new THREE.BufferAttribute(pos,3));
  snowPoints=new THREE.Points(geo,new THREE.PointsMaterial({color:0xffffff,size:0.32,transparent:true,opacity:0.75,depthWrite:false}));
  world.add(snowPoints);
})();
var battleLayer=new THREE.Group();world.add(battleLayer);
var projectileLayer=new THREE.Group();world.add(projectileLayer);
/* 目标标记 */
var targetMarker=new THREE.Group();
(function(){
  var ring=new THREE.Mesh(new THREE.RingGeometry(0.52,0.61,32),
    new THREE.MeshBasicMaterial({color:0xb18a48,transparent:true,opacity:0.9,side:THREE.DoubleSide,depthWrite:false}));
  ring.rotation.x=-Math.PI/2;ring.scale.setScalar(2.1);
  targetMarker.add(ring);
  [[-0.85,0,0.85,0],[0,-0.85,0,0.85]].forEach(function(p){
    var g=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p[0],0.035,p[1]),new THREE.Vector3(p[2],0.035,p[3])]);
    targetMarker.add(new THREE.Line(g,new THREE.LineBasicMaterial({color:0xb18a48,transparent:true,opacity:0.8})));
  });
  targetMarker.visible=false;
  world.add(targetMarker);
})();

/* ============ 角色模型（审核通过设定图风格：大圆白头 + 阵营罩袍 + 低多边形） ============ */
var GEO={};
function geo(key,make){if(!GEO[key])GEO[key]=make();return GEO[key];}
function boxGeo(w,h,d){return geo("b"+w+","+h+","+d,function(){return new THREE.BoxGeometry(w,h,d);});}
function sphGeo(r,w,h){return geo("s"+r+","+w+","+h,function(){return new THREE.SphereGeometry(r,w||12,h||9);});}
function cylGeo(rt,rb,h,seg){return geo("c"+rt+","+rb+","+h+","+seg,function(){return new THREE.CylinderGeometry(rt,rb,h,seg||10);});}
function coneGeo(r,h,seg){return geo("k"+r+","+h+","+seg,function(){return new THREE.ConeGeometry(r,h,seg||8);});}
function torGeo(r,t,seg){return geo("t"+r+","+t+","+seg,function(){return new THREE.TorusGeometry(r,t,8,seg||24);});}

var MAT={};
function mat(color,rough,metal){
  var key=color+"|"+(rough==null?0.85:rough)+"|"+(metal||0);
  if(!MAT[key])MAT[key]=new THREE.MeshStandardMaterial({color:color,roughness:rough==null?0.85:rough,metalness:metal||0,flatShading:true});
  return MAT[key];
}
/* 蓝方 #2f6fd0 / 红方 #c0392b，白灰描边，棕色皮具与战马 */
var PALETTES={
  player:{team:0x12457f,teamDark:0x0c2f57,teamLight:0x2f6fd0,trim:0xdfe5ec,horse:0x5d3a20,horseLight:0x73502e,horseDark:0x45301f,mane:0x2f2016},
  enemy:{team:0x7d190f,teamDark:0x521009,teamLight:0xb02a1c,trim:0xdfe5ec,horse:0x54341e,horseLight:0x684628,horseDark:0x3e2a1a,mane:0x2a1c12}
};
var HEAD_WHITE=0xe6ebf2,SLEEVE=0xdfe3e8,STEEL=0xc9ced4,STEEL_DARK=0x8d949b,
    WOOD=0x7a5c3e,WOOD_DARK=0x5d4630,LEATHER=0x573a22,BOOT=0x4a3018,
    LEG_DARK=0x3c4046,GOLD=0xd9a441,DARK=0x2c2c2a;

function mesh(geometry,material,x,y,z){
  var m=new THREE.Mesh(geometry,material);
  m.position.set(x||0,y||0,z||0);
  return m;
}

/* 合并静态零件（同材质）以减少绘制调用 */
function mergedParts(parts){
  var byMat=new Map();
  parts.forEach(function(part){
    if(!byMat.has(part.mat))byMat.set(part.mat,[]);
    byMat.get(part.mat).push(part);
  });
  var group=new THREE.Group();
  byMat.forEach(function(list,material){
    var positions=[],normals=[];
    list.forEach(function(part){
      var g=part.geo.index?part.geo.toNonIndexed():part.geo.clone();
      var m=new THREE.Matrix4().compose(
        new THREE.Vector3(part.p[0],part.p[1],part.p[2]),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(
          part.r?part.r[0]:0,part.r?part.r[1]:0,part.r?part.r[2]:0)),
        new THREE.Vector3(part.s?part.s[0]:1,part.s?part.s[1]:1,part.s?part.s[2]:1));
      g.applyMatrix4(m);
      var pa=g.attributes.position.array,na=g.attributes.normal.array;
      for(var i=0;i<pa.length;i++){positions.push(pa[i]);normals.push(na[i]);}
    });
    var merged=new THREE.BufferGeometry();
    merged.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
    merged.setAttribute("normal",new THREE.Float32BufferAttribute(normals,3));
    group.add(new THREE.Mesh(merged,material));
  });
  return group;
}
/* 大圆盾：阵营色盾面 + 白/金边 + 钢制盾脐（设定图刀盾兵） */
function makeRoundShield(pal,ornate){
  var g=new THREE.Group();
  var disc=mesh(cylGeo(0.43,0.43,0.06,20),mat(pal.team,0.7));
  disc.rotation.x=Math.PI/2;
  var rim=mesh(torGeo(0.43,0.035,24),mat(ornate?GOLD:pal.trim,0.55,ornate?0.5:0.05),0,0,0.02);
  var ring=mesh(torGeo(0.27,0.02,20),mat(pal.teamDark,0.7),0,0,0.035);
  var boss=mesh(sphGeo(0.09,10,8),mat(STEEL,0.35,0.7),0,0,0.05);
  boss.scale.z=0.6;
  g.add(disc);g.add(rim);g.add(ring);g.add(boss);
  return g;
}
function makeSword(len,ornate){
  var g=new THREE.Group();
  var blade=mesh(boxGeo(0.07,len,0.02),mat(STEEL,0.3,0.75),0,len/2+0.09,0);
  var tip=mesh(coneGeo(0.05,0.15,4),mat(STEEL,0.3,0.75),0,len+0.16,0);
  tip.scale.z=0.35;
  var guard=mesh(boxGeo(0.22,0.04,0.055),mat(ornate?GOLD:LEATHER,0.45,ornate?0.6:0.1),0,0.085,0);
  var grip=mesh(cylGeo(0.028,0.028,0.16,7),mat(LEATHER),0,0,0);
  var pommel=mesh(sphGeo(0.042,8,6),mat(ornate?GOLD:STEEL_DARK,0.4,0.6),0,-0.1,0);
  g.add(blade);g.add(tip);g.add(guard);g.add(grip);g.add(pommel);
  return g;
}
/* 长枪/骑枪：握点以下留 butt 段，枪头为扁叶形 */
function makeSpear(len,butt,pal,pennon){
  var g=new THREE.Group();
  var shaft=mesh(cylGeo(0.028,0.034,len,8),mat(WOOD_DARK,0.85),0,len/2-butt,0);
  var head=mesh(coneGeo(0.06,0.44,6),mat(STEEL,0.3,0.75),0,len-butt+0.18,0);
  head.scale.z=0.42;
  var collar=mesh(cylGeo(0.045,0.045,0.1,8),mat(STEEL_DARK,0.4,0.6),0,len-butt-0.06,0);
  g.add(shaft);g.add(head);g.add(collar);
  if(pennon){
    var flag=mesh(boxGeo(0.015,0.3,0.2),mat(pal.team,0.9),0,len-butt-0.32,0.11);
    flag.rotation.x=0.2;
    g.add(flag);
  }
  return g;
}
/* 弓：原点在握把，+y 为上弓臂，+z 为箭矢方向（弓腹朝前，弦在握把后方）。
   上下弓臂为可绕握把转动的两段式弓片，拉弓时向后弯曲；
   弓弦是两根可变形的细圆柱（弓梢 -> 搭箭点 -> 弓梢），随拉距形成 V 形。 */
var BOW_TIP_Y=0.66,BOW_TIP_Z=-0.17,BOW_DRAW_LEN=0.52;
var _segDir=new THREE.Vector3(),_segMid=new THREE.Vector3(),_upAxis=new THREE.Vector3(0,1,0);
function limbSegment(a,b,rBottom,rTop,material){
  var dir=new THREE.Vector3(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
  var len=dir.length();
  var seg=new THREE.Mesh(new THREE.CylinderGeometry(rTop,rBottom,len,7),material);
  seg.position.set((a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2);
  seg.quaternion.setFromUnitVectors(_upAxis,dir.normalize());
  return seg;
}
function updateSegment(seg,a,b){
  _segDir.set(b.x-a.x,b.y-a.y,b.z-a.z);
  var len=Math.max(_segDir.length(),0.0001);
  _segMid.set((a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2);
  seg.position.copy(_segMid);
  seg.scale.set(1,len,1);
  seg.quaternion.setFromUnitVectors(_upAxis,_segDir.normalize());
}
function makeBow(){
  var g=new THREE.Group();
  var wood=mat(WOOD_DARK,0.8),woodLight=mat(WOOD,0.8);
  /* 握把 + 弓把 */
  g.add(mesh(cylGeo(0.04,0.04,0.2,8),mat(LEATHER,0.85),0,0,0));
  g.add(mesh(boxGeo(0.055,0.3,0.07),wood,0,0,-0.035));
  function makeLimb(sign){
    var limb=new THREE.Group();
    var base=[0,sign*0.05,-0.02],mid=[0,sign*0.37,0.045],tip=[0,sign*BOW_TIP_Y,BOW_TIP_Z];
    limb.add(limbSegment(base,mid,0.036,0.028,wood));
    limb.add(limbSegment(mid,tip,0.028,0.015,woodLight));
    var cap=mesh(sphGeo(0.026,7,6),mat(LEATHER,0.85),tip[0],tip[1],tip[2]);
    limb.add(cap);
    g.add(limb);
    return limb;
  }
  var upper=makeLimb(1),lower=makeLimb(-1);
  var stringMat=mat(0xd8c9a3,0.9);
  var stringTop=new THREE.Mesh(cylGeo(0.009,0.009,1,5),stringMat);
  var stringBottom=new THREE.Mesh(cylGeo(0.009,0.009,1,5),stringMat);
  g.add(stringTop);g.add(stringBottom);
  return{group:g,upper:upper,lower:lower,stringTop:stringTop,stringBottom:stringBottom};
}
/* 按拉距更新弓片弯曲、弓弦 V 形与搭箭箭矢位置；返回搭箭点在弓局部坐标的 z */
var _tipTop=new THREE.Vector3(),_tipBottom=new THREE.Vector3(),_nockPoint=new THREE.Vector3(),_xAxis=new THREE.Vector3(1,0,0);
function setBowDraw(visual,draw,nocked){
  var parts=visual.bowParts;
  if(!parts)return BOW_TIP_Z;
  var bend=clamp(draw,-0.1,1)*0.24;
  parts.upper.rotation.x=-bend;
  parts.lower.rotation.x=bend;
  _tipTop.set(0,BOW_TIP_Y,BOW_TIP_Z).applyAxisAngle(_xAxis,-bend);
  _tipBottom.set(0,-BOW_TIP_Y,BOW_TIP_Z).applyAxisAngle(_xAxis,bend);
  var nockZ=BOW_TIP_Z-clamp(draw,-0.1,1)*BOW_DRAW_LEN;
  _nockPoint.set(0.02,0,nockZ);
  updateSegment(parts.stringTop,_tipTop,_nockPoint);
  updateSegment(parts.stringBottom,_tipBottom,_nockPoint);
  if(visual.arrowNock){
    visual.arrowNock.visible=!!nocked;
    visual.arrowNock.position.set(0.02,0,nockZ+0.37);
  }
  return nockZ;
}
function makeArrowMesh(){
  var g=new THREE.Group();
  var shaft=mesh(cylGeo(0.012,0.012,0.74,5),mat(WOOD),0,0,0);
  shaft.rotation.x=Math.PI/2;
  var head=mesh(coneGeo(0.032,0.12,5),mat(STEEL,0.3,0.7),0,0,0.42);
  head.rotation.x=Math.PI/2;
  var fletch=mesh(boxGeo(0.008,0.1,0.15),mat(0xe8e2d4,0.9),0,0,-0.31);
  var fletch2=mesh(boxGeo(0.1,0.008,0.15),mat(0xe8e2d4,0.9),0,0,-0.31);
  g.add(shaft);g.add(head);g.add(fletch);g.add(fletch2);
  return g;
}
/* 披风：上窄下宽的梯形，枢轴在肩部，可随速度飘扬 */
var capeGeoCache=null;
function capeGeometry(){
  if(capeGeoCache)return capeGeoCache;
  var shape=new THREE.Shape();
  shape.moveTo(-0.26,0);
  shape.lineTo(0.26,0);
  shape.lineTo(0.37,-0.92);
  shape.lineTo(0,-0.8);
  shape.lineTo(-0.37,-0.92);
  shape.closePath();
  capeGeoCache=new THREE.ExtrudeGeometry(shape,{depth:0.03,bevelEnabled:false});
  return capeGeoCache;
}
function makeCape(pal,ornate){
  var g=new THREE.Group();
  var cloth=mesh(capeGeometry(),mat(pal.team,0.95),0,0,-0.015);
  var trim=mesh(boxGeo(0.7,0.07,0.04),mat(ornate?GOLD:pal.trim,0.7,ornate?0.4:0),0,-0.86,0);
  trim.rotation.z=0.0;
  g.add(cloth);g.add(trim);
  return g;
}
/*
 * 人形主体（设定图共同语言）：
 * 大圆白头（步兵裸头 / 骑兵戴阵营色盔缨头盔）、短壮躯干 + 阵营色罩袍裙甲、
 * 肩甲、棕腰带灰带扣、白袖棕护臂、白手、深灰腿 + 棕长靴。
 * opts: helmet / ornate(主帅金饰) / quiver / cape
 */
function makeHumanoid(pal,opts){
  opts=opts||{};
  var ornate=!!opts.ornate;
  var root=new THREE.Group();          /* 脚底原点 */
  var hips=new THREE.Group();hips.position.y=0.80;root.add(hips);
  var torso=new THREE.Group();torso.position.y=0.05;hips.add(torso);
  var trimMat=mat(ornate?GOLD:pal.trim,ornate?0.45:0.75,ornate?0.55:0.05);
  /* 罩袍躯干（静态零件合并） */
  var torsoParts=[
    /* 罩袍主体：上窄下宽，裙摆及膝 */
    {geo:cylGeo(0.27,0.38,0.86,12),mat:mat(pal.team,0.85),p:[0,0.16,0],s:[1,1,0.74]},
    /* 胸甲隆起 */
    {geo:sphGeo(0.29,12,8),mat:mat(pal.team,0.8),p:[0,0.5,0.01],s:[0.98,0.62,0.66]},
    /* 肩甲 */
    {geo:sphGeo(0.19,12,8),mat:mat(pal.team,0.8),p:[-0.33,0.52,0],s:[1.0,0.62,1.05]},
    {geo:sphGeo(0.19,12,8),mat:mat(pal.team,0.8),p:[0.33,0.52,0],s:[1.0,0.62,1.05]},
    /* 肩甲下沿描边 */
    {geo:sphGeo(0.185,12,8),mat:trimMat,p:[-0.33,0.465,0],s:[1.01,0.4,1.06]},
    {geo:sphGeo(0.185,12,8),mat:trimMat,p:[0.33,0.465,0],s:[1.01,0.4,1.06]},
    /* 胸前竖饰条 */
    {geo:boxGeo(0.09,0.52,0.025),mat:trimMat,p:[0,0.3,0.215],r:[-0.1,0,0]},
    /* 裙摆描边 */
    {geo:cylGeo(0.385,0.39,0.07,12),mat:trimMat,p:[0,-0.245,0],s:[1,1,0.74]},
    /* 棕腰带 + 带扣 */
    {geo:cylGeo(0.335,0.345,0.12,12),mat:mat(LEATHER,0.85),p:[0,-0.02,0],s:[1,1,0.76]},
    {geo:boxGeo(0.13,0.1,0.035),mat:mat(STEEL_DARK,0.4,0.6),p:[0,-0.02,0.255]}
  ];
  if(ornate){
    /* 主帅金领 + 胸前金纹横饰 */
    torsoParts.push({geo:cylGeo(0.2,0.24,0.1,12),mat:trimMat,p:[0,0.62,0],s:[1,1,0.8]});
    torsoParts.push({geo:boxGeo(0.34,0.07,0.025),mat:trimMat,p:[0,0.46,0.2],r:[-0.16,0,0]});
  }
  torso.add(mergedParts(torsoParts));
  var cape=null;
  if(opts.cape){
    cape=makeCape(pal,ornate);
    cape.position.set(0,0.58,-0.22);
    cape.rotation.x=0.22;
    torso.add(cape);
  }
  if(opts.quiver){
    var quiver=new THREE.Group();
    var tube=mesh(cylGeo(0.085,0.065,0.5,9),mat(LEATHER,0.9),0,0,0);
    quiver.add(tube);
    for(var qi=0;qi<4;qi++){
      var qa=mesh(cylGeo(0.011,0.011,0.34,4),mat(WOOD),-0.045+qi*0.03,0.36,(qi%2)*0.035-0.017);
      var qf=mesh(boxGeo(0.012,0.11,0.07),mat(qi%2?pal.trim:pal.teamLight,0.9),-0.045+qi*0.03,0.52,(qi%2)*0.035-0.017);
      quiver.add(qa);quiver.add(qf);
    }
    quiver.position.set(0.16,0.34,-0.27);
    quiver.rotation.z=-0.32;quiver.rotation.x=0.12;
    torso.add(quiver);
  }
  /* 头：大圆白头；骑兵加阵营色头盔 + 盔缨，白脸露出 */
  var headG=new THREE.Group();headG.position.y=0.82;torso.add(headG);
  var headParts=[
    {geo:cylGeo(0.09,0.11,0.14,8),mat:mat(SLEEVE,0.85),p:[0,-0.2,0]},
    {geo:sphGeo(0.27,16,12),mat:mat(HEAD_WHITE,0.55),p:[0,0.06,0.01]}
  ];
  if(opts.helmet){
    headParts.push({geo:sphGeo(0.295,16,12),mat:mat(pal.team,0.7),p:[0,0.15,-0.05],s:[1,0.95,1]});
    headParts.push({geo:cylGeo(0.3,0.31,0.08,16),mat:mat(ornate?GOLD:pal.teamDark,0.6,ornate?0.5:0.05),p:[0,0.17,-0.01]});
    /* 护颊 */
    headParts.push({geo:boxGeo(0.08,0.3,0.3),mat:mat(pal.team,0.7),p:[-0.23,-0.06,-0.02]});
    headParts.push({geo:boxGeo(0.08,0.3,0.3),mat:mat(pal.team,0.7),p:[0.23,-0.06,-0.02]});
    /* 盔缨：向后扫的扁冠 */
    var plumeScale=ornate?1.35:1;
    headParts.push({geo:boxGeo(0.07,0.3*plumeScale,0.52*plumeScale),mat:mat(pal.team,0.9),p:[0,0.44*plumeScale,-0.1],r:[-0.38,0,0]});
    headParts.push({geo:sphGeo(0.075,10,8),mat:mat(pal.team,0.9),p:[0,0.4,0.1]});
  }
  headG.add(mergedParts(headParts));
  /* 手臂：肩枢轴 -> 白袖上臂 / 棕护臂前臂 / 白手 */
  function makeArm(sideSign){
    var shoulder=new THREE.Group();
    shoulder.position.set(sideSign*0.37,0.48,0);
    var upper=mesh(cylGeo(0.095,0.085,0.32,9),mat(SLEEVE,0.85),0,-0.15,0);
    var elbow=new THREE.Group();elbow.position.y=-0.32;shoulder.add(elbow);
    var fore=mesh(cylGeo(0.088,0.075,0.3,9),mat(LEATHER,0.85),0,-0.14,0);
    var hand=mesh(sphGeo(0.078,10,8),mat(HEAD_WHITE,0.6),0,-0.33,0);
    var gripPoint=new THREE.Group();gripPoint.position.set(0,-0.35,0.02);elbow.add(gripPoint);
    shoulder.add(upper);elbow.add(fore);elbow.add(hand);
    torso.add(shoulder);
    return{shoulder:shoulder,elbow:elbow,grip:gripPoint};
  }
  var armL=makeArm(-1),armR=makeArm(1);
  /* 腿：髋枢轴 -> 深灰大腿 / 棕长靴 */
  function makeLeg(sideSign){
    var hip=new THREE.Group();
    hip.position.set(sideSign*0.16,-0.08,0);
    var thigh=mesh(cylGeo(0.11,0.095,0.38,9),mat(LEG_DARK,0.9),0,-0.18,0);
    var knee=new THREE.Group();knee.position.y=-0.38;hip.add(knee);
    var boot=mesh(cylGeo(0.098,0.088,0.33,9),mat(BOOT,0.9),0,-0.15,0);
    var foot=mesh(boxGeo(0.15,0.09,0.3),mat(BOOT,0.9),0,-0.315,0.06);
    hip.add(thigh);knee.add(boot);knee.add(foot);
    hips.add(hip);
    return{hip:hip,knee:knee};
  }
  var legL=makeLeg(-1),legR=makeLeg(1);
  return{root:root,hips:hips,torso:torso,head:headG,armL:armL,armR:armR,legL:legL,legR:legR,cape:cape};
}
/* 战马：棕色低多边形 + 阵营色马衣（白/金描边）+ 棕鞍 */
function makeHorse(pal,ornate){
  var root=new THREE.Group();
  var body=new THREE.Group();body.position.y=1.14;root.add(body);
  var trimMat=mat(ornate?GOLD:pal.trim,ornate?0.5:0.8,ornate?0.45:0);
  var barrel=mesh(cylGeo(0.35,0.37,1.3,12),mat(pal.horse,0.9),0,0,0);
  barrel.rotation.x=Math.PI/2;
  var chestM=mesh(sphGeo(0.36,12,9),mat(pal.horse,0.9),0,0.02,0.6);
  var rump=mesh(sphGeo(0.37,12,9),mat(pal.horse,0.9),0,0.04,-0.6);
  body.add(barrel);body.add(chestM);body.add(rump);
  /* 马衣：躯干围布 + 胸前垂布 + 臀后垂布，均带描边 */
  var caparison=mergedParts([
    {geo:boxGeo(0.8,0.56,1.16),mat:mat(pal.team,0.9),p:[0,-0.15,-0.06]},
    {geo:boxGeo(0.82,0.08,1.18),mat:trimMat,p:[0,-0.42,-0.06]},
    {geo:boxGeo(0.72,0.64,0.1),mat:mat(pal.team,0.9),p:[0,-0.14,0.63],r:[0.28,0,0]},
    {geo:boxGeo(0.74,0.08,0.11),mat:trimMat,p:[0,-0.44,0.72],r:[0.28,0,0]},
    {geo:boxGeo(0.72,0.6,0.1),mat:mat(pal.team,0.9),p:[0,-0.13,-0.72],r:[-0.24,0,0]},
    {geo:boxGeo(0.74,0.08,0.11),mat:trimMat,p:[0,-0.41,-0.79],r:[-0.24,0,0]}
  ]);
  body.add(caparison);
  var saddle=mesh(boxGeo(0.48,0.13,0.54),mat(LEATHER,0.85),0,0.35,0.0);
  var saddlePad=mesh(boxGeo(0.6,0.08,0.68),mat(pal.teamDark,0.9),0,0.27,0.0);
  body.add(saddlePad);body.add(saddle);
  /* 颈 + 头 */
  var neck=new THREE.Group();neck.position.set(0,0.2,0.72);body.add(neck);
  var neckMesh=mesh(cylGeo(0.19,0.28,0.82,10),mat(pal.horse,0.9),0,0.3,0.08);
  neckMesh.rotation.x=0.6;
  var mane=mesh(boxGeo(0.08,0.8,0.34),mat(pal.mane,0.95),0,0.38,-0.15);
  mane.rotation.x=0.6;
  neck.add(neckMesh);neck.add(mane);
  var headG=new THREE.Group();headG.position.set(0,0.64,0.37);neck.add(headG);
  var skull=mesh(boxGeo(0.27,0.37,0.47),mat(pal.horse,0.9),0,0,0.05);
  skull.rotation.x=0.45;
  var muzzle=mesh(boxGeo(0.2,0.24,0.37),mat(pal.horseLight,0.9),0,-0.19,0.31);
  muzzle.rotation.x=0.45;
  var bridle=mesh(boxGeo(0.23,0.07,0.3),mat(pal.horseDark,0.9),0,-0.13,0.3);
  bridle.rotation.x=0.45;
  headG.add(skull);headG.add(muzzle);headG.add(bridle);
  [-1,1].forEach(function(s){
    var ear=mesh(coneGeo(0.06,0.22,6),mat(pal.horseDark,0.95),s*0.1,0.28,-0.09);
    ear.rotation.z=-s*0.22;
    headG.add(ear);
    var eye=mesh(sphGeo(0.034,7,6),mat(DARK,0.4),s*0.14,0.09,0.17);
    headG.add(eye);
  });
  /* 腿 */
  function makeHorseLeg(x,z){
    var hip=new THREE.Group();hip.position.set(x,-0.18,z);body.add(hip);
    var upper=mesh(cylGeo(0.115,0.078,0.54,9),mat(pal.horse,0.9),0,-0.26,0);
    var knee=new THREE.Group();knee.position.y=-0.52;hip.add(knee);
    var lower=mesh(cylGeo(0.06,0.047,0.46,8),mat(pal.horseDark,0.92),0,-0.22,0);
    var hoof=mesh(boxGeo(0.115,0.09,0.16),mat(DARK,0.9),0,-0.47,0.02);
    hip.add(upper);knee.add(lower);knee.add(hoof);
    return{hip:hip,knee:knee};
  }
  var legFL=makeHorseLeg(-0.2,0.52),legFR=makeHorseLeg(0.2,0.52);
  var legBL=makeHorseLeg(-0.21,-0.56),legBR=makeHorseLeg(0.21,-0.56);
  var tail=new THREE.Group();tail.position.set(0,0.27,-0.92);body.add(tail);
  var tailMesh=mesh(cylGeo(0.05,0.12,0.88,8),mat(pal.mane,0.95),0,-0.4,-0.1);
  tailMesh.rotation.x=-0.35;
  tail.add(tailMesh);
  return{root:root,body:body,neck:neck,head:headG,tail:tail,legFL:legFL,legFR:legFR,legBL:legBL,legBR:legBR};
}
var ringGeometryShared=null,shadowGeometryShared=null,hpTexture=null,sparkTexture=null;
function sharedRingGeo(){if(!ringGeometryShared)ringGeometryShared=new THREE.RingGeometry(0.52,0.62,32);return ringGeometryShared;}
function sharedShadowGeo(){if(!shadowGeometryShared)shadowGeometryShared=new THREE.CircleGeometry(0.5,18);return shadowGeometryShared;}
function makeSparkSprite(){
  if(!sparkTexture){
    var c=document.createElement("canvas");c.width=64;c.height=64;
    var ctx=c.getContext("2d");
    var grad=ctx.createRadialGradient(32,32,2,32,32,30);
    grad.addColorStop(0,"rgba(255,244,200,1)");
    grad.addColorStop(0.35,"rgba(255,190,90,0.85)");
    grad.addColorStop(1,"rgba(255,140,40,0)");
    ctx.fillStyle=grad;ctx.fillRect(0,0,64,64);
    ctx.strokeStyle="rgba(255,220,150,0.9)";ctx.lineWidth=3;
    for(var i=0;i<6;i++){
      var a=i*Math.PI/3+0.4;
      ctx.beginPath();ctx.moveTo(32+Math.cos(a)*8,32+Math.sin(a)*8);
      ctx.lineTo(32+Math.cos(a)*29,32+Math.sin(a)*29);ctx.stroke();
    }
    sparkTexture=new THREE.CanvasTexture(c);
  }
  return new THREE.Sprite(new THREE.SpriteMaterial({map:sparkTexture,transparent:true,opacity:0,depthWrite:false,blending:THREE.AdditiveBlending}));
}
function makeHpSprite(){
  if(!hpTexture){
    var c=document.createElement("canvas");c.width=64;c.height=10;
    var ctx=c.getContext("2d");
    ctx.fillStyle="rgba(20,20,18,0.55)";
    ctx.beginPath();ctx.roundRect?ctx.roundRect(0,0,64,10,5):ctx.rect(0,0,64,10);ctx.fill();
    ctx.fillStyle="#ffffff";
    ctx.beginPath();ctx.roundRect?ctx.roundRect(2,2,60,6,3):ctx.rect(2,2,60,6);ctx.fill();
    hpTexture=new THREE.CanvasTexture(c);
  }
  var material=new THREE.SpriteMaterial({map:hpTexture,transparent:true,depthTest:false});
  var sprite=new THREE.Sprite(material);
  sprite.scale.set(0.95,0.15,1);
  sprite.renderOrder=20;
  sprite.visible=false;
  return sprite;
}
/* 主帅背旗：燕尾旗向后飘，白雪花纹双面 */
var flagGeoCache=null;
function flagGeometry(){
  if(flagGeoCache)return flagGeoCache;
  var shape=new THREE.Shape();
  shape.moveTo(0,0.23);
  shape.lineTo(-0.92,0.23);
  shape.lineTo(-0.74,0);
  shape.lineTo(-0.92,-0.23);
  shape.lineTo(0,-0.23);
  shape.closePath();
  flagGeoCache=new THREE.ExtrudeGeometry(shape,{depth:0.03,bevelEnabled:false});
  return flagGeoCache;
}
function makeBanner(pal){
  var banner=new THREE.Group();
  var pole=mesh(cylGeo(0.026,0.026,2.05,7),mat(WOOD_DARK,0.85),0,0.85,0);
  var finial=mesh(sphGeo(0.06,9,7),mat(GOLD,0.4,0.65),0,1.93,0);
  banner.add(pole);banner.add(finial);
  var flag=new THREE.Group();
  flag.position.set(0,1.58,0);
  var cloth=mesh(flagGeometry(),mat(pal.team,0.92),0.015,0,0);
  cloth.rotation.y=-Math.PI/2;
  flag.add(cloth);
  /* 雪花纹：三根交叉细杆，双面各一 */
  [-0.04,0.04].forEach(function(xOff){
    for(var i=0;i<3;i++){
      var spoke=mesh(boxGeo(0.018,0.34,0.05),mat(0xffffff,0.8),xOff,0,-0.46);
      spoke.rotation.x=i*Math.PI/3;
      flag.add(spoke);
    }
    var center=mesh(sphGeo(0.045,8,6),mat(0xffffff,0.8),xOff,0,-0.46);
    center.scale.x=0.4;
    flag.add(center);
  });
  banner.add(flag);
  return{banner:banner,flag:flag};
}
/* 组装单位视觉：返回 {root, parts...} 供动画驱动 */
function createUnitVisual(unit){
  var pal=PALETTES[unit.side];
  var root=new THREE.Group();
  var shadow=mesh(sharedShadowGeo(),new THREE.MeshBasicMaterial({color:0x2a2f33,transparent:true,opacity:0.20,depthWrite:false}),0,0.015,0);
  shadow.rotation.x=-Math.PI/2;
  var mounted=unit.type==="lancer"||unit.type==="horsearcher"||unit.type==="commander";
  if(mounted)shadow.scale.set(1.15,1.9,1);
  root.add(shadow);
  var visual={root:root,shadow:shadow,mounted:mounted,weapon:null,shield:null,bow:null,bowParts:null,arrowNock:null,banner:null,flag:null,cape:null,riderY:1.02,couchAmt:0,drawAmt:0,raiseAmt:0,engageAmt:0,aimYaw:0};
  var humanOpts={};
  if(unit.type==="archer"||unit.type==="horsearcher")humanOpts.quiver=true;
  if(mounted)humanOpts.helmet=true;               /* 骑兵盔缨头盔，步兵裸圆头 */
  if(unit.type==="commander"){humanOpts.ornate=true;humanOpts.cape=true;}
  var human=makeHumanoid(pal,humanOpts);
  visual.human=human;
  visual.cape=human.cape;
  if(mounted){
    var horse=makeHorse(pal,unit.type==="commander");
    visual.horse=horse;
    root.add(horse.root);
    human.root.position.y=visual.riderY;
    human.root.scale.setScalar(unit.type==="commander"?1.07:1);
    /* 骑乘姿势：双腿分开弯曲，靴子垂在马腹两侧 */
    human.legL.hip.rotation.set(-0.5,0,0.48);
    human.legR.hip.rotation.set(-0.5,0,-0.48);
    human.legL.knee.rotation.x=0.9;
    human.legR.knee.rotation.x=0.9;
    root.add(human.root);
  }else{
    root.add(human.root);
  }
  /* 武器与装备 */
  if(unit.type==="sword"){
    var sword=makeSword(0.72,false);
    sword.rotation.x=1.25;
    human.armR.grip.add(sword);
    visual.weapon=sword;
    var shield=makeRoundShield(pal,false);
    shield.position.set(-0.1,-0.3,0.2);
    shield.rotation.y=-0.15;
    human.armL.elbow.add(shield);
    visual.shield=shield;
  }else if(unit.type==="spear"){
    /* 长枪右手竖持（枪尾近地），左前臂带略小于刀盾兵的阵营色圆盾 */
    var spear=makeSpear(2.9,0.78,pal,false);
    spear.rotation.x=0.35;
    spear.position.set(0,0,0.05);
    human.armR.grip.add(spear);
    visual.weapon=spear;
    var spearShield=makeRoundShield(pal,false);
    spearShield.scale.setScalar(0.85);
    spearShield.position.set(-0.1,-0.3,0.2);
    spearShield.rotation.y=-0.15;
    human.armL.elbow.add(spearShield);
    visual.shield=spearShield;
  }else if(unit.type==="archer"||unit.type==="horsearcher"){
    var bowParts=makeBow();
    human.armL.grip.add(bowParts.group);
    visual.bow=bowParts.group;
    visual.bowParts=bowParts;
    var nock=makeArrowMesh();
    nock.visible=false;
    bowParts.group.add(nock);
    visual.arrowNock=nock;
    setBowDraw(visual,0,false);
    var sideSword=makeSword(0.5,false);
    sideSword.position.set(-0.32,-0.08,0.02);
    sideSword.rotation.z=0.45;sideSword.rotation.x=Math.PI;
    human.torso.add(sideSword);
  }else if(unit.type==="lancer"){
    /* 骑枪待命竖持，冲锋时端平（动画里插值） */
    var lance=makeSpear(3.4,0.95,pal,true);
    lance.rotation.x=0.85;
    lance.position.set(0,0.05,0.12);
    human.armR.grip.add(lance);
    visual.weapon=lance;
    var lanceShield=makeRoundShield(pal,false);
    lanceShield.scale.setScalar(0.82);
    lanceShield.position.set(-0.1,-0.3,0.2);
    lanceShield.rotation.y=-0.2;
    human.armL.elbow.add(lanceShield);
    visual.shield=lanceShield;
  }else if(unit.type==="commander"){
    var cmdSword=makeSword(0.85,true);
    cmdSword.rotation.x=1.25;
    human.armR.grip.add(cmdSword);
    visual.weapon=cmdSword;
    /* 主帅背旗（雪花燕尾旗） */
    var bannerParts=makeBanner(pal);
    bannerParts.banner.position.set(0,0.32,-0.34);
    bannerParts.banner.rotation.x=-0.08;
    human.torso.add(bannerParts.banner);
    visual.banner=bannerParts.banner;
    visual.flag=bannerParts.flag;
  }
  /* 血条 */
  var hp=makeHpSprite();
  hp.position.y=mounted?3.2:2.18;
  root.add(hp);
  visual.hpSprite=hp;
  /* 选中环 */
  if(unit.side==="player"&&unit.type!=="commander"){
    var ring=new THREE.Mesh(sharedRingGeo(),new THREE.MeshBasicMaterial({color:0xb18a48,transparent:true,opacity:0.95,side:THREE.DoubleSide,depthWrite:false}));
    ring.rotation.x=-Math.PI/2;
    ring.position.y=0.035;
    ring.scale.setScalar(mounted?1.7:1.28);
    ring.visible=false;
    root.add(ring);
    visual.selectionRing=ring;
  }
  /* 破防指示环 + 格挡火花 */
  var guardRing=new THREE.Mesh(sharedRingGeo(),new THREE.MeshBasicMaterial({color:0xd8542e,transparent:true,opacity:0.9,side:THREE.DoubleSide,depthWrite:false}));
  guardRing.rotation.x=-Math.PI/2;guardRing.position.y=0.045;guardRing.visible=false;
  root.add(guardRing);visual.guardRing=guardRing;
  var spark=makeSparkSprite();
  spark.position.set(0,mounted?2.1:1.25,0.55);spark.visible=false;
  root.add(spark);visual.spark=spark;
  /* 主帅亲卫圈：半径即护主范围，有亲卫时亮起，分担伤害时脉冲 */
  if(unit.type==="commander"){
    var aura=new THREE.Mesh(
      new THREE.RingGeometry(COMMANDER_GUARD.radius-0.18,COMMANDER_GUARD.radius,96),
      new THREE.MeshBasicMaterial({
        color:unit.side==="player"?0x2f6fd0:0xb02a1c,
        transparent:true,opacity:0.14,side:THREE.DoubleSide,depthWrite:false
      }));
    aura.rotation.x=-Math.PI/2;aura.position.y=0.025;
    root.add(aura);visual.commanderAura=aura;
  }
  return visual;
}

/* ============ 游戏状态 ============ */
var game={
  phase:"deploy",budget:2000,seed:randomSeed(),
  roster:Object.assign({},DEFAULT_ROSTER),
  formations:{spear:"line",sword:"line",archer:"line",lancer:"wedge",horsearcher:"loose"},
  enemyRoster:{},enemyFormations:{},
  units:[],projectiles:[],stuckArrows:[],logs:[],
  elapsed:0,tick:0,paused:false,resultShown:false,speed:1,
  control:{player:"manual",enemy:"cpu"},
  agentKey:{player:null,enemy:null},
  battleSeq:0,battleId:"session-0",
  commanderOrders:{player:null,enemy:null},
  agentRuntime:{player:null,enemy:null},
  orders:{player:{},enemy:{}},
  initialStrength:{player:0,enemy:0},
  casualties:{player:0,enemy:0},
  combatStats:{player:{blocks:0,guardBreaks:0,whiffs:0,braces:0,flankHits:0,shots:0,hits:0,misses:0,guardRedirects:0,guardDamage:0},enemy:{blocks:0,guardBreaks:0,whiffs:0,braces:0,flankHits:0,shots:0,hits:0,misses:0,guardRedirects:0,guardDamage:0}},
  lastGuardBreakLog:{player:-99,enemy:-99},lastGuardLog:{player:-99,enemy:-99},
  commanders:{player:null,enemy:null},
  lastAiTick:0,lastUiTick:0,nearestEnemyDistance:Infinity,
  orderFlashTimer:0,nextOrderVersion:0,simulationAccumulator:0,
  formationQuality:{player:1,enemy:1},
  cameraMode:"commander",
  cameraFocus:new THREE.Vector3(0,0,0),
  selection:[],tempFormations:{},selectionFormation:"line",
  unitOrders:{player:new Map(),enemy:new Map()},
  manualControl:{player:new Set(),enemy:new Set()},
  playerIntervention:true,pendingCommand:null,preferredTargetType:"nearest",
  reviewRecord:null,reviewHistory:[],selectedReviewId:null,
  replayActive:false,replayRecord:null,replayReturn:null,replayEnded:false,
  replayManualInput:null,replayEventIndex:{between:0,inTick:0},
  inSimulationTick:false,reviewPausedBattle:false
};
var input={
  keys:new Set(),yaw:0,pitch:0.58,distance:82,
  dragging:false,middleDragging:false,selecting:false,
  selectionStart:null,selectionCurrent:null,lastX:0,lastY:0,
  joyX:0,joyY:0,touches:new Map(),pinchDistance:0,touchMoved:false,touchStart:null
};
var cameraTarget=new THREE.Vector3(0,0,0);
var nextUnitId=1;

function unitTotal(roster){return Object.values(roster).reduce(function(s,c){return s+c;},0);}
function rosterCost(roster){return TYPE_ORDER.reduce(function(s,type){return s+(roster[type]||0)*TYPES[type].price;},0);}
function formatMoney(v){return "¤ "+Math.round(v).toLocaleString("en-US");}
function liveUnits(side){return game.units.filter(function(u){return !u.dead&&u.side===side;});}
function combatants(side){return liveUnits(side).filter(function(u){return u.type!=="commander";});}
function formatTime(seconds){
  var whole=Math.max(0,Math.floor(seconds));
  return String(Math.floor(whole/60)).padStart(2,"0")+":"+String(whole%60).padStart(2,"0");
}
function showToast(message){
  var toast=$("toast");
  toast.textContent=message;
  toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer=window.setTimeout(function(){toast.classList.remove("show");},1800);
}
function flashOrder(text){
  var el=$("order-flash");
  el.textContent=text;
  el.classList.add("show");
  game.orderFlashTimer=1.25;
}
function addLog(message,side){
  side=side||"system";
  game.logs.push({message:message,side:side,time:game.elapsed});
  game.logs=game.logs.slice(-7);
  var container=$("log-lines");
  container.innerHTML="";
  game.logs.forEach(function(entry){
    var row=document.createElement("div");row.className="log-entry";
    var time=document.createElement("time");time.textContent=formatTime(entry.time);
    var copy=document.createElement("span");
    var strong=document.createElement("strong");
    strong.textContent=entry.side==="player"?"玄甲 ":entry.side==="enemy"?"赤烬 ":"";
    copy.appendChild(strong);
    copy.appendChild(document.createTextNode(entry.message));
    row.appendChild(time);row.appendChild(copy);
    container.appendChild(row);
  });
}

/* ============ 编军 ============ */
function createArmyPanel(){
  var roster=$("player-roster");
  roster.innerHTML=TYPE_ORDER.map(function(type){
    var def=TYPES[type];
    var options=Object.keys(FORMATIONS).map(function(value){
      return '<option value="'+value+'"'+(game.formations[type]===value?" selected":"")+">"+FORMATIONS[value]+"</option>";
    }).join("");
    return '<div class="unit-row" data-unit-type="'+type+'">'
      +'<span class="unit-glyph" aria-hidden="true">'+def.glyph+"</span>"
      +'<div class="unit-copy"><strong>'+def.name+' <small>¤'+def.price+"</small></strong><small>"+def.description+"</small></div>"
      +'<label class="unit-formation"><span class="sr-only">'+def.name+'阵型</span><select data-formation="'+type+'" aria-label="'+def.name+'阵型">'+options+"</select></label>"
      +'<div class="stepper"><button type="button" data-step="-1" aria-label="'+def.name+'减少">−</button><output aria-live="polite">'+game.roster[type]+'</output><button type="button" data-step="1" aria-label="'+def.name+'增加">+</button></div>'
      +"</div>";
  }).join("");
  roster.querySelectorAll(".unit-row").forEach(function(row){
    var type=row.dataset.unitType;
    row.querySelectorAll("[data-step]").forEach(function(button){
      button.addEventListener("click",function(){
        var delta=Number(button.dataset.step);
        var next=clamp((game.roster[type]||0)+delta,0,99);
        var candidate=Object.assign({},game.roster);candidate[type]=next;
        if(rosterCost(candidate)>game.budget){showToast("军费不足");return;}
        game.roster[type]=next;
        updateDeployment();
      });
    });
  });
  roster.querySelectorAll("[data-formation]").forEach(function(select){
    select.addEventListener("change",function(){
      game.formations[select.dataset.formation]=select.value;
      updateDeployment();
    });
  });
}
function setBalancedRoster(){
  var target=game.budget;
  var roster={};TYPE_ORDER.forEach(function(t){roster[t]=0;});
  var targetShare={spear:0.27,sword:0.16,archer:0.23,lancer:0.2,horsearcher:0.14};
  TYPE_ORDER.forEach(function(type){
    roster[type]=Math.floor((target*targetShare[type])/TYPES[type].price);
  });
  while(rosterCost(roster)+TYPES.archer.price<=target)roster.archer++;
  while(rosterCost(roster)+TYPES.spear.price<=target)roster.spear++;
  if(roster.lancer===0&&rosterCost(roster)+TYPES.lancer.price<=target)roster.lancer=1;
  if(roster.horsearcher===0&&rosterCost(roster)+TYPES.horsearcher.price<=target)roster.horsearcher=1;
  game.roster=roster;
}
function generateEnemyArmy(){
  seedRng(game.seed^0x9e3779b9);
  var weights=[["spear",30],["sword",17],["archer",25],["lancer",18],["horsearcher",10]];
  var weighted=[];
  weights.forEach(function(pair){for(var i=0;i<pair[1];i++)weighted.push(pair[0]);});
  var roster={};TYPE_ORDER.forEach(function(t){roster[t]=0;});
  var spent=0,guard=0;
  function randomChoice(values){return values[Math.floor(rng()*values.length)];}
  while(guard++<300){
    var type=randomChoice(weighted);
    if(spent+TYPES[type].price>game.budget){
      var affordable=TYPE_ORDER.filter(function(c){return spent+TYPES[c].price<=game.budget;});
      if(!affordable.length)break;
      type=randomChoice(affordable);
    }
    roster[type]++;spent+=TYPES[type].price;
    if(spent>game.budget*0.9&&rng()>0.2)break;
  }
  if(unitTotal(roster)<4)roster.spear=Math.max(4,roster.spear);
  var formations={};
  TYPE_ORDER.forEach(function(type){
    var choices=roster[type]>7?["line","square","wedge"]:["line","wedge","loose"];
    formations[type]=randomChoice(choices);
  });
  if(roster.archer>2)formations.archer=rng()>0.35?"line":"loose";
  if(roster.lancer>0)formations.lancer=rng()>0.2?"wedge":"square";
  game.enemyRoster=roster;
  game.enemyFormations=formations;
  updateDeployment();
}
/* 种子显示的唯一同步点：顶栏、编军输入框、暂停画面、帮助页始终与 game.seed 一致，
   战录/导出记录的也是同一个 game.seed。 */
function syncSeedUi(){
  var label="种子 "+game.seed;
  var pill=$("seed-pill");if(pill){pill.textContent=label;pill.title="本场战斗种子 "+game.seed+"（同种子同阵容可完全复现）";}
  var inputEl=$("seed-input");if(inputEl&&document.activeElement!==inputEl)inputEl.value=game.seed;
  var pauseSeed=$("pause-seed");if(pauseSeed)pauseSeed.textContent=label;
  var helpSeed=$("help-seed");if(helpSeed)helpSeed.textContent=game.seed;
}
/* 改种子：公平对决下只换骰子、绝不动双方阵容；非公平时敌阵由种子生成，随种子重排。 */
function setSeed(seed,options){
  options=options||{};
  game.seed=normalizeSeed(seed);
  if(options.regenerateEnemy&&!isFairDuelSetup())generateEnemyArmy();
  else updateDeployment();
  syncSeedUi();
  return game.seed;
}
/* 换种子再战：阵容与统御原样保留，只换新种子（不重排敌阵） */
function rematchWithNewSeed(){
  game.seed=randomSeed(game.seed);
  startBattle();
}
function updateDeployment(){
  var spent=rosterCost(game.roster);
  var remaining=game.budget-spent;
  $("player-live-total").textContent=formatMoney(spent);
  $("player-remaining").textContent=formatMoney(remaining);
  $("player-budget-fill").style.width=clamp((spent/game.budget)*100,0,100)+"%";
  $("budget-input").value=game.budget;
  syncSeedUi();
  TYPE_ORDER.forEach(function(type){
    var row=document.querySelector('[data-unit-type="'+type+'"]');
    if(!row)return;
    row.querySelector("output").textContent=game.roster[type];
    row.querySelector('[data-step="1"]').disabled=remaining<TYPES[type].price||game.roster[type]>=99;
    row.querySelector('[data-step="-1"]').disabled=game.roster[type]<=0;
  });
  var enemySpent=rosterCost(game.enemyRoster);
  $("enemy-budget-fill").style.width=clamp((enemySpent/game.budget)*100,0,100)+"%";
  $("enemy-summary").innerHTML=TYPE_ORDER.filter(function(t){return game.enemyRoster[t]>0;}).map(function(type){
    return '<div class="enemy-unit-line"><span>'+TYPES[type].name+"<small>"+FORMATIONS[game.enemyFormations[type]]+"</small></span><b>"+game.enemyRoster[type]+"</b></div>";
  }).join("");
  $("player-line").innerHTML=TYPE_ORDER.filter(function(t){return game.roster[t]>0;}).map(function(type){
    return '<span class="formation-squad" data-shape="'+game.formations[type]+'" style="min-width:'+(28+Math.sqrt(game.roster[type])*11)+'px">'+game.roster[type]+"</span>";
  }).join("");
  $("enemy-line").innerHTML=TYPE_ORDER.filter(function(t){return game.enemyRoster[t]>0;}).map(function(type){
    return '<span class="formation-squad" data-shape="'+game.enemyFormations[type]+'" style="min-width:'+(28+Math.sqrt(game.enemyRoster[type])*11)+'px">'+game.enemyRoster[type]+"</span>";
  }).join("");
  $("start-battle").disabled=unitTotal(game.roster)===0;
  updateFairDuelNote();
}

/* ============ 单位与部署 ============ */
function clearBattle(){
  game.units.forEach(function(unit){battleLayer.remove(unit.visual.root);});
  game.projectiles.forEach(function(p){projectileLayer.remove(p.object);});
  (game.stuckArrows||[]).forEach(function(p){projectileLayer.remove(p.object);});
  game.units=[];game.projectiles=[];game.stuckArrows=[];
  game.commanders.player=null;game.commanders.enemy=null;
}
function createUnit(side,type,position,formation,slot,formationOffset){
  var definition=type==="commander"?COMMANDER_STATS:TYPES[type];
  var unit={
    id:nextUnitId++,side:side,type:type,group:definition.role,
    formation:formation||"line",slot:slot||0,
    pos:position.clone(),home:position.clone(),formationTarget:position.clone(),
    formationOffset:{x:formationOffset?formationOffset.x:0,z:formationOffset?formationOffset.z:0},
    facing:new THREE.Vector3(0,0,side==="player"?-1:1),
    velocity:new THREE.Vector3(),
    hp:definition.hp,maxHp:definition.hp,speed:definition.speed,
    armor:definition.armor,shield:definition.shield,
    meleeRange:definition.meleeRange,damage:definition.damage,
    chargeDamage:definition.chargeDamage||0,
    attackInterval:definition.attackInterval,
    attackTimer:rng()*0.45,pendingAttack:null,target:null,
    targetTimer:rng()*0.6,ammo:definition.ammo||0,dead:false,
    phase:rng()*Math.PI*2,chargeCooldown:0,speedCurrent:0,
    aiTarget:null,attackAnimT:99,attackAnimDur:0.5,blockT:99,deathT:0,hitFlashT:99,releaseT:99,
    blockStamina:100,guardBrokenT:0,staggerT:0,stillTime:0,sinceBlockT:99,sparkT:99,guardPulseT:99,knockback:{x:0,z:0}
  };
  unit.visual=createUnitVisual(unit);
  unit.visual.root.position.copy(unit.pos);
  battleLayer.add(unit.visual.root);
  game.units.push(unit);
  initializeChargeState(unit);
  if(type==="commander")game.commanders[side]=unit;
  return unit;
}
function deployArmy(side,roster,formations){
  TYPE_ORDER.forEach(function(type){
    var count=roster[type]||0;
    if(!count)return;
    var offsets=makeFormationOffsets(count,formations[type]||"line");
    var lane=LANES[type];
    for(var index=0;index<count;index++){
      var offset=offsets[index];
      var depthSign=side==="player"?1:-1;
      createUnit(side,type,
        new THREE.Vector3(lane.x+offset.x,0,lane.z*depthSign+offset.z*depthSign),
        formations[type]||"line",index,{x:offset.x,z:offset.z});
    }
  });
  createUnit(side,"commander",new THREE.Vector3(0,0,side==="player"?65:-65),"line",0,null);
}
function createBattleOrders(){
  var defaults={spear:"hold",sword:"hold",archer:"hold",lancer:"hold",horsearcher:"hold"};
  var orders={player:{},enemy:{}};
  game.nextOrderVersion=0;
  ["player","enemy"].forEach(function(side){
    TYPE_ORDER.forEach(function(type){
      setVersionedOrder(orders[side],type,defaults[type],null,++game.nextOrderVersion,0);
    });
  });
  return orders;
}
function startBattle(options){
  options=options||{};
  if(unitTotal(game.roster)===0){showToast("至少配置一名士兵");return;}
  if(!options.replay)validateControllers();
  if(!options.replay){
    game.replayActive=false;game.replayRecord=null;game.replayEnded=false;
    var replayBar=$("replay-bar");if(replayBar)replayBar.hidden=true;
  }
  clearBattle();
  seedRng(game.seed);
  game.phase="battle";game.elapsed=0;game.tick=0;
  game.paused=false;game.resultShown=false;
  game.battleSeq++;game.battleId="session-"+game.battleSeq;
  game.commanderOrders={player:null,enemy:null};
  ["player","enemy"].forEach(function(side){
    game.agentRuntime[side]=game.control[side]==="agent"&&game.agentKey[side]
      ?freshAgentRuntime(side,game.agentKey[side]):null;
  });
  game.casualties={player:0,enemy:0};
  game.combatStats={player:{blocks:0,guardBreaks:0,whiffs:0,braces:0,flankHits:0,shots:0,hits:0,misses:0,guardRedirects:0,guardDamage:0},enemy:{blocks:0,guardBreaks:0,whiffs:0,braces:0,flankHits:0,shots:0,hits:0,misses:0,guardRedirects:0,guardDamage:0}};
  game.lastGuardBreakLog={player:-99,enemy:-99};game.lastGuardLog={player:-99,enemy:-99};
  game.orders=createBattleOrders();
  game.quickIntent=null;
  document.querySelectorAll(".command-dock button").forEach(function(button){
    button.classList.remove("active","fired");
  });
  game.selection=[];game.tempFormations={};game.selectionFormation="line";
  game.unitOrders={player:new Map(),enemy:new Map()};
  game.manualControl={player:new Set(),enemy:new Set()};
  game.pendingCommand=null;
  targetMarker.visible=false;
  game.playerIntervention=game.control.player==="manual";
  var spectating=options.replay||game.control.player!=="manual";
  game.cameraMode=spectating?"free":"commander";
  game.cameraFocus.set(0,0,0);
  game.lastAiTick=0;game.simulationAccumulator=0;
  game.formationQuality={player:1,enemy:1};
  nextUnitId=1;
  deployArmy("player",game.roster,game.formations);
  deployArmy("enemy",game.enemyRoster,game.enemyFormations);
  game.initialStrength.player=combatants("player").reduce(function(s,u){return s+u.maxHp;},0);
  game.initialStrength.enemy=combatants("enemy").reduce(function(s,u){return s+u.maxHp;},0);
  if(!options.replay)beginReviewRecord();
  input.yaw=0;
  if(spectating){
    input.pitch=0.55;input.distance=128;
    cameraTarget.set(0,0,0);
    game.cameraFocus.copy(cameraTarget);
    camera.position.set(0,69,112);
  }else{
    input.pitch=0.32;input.distance=15;
    cameraTarget.set(0,0,65);
    game.cameraFocus.copy(cameraTarget);
    camera.position.set(0,8,84);
  }
  grid.material.opacity=0.1;
  $("deployment").hidden=true;
  $("game-hud").hidden=false;
  $("battle-stamp").hidden=false;
  $("result-screen").hidden=true;
  $("pause-veil").hidden=true;
  syncSeedUi();
  $("log-lines").innerHTML="";game.logs=[];
  addLog("两军相距约九十米列阵。先机动、后接战；军令只改变意图。","system");
  addLog("主帅十四米内有友军时，亲卫分担一半伤害；孤军深入则无人护主。","system");
  addLog("蓝方由"+controllerName("player")+"统御，红方由"+controllerName("enemy")+"统御。","system");
  addLog("本场种子 "+game.seed+"：同种子同阵容同统御将完全复现本场，换种子则换一局骰子。","system");
  if(options.replay)addLog("视觉重演中：按种子与录制军令确定性重跑，不重新调用策略。","system");
  else if(game.control.player==="manual"){
    addLog("你的主帅已上马。靠近敌军时，他会自动拔刀。","system");
  }
  updateHud(true);updateControlUi();updateCameraModeUi();updateSelectionUi();
  if(options.replay)$("command-dock").style.display="none";
  setPaused(false);
}
function returnToDeployment(){
  game.phase="deploy";
  game.selection=[];game.tempFormations={};game.pendingCommand=null;
  targetMarker.visible=false;
  game.paused=false;game.resultShown=false;
  clearBattle();
  grid.material.opacity=0.16;
  $("deployment").hidden=false;
  $("game-hud").hidden=true;
  $("battle-stamp").hidden=true;
  $("result-screen").hidden=true;
  $("pause-veil").hidden=true;
  $("selection-box").hidden=true;
  input.yaw=0;input.pitch=0.58;input.distance=82;
  cameraTarget.set(0,0,0);
  updateDeployment();
}
function endBattle(outcome,reason){
  if(game.phase!=="battle"||game.resultShown)return;
  if(game.replayActive){finishReplayPlayback(outcome,reason);return;}
  finalizeReviewRecord(outcome,reason);
  cancelTargetCommand();
  targetMarker.visible=false;
  game.selection=[];game.pendingCommand=null;
  updateSelectionRings();
  game.resultShown=true;game.paused=true;game.phase="result";
  var titles={victory:"胜",defeat:"败",draw:"和"};
  var eyebrows={victory:"VICTORY / 敌阵已破",defeat:"DEFEAT / 主帅落马",draw:"STALEMATE / 两军俱疲"};
  $("result-title").textContent=titles[outcome];
  $("result-eyebrow").textContent=eyebrows[outcome];
  $("result-subtitle").textContent=reason;
  $("result-controllers").innerHTML="蓝方 <b>"+escapeHtml(controllerName("player"))
    +"</b> · 红方 <b>"+escapeHtml(controllerName("enemy"))+"</b>"
    +(outcome==="victory"?" · 蓝方胜":outcome==="defeat"?" · 红方胜":" · 平局");
  $("result-time").textContent=formatTime(game.elapsed);
  $("result-losses").textContent=game.casualties.player;
  $("result-kills").textContent=game.casualties.enemy;
  var rejectedNote=["player","enemy"].filter(function(side){
    return game.agentRuntime[side]&&game.agentRuntime[side].rejectedBatches>0;
  }).map(function(side){
    return controllerName(side)+" 被拒 "+game.agentRuntime[side].rejectedBatches+" 批";
  }).join(" · ");
  var cs=game.combatStats;
  var combatNote="箭命中 玄"+cs.player.hits+"/"+cs.player.shots+" 赤"+cs.enemy.hits+"/"+cs.enemy.shots
    +" · 格挡 玄"+cs.player.blocks+"/赤"+cs.enemy.blocks
    +" · 破防 玄"+cs.player.guardBreaks+"/赤"+cs.enemy.guardBreaks
    +" · 拒马 玄"+cs.player.braces+"/赤"+cs.enemy.braces
    +" · 侧背击 玄"+cs.player.flankHits+"/赤"+cs.enemy.flankHits
    +" · 护主 玄"+(cs.player.guardRedirects||0)+"/赤"+(cs.enemy.guardRedirects||0);
  syncSeedUi();
  $("result-seed").innerHTML="本场种子 <strong>"+game.seed+"</strong>"
    +" · 「同种子重演」将原样复现本场；「换种子再战」保留双方阵容与统御、换新种子重打<br />"
    +escapeHtml(combatNote+(rejectedNote?" · "+rejectedNote:""));
  $("result-screen").hidden=false;
  $("pause-veil").hidden=true;
  addLog(reason,outcome==="victory"?"player":"enemy");
}
function setPaused(paused){
  if(game.phase!=="battle")return;
  game.paused=paused;
  $("pause-veil").hidden=!paused;
  $("pause-button").textContent=paused?"▶":"Ⅱ";
}


/* ============ P3 复盘与归因：记录、账本、导出、战录、确定性重演 ============
   记录层只观察模拟，不改变数值/机制/协议。伤害账本口径：
   - damageMatrix 按实际分配到目标兵种的生命伤害记账（亲卫分担部分记到亲卫兵种），
     因此矩阵行和 = 该兵种总输出，列和 = 该兵种总承伤（含过量伤害）。
   - blocked.rawDamage 是被格挡攻击的原始入射伤害（未扣护甲/侧背），只作相对比较。
   - flank/rear 是弧区修饰，与 melee/arrow/charge 方法账重叠，不可相加。
   - 重演不重新调用策略：按种子重建初始局，再在原 tick 重放被接受的军令、
     CPU 军令、手动意图/选兵军令与主帅移动输入；结束时与原场统计校验。 */
var REVIEW_SCHEMA_VERSION="snowfield-review/1.0";
var REVIEW_STORAGE_KEY="snowfield.reviewHistory.v1";
var REVIEW_MAX_RECORDS=6;
var REVIEW_MAX_STORAGE_CHARS=3800000;
var REVIEW_TYPES=TYPE_ORDER.concat(["commander"]);
var REVIEW_METHODS=["melee","arrow","charge","braceReflect"];
var REVIEW_METHOD_NAMES={melee:"近战",arrow:"箭矢",charge:"冲锋",braceReflect:"拒马反伤"};
var FAIR_ROSTER={spear:15,sword:10,archer:12,lancer:8,horsearcher:5};
var FAIR_FORMATIONS={spear:"line",sword:"line",archer:"line",lancer:"wedge",horsearcher:"loose"};
var reviewTimelineFilter="key";
var reviewVolleyState={player:{windowStart:-99,count:0,lastEvent:-99},enemy:{windowStart:-99,count:0,lastEvent:-99}};
var reviewLastManualSample=null;
function reviewRound(value,digits){
  var factor=Math.pow(10,digits==null?1:digits);
  return Math.round((Number(value)||0)*factor)/factor;
}
function reviewClone(value){
  if(value==null)return value;
  return JSON.parse(JSON.stringify(value));
}
function reviewTypeName(type){
  return type==="commander"?"主帅":(TYPES[type]?TYPES[type].name:type);
}
function reviewSideName(side){return side==="player"?"蓝方玄甲":"红方赤烬";}
function reviewSideShort(side){return side==="player"?"玄甲":"赤烬";}
function controllerDescriptor(side){
  var strategy=game.control[side]==="agent"?strategyByKey(game.agentKey[side]):null;
  return{
    side:side,
    control:game.control[side],
    key:game.control[side]==="agent"?game.agentKey[side]:null,
    name:strategy?strategy.displayName:controllerName(side),
    displayName:controllerName(side),
    strategyId:strategy&&strategy.meta?strategy.meta.id||strategy.key:null,
    version:strategy&&strategy.meta?strategy.meta.version||null:null,
    protocolVersion:strategy?strategyProtocol(strategy):null,
    custom:!!(strategy&&strategy.custom)
  };
}
function isFairDuelSetup(){
  return TYPE_ORDER.every(function(type){
    return game.roster[type]===FAIR_ROSTER[type]
      &&game.enemyRoster[type]===FAIR_ROSTER[type]
      &&game.formations[type]===FAIR_FORMATIONS[type]
      &&game.enemyFormations[type]===FAIR_FORMATIONS[type];
  });
}
function applyFairDuelPreset(){
  game.roster=Object.assign({},FAIR_ROSTER);
  game.enemyRoster=Object.assign({},FAIR_ROSTER);
  game.formations=Object.assign({},FAIR_FORMATIONS);
  game.enemyFormations=Object.assign({},FAIR_FORMATIONS);
  game.budget=rosterCost(FAIR_ROSTER);
  createArmyPanel();
  updateDeployment();
  showToast("公平对决已设：双方同阵容、同阵型、同军费");
  return true;
}
function updateFairDuelNote(){
  var note=$("fair-duel-note"),button=$("fair-duel-preset");
  if(!note||!button)return;
  var fair=isFairDuelSetup();
  var cost=rosterCost(FAIR_ROSTER);
  var playerCost=rosterCost(game.roster),enemyCost=rosterCost(game.enemyRoster);
  note.innerHTML="<strong>公平对决预设</strong>"
    +(fair
      ?"已启用：双方均为长枪 15、刀盾 10、弓兵 12、枪骑 8、弓骑 5，同阵型镜像列阵，各 "+formatMoney(cost)+"。选好双方 Agent 即可开打；手动改编军后预设自动解除。"
      :"一键把蓝红双方设为长枪 15、刀盾 10、弓兵 12、枪骑 8、弓骑 5，同阵型镜像列阵，各 "+formatMoney(cost)
        +"（当前蓝 "+formatMoney(playerCost)+" / 红 "+formatMoney(enemyCost)+"）。专为比较 Agent 强弱，之后仍可手动改编军。");
  button.setAttribute("aria-pressed",fair?"true":"false");
  button.textContent=fair?"公平对决已启用":"公平对决 · 双方同阵容";
}
function emptyTypeMap(factory){
  var map={};
  REVIEW_TYPES.forEach(function(type){map[type]=factory?factory(type):0;});
  return map;
}
function emptySideMap(factory){
  return{player:factory("player"),enemy:factory("enemy")};
}
function createReviewLedger(){
  return{
    damageMatrix:emptySideMap(function(){
      return emptyTypeMap(function(){return emptyTypeMap();});
    }),
    damageByMethod:emptySideMap(function(){
      var map={};REVIEW_METHODS.forEach(function(method){map[method]=0;});return map;
    }),
    damageByMethodTarget:emptySideMap(function(){
      var map={};
      REVIEW_METHODS.forEach(function(method){map[method]=emptyTypeMap();});
      return map;
    }),
    damageDealtByType:emptySideMap(function(){return emptyTypeMap();}),
    damageTakenByType:emptySideMap(function(){return emptyTypeMap();}),
    arc:emptySideMap(function(){
      return{frontHits:0,sideHits:0,rearHits:0,frontDamage:0,sideDamage:0,rearDamage:0,
        flankHits:0,flankDamage:0};
    }),
    blocked:emptySideMap(function(){
      return{count:0,rawDamage:0,
        byMethod:{melee:0,arrow:0,charge:0,braceReflect:0},
        byDefenderType:emptyTypeMap()};
    }),
    guardBreaks:emptySideMap(function(){
      return{count:0,byDefenderType:emptyTypeMap(),times:[]};
    }),
    braces:{player:0,enemy:0},
    chargeImpacts:emptySideMap(function(){
      return{total:0,braced:0,unbraced:0,damage:0};
    }),
    arrows:emptySideMap(function(){
      return{shots:0,hits:0,misses:0,volleyBursts:0,
        byType:{archer:{shots:0,hits:0,misses:0},horsearcher:{shots:0,hits:0,misses:0}}};
    }),
    commander:emptySideMap(function(){
      return{damageIncoming:0,damageTaken:0,sharedByGuards:0,guardShareEvents:0,
        firstDamageAt:null,deathAt:null,finalHp:null};
    }),
    casualtiesByType:emptySideMap(function(){return emptyTypeMap();}),
    killsByType:emptySideMap(function(){return emptyTypeMap();}),
    timeBuckets:[]
  };
}
function reviewBucket(record){
  var index=Math.max(0,Math.floor(game.elapsed/2));
  while(record.ledger.timeBuckets.length<=index){
    var start=record.ledger.timeBuckets.length*2;
    record.ledger.timeBuckets.push({
      tStart:start,tEnd:start+2,
      damage:{player:0,enemy:0},
      casualties:{player:0,enemy:0},
      commanderDamage:{player:0,enemy:0}
    });
  }
  return record.ledger.timeBuckets[index];
}
function activeReviewRecord(){
  return !game.replayActive&&game.reviewRecord&&!game.reviewRecord.finished
    ?game.reviewRecord:null;
}
function reviewEvent(kind,side,title,detail,data,key){
  var record=activeReviewRecord();
  if(!record)return null;
  var event={
    t:reviewRound(game.elapsed,3),tick:game.tick,kind:kind,side:side||null,
    title:title,detail:detail||"",key:key!==false,data:data||null
  };
  record.timeline.push(event);
  return event;
}
function reviewHpSnapshot(){
  var snapshot={t:reviewRound(game.elapsed,3),tick:game.tick,sides:{}};
  ["player","enemy"].forEach(function(side){
    var units=game.units.filter(function(unit){return unit.side===side;});
    var byType={};
    REVIEW_TYPES.forEach(function(type){
      var typed=units.filter(function(unit){return unit.type===type;});
      byType[type]={
        hp:reviewRound(typed.reduce(function(sum,unit){
          return sum+Math.max(0,unit.hp);
        },0),1),
        alive:typed.filter(function(unit){return !unit.dead;}).length,
        initial:typed.length
      };
    });
    var combatHp=units.filter(function(unit){return unit.type!=="commander";})
      .reduce(function(sum,unit){return sum+Math.max(0,unit.hp);},0);
    var commander=game.commanders[side];
    snapshot.sides[side]={
      totalHp:reviewRound(combatHp+(commander?Math.max(0,commander.hp):0),1),
      combatHp:reviewRound(combatHp,1),
      commanderHp:commander?reviewRound(Math.max(0,commander.hp),1):0,
      alive:units.filter(function(unit){return !unit.dead&&unit.type!=="commander";}).length,
      casualties:game.casualties[side]||0,
      byType:byType
    };
  });
  return snapshot;
}
function beginReviewRecord(){
  if(game.replayActive)return null;
  reviewVolleyState={player:{windowStart:-99,count:0,lastEvent:-99},
    enemy:{windowStart:-99,count:0,lastEvent:-99}};
  reviewLastManualSample=null;
  var record={
    schemaVersion:REVIEW_SCHEMA_VERSION,
    id:"battle-"+Date.now().toString(36)+"-"+game.seed+"-"+game.battleSeq,
    battleId:game.battleId,
    startedAt:new Date().toISOString(),
    finishedAt:null,finished:false,
    seed:game.seed,budget:game.budget,
    fairDuel:isFairDuelSetup(),
    rosters:{player:Object.assign({},game.roster),enemy:Object.assign({},game.enemyRoster)},
    formations:{player:Object.assign({},game.formations),
      enemy:Object.assign({},game.enemyFormations)},
    rosterCosts:{player:rosterCost(game.roster),enemy:rosterCost(game.enemyRoster)},
    controllers:{player:controllerDescriptor("player"),enemy:controllerDescriptor("enemy")},
    controllerChanges:[],
    unitDefinitions:Object.assign({},reviewClone(TYPES),{commander:reviewClone(COMMANDER_STATS)}),
    outcome:null,outcomeLabel:null,reason:null,duration:0,durationTicks:0,
    casualties:{player:0,enemy:0},
    markers:{firstArrowAt:null,firstContactAt:null,firstDamageAt:null,decisiveAt:null},
    ledger:createReviewLedger(),
    hpSeries:[],timeline:[],decisions:[],
    combatStats:null,agentStats:null,finalState:null,phases:[],turningPoints:[],
    replay:{
      version:1,seed:game.seed,budget:game.budget,
      rosters:{player:Object.assign({},game.roster),enemy:Object.assign({},game.enemyRoster)},
      formations:{player:Object.assign({},game.formations),
        enemy:Object.assign({},game.enemyFormations)},
      initialControllers:{player:controllerDescriptor("player"),
        enemy:controllerDescriptor("enemy")},
      durationTicks:0,events:[],manualInputEvents:[]
    }
  };
  game.reviewRecord=record;
  game.selectedReviewId=record.id;
  record.hpSeries.push(reviewHpSnapshot());
  reviewEvent("battle_start",null,"两军列阵",
    "蓝方 "+record.controllers.player.displayName+"（"+formatMoney(record.rosterCosts.player)
    +"） vs 红方 "+record.controllers.enemy.displayName+"（"
    +formatMoney(record.rosterCosts.enemy)+"），种子 "+record.seed
    +(record.fairDuel?"，公平对决同阵容。":"。"),
    {fairDuel:record.fairDuel},true);
  return record;
}
function summarizeReviewCommands(commands){
  var byType={},byAction={},byGroup={};
  (commands||[]).forEach(function(command){
    var type=command.type||"order";
    byType[type]=(byType[type]||0)+1;
    if(command.action)byAction[command.action]=(byAction[command.action]||0)+1;
    if(command.group)byGroup[command.group]=(byGroup[command.group]||0)+1;
  });
  return{byType:byType,byAction:byAction,byGroup:byGroup};
}
function reviewDecision(entry){
  var record=activeReviewRecord();
  if(!record)return null;
  entry.t=reviewRound(game.elapsed,3);
  entry.tick=game.tick;
  record.decisions.push(entry);
  var summary=entry.summary||"";
  record.timeline.push({
    t:entry.t,tick:entry.tick,kind:"decision",side:entry.side||null,
    title:entry.title||"决策",detail:summary,key:!!entry.rejectedBatches,
    data:{decisionIndex:record.decisions.length-1,
      submitted:entry.submitted||0,accepted:entry.accepted||0,
      rejectedBatches:entry.rejectedBatches||0}
  });
  return entry;
}
function recordReplayEvent(event){
  var record=activeReviewRecord();
  if(!record)return;
  event.seq=record.replay.events.length;
  event.tick=game.tick;
  event.t=reviewRound(game.elapsed,3);
  event.stage=game.inSimulationTick?"inTick":"between";
  record.replay.events.push(event);
}
function recordAllocatedDamage(sourceSide,sourceType,targetSide,targetType,method,amount){
  var record=activeReviewRecord();
  if(!record||!(amount>0))return;
  var ledger=record.ledger;
  ledger.damageMatrix[sourceSide][sourceType][targetType]+=amount;
  ledger.damageDealtByType[sourceSide][sourceType]+=amount;
  ledger.damageTakenByType[targetSide][targetType]+=amount;
  ledger.damageByMethod[sourceSide][method]+=amount;
  ledger.damageByMethodTarget[sourceSide][method][targetType]+=amount;
  reviewBucket(record).damage[sourceSide]+=amount;
  if(method==="charge")ledger.chargeImpacts[sourceSide].damage+=amount;
}
function recordReviewArrowShot(unit,target){
  var record=activeReviewRecord();
  if(!record||!unit)return;
  var arrows=record.ledger.arrows[unit.side];
  arrows.shots++;
  if(arrows.byType[unit.type])arrows.byType[unit.type].shots++;
  if(record.markers.firstArrowAt==null){
    record.markers.firstArrowAt=reviewRound(game.elapsed,3);
    reviewEvent("first_arrow",unit.side,"第一箭离弦",
      reviewSideName(unit.side)+" "+reviewTypeName(unit.type)+" 向敌"
      +reviewTypeName(target?target.type:"")+" 放箭，开局机动结束、远程交换开始。",
      {sourceType:unit.type,targetType:target?target.type:null},true);
  }
  var state=reviewVolleyState[unit.side];
  if(game.elapsed-state.windowStart>0.75){
    state.windowStart=game.elapsed;state.count=0;
  }
  state.count++;
  if(state.count>=5&&game.elapsed-state.lastEvent>2.5){
    state.lastEvent=game.elapsed;
    arrows.volleyBursts++;
    reviewEvent("volley",unit.side,"齐射爆发",
      reviewSideName(unit.side)+" 在 0.75 秒内放出至少 5 箭，形成一轮齐射。",
      {shotsInWindow:state.count},false);
  }
}
function recordReviewArrowResult(projectile,hitUnit){
  var record=activeReviewRecord();
  if(!record||!projectile||!projectile.source)return;
  var arrows=record.ledger.arrows[projectile.source.side];
  var bucket=arrows.byType[projectile.source.type];
  if(hitUnit){
    arrows.hits++;if(bucket)bucket.hits++;
  }else{
    arrows.misses++;if(bucket)bucket.misses++;
  }
}
function recordReviewAttack(attacker,defender,rawDamage,kind,result,appliedToDefender,guardAllocations){
  var record=activeReviewRecord();
  if(!record||!defender||!result)return;
  var ledger=record.ledger;
  var sourceSide=attacker?attacker.side:(defender.side==="player"?"enemy":"player");
  var sourceType=attacker?attacker.type:"commander";
  if((kind==="melee"||kind==="charge")&&record.markers.firstContactAt==null){
    record.markers.firstContactAt=reviewRound(game.elapsed,3);
    reviewEvent("first_contact",sourceSide,"首次近战接敌",
      reviewSideName(sourceSide)+" "+reviewTypeName(sourceType)+" 与敌"
      +reviewTypeName(defender.type)+" 首次短兵相接。",
      {sourceType:sourceType,targetType:defender.type,method:kind},true);
  }
  if(result.blocked){
    var blocked=ledger.blocked[defender.side];
    blocked.count++;
    blocked.rawDamage+=Math.max(0,rawDamage||0);
    blocked.byMethod[kind]=(blocked.byMethod[kind]||0)+1;
    blocked.byDefenderType[defender.type]++;
    if(result.guardBreak){
      var breaks=ledger.guardBreaks[defender.side];
      breaks.count++;
      breaks.byDefenderType[defender.type]++;
      breaks.times.push(reviewRound(game.elapsed,3));
      reviewEvent("guard_break",defender.side,"格挡被击溃",
        reviewSideName(defender.side)+" "+reviewTypeName(defender.type)
        +" 连续格挡耗尽体力，2.5 秒门户大开；攻击来自敌"
        +reviewTypeName(sourceType)+"（"+REVIEW_METHOD_NAMES[kind]+"）。",
        {defenderType:defender.type,sourceType:sourceType,method:kind},true);
    }
    return;
  }
  var total=Math.max(0,result.damage||0);
  if(total<=0)return;
  if(record.markers.firstDamageAt==null){
    record.markers.firstDamageAt=reviewRound(game.elapsed,3);
    reviewEvent("first_damage",sourceSide,"首次造成伤害",
      reviewSideName(sourceSide)+" "+reviewTypeName(sourceType)+" 以"
      +REVIEW_METHOD_NAMES[kind]+" 对敌"+reviewTypeName(defender.type)
      +" 造成 "+reviewRound(total,1)+" 点伤害。",
      {sourceType:sourceType,targetType:defender.type,method:kind,damage:reviewRound(total,2)},true);
  }
  var arc=result.arc||"front";
  var arcStats=ledger.arc[sourceSide];
  arcStats[arc+"Hits"]++;
  arcStats[arc+"Damage"]+=total;
  if(arc==="side"||arc==="rear"){
    arcStats.flankHits++;
    arcStats.flankDamage+=total;
  }
  recordAllocatedDamage(sourceSide,sourceType,defender.side,defender.type,kind,appliedToDefender);
  (guardAllocations||[]).forEach(function(allocation){
    recordAllocatedDamage(sourceSide,sourceType,defender.side,allocation.type,kind,allocation.amount);
  });
  if(defender.type==="commander"){
    var commanderStats=ledger.commander[defender.side];
    commanderStats.damageIncoming+=total;
    commanderStats.damageTaken+=appliedToDefender;
    commanderStats.sharedByGuards+=Math.max(0,result.guardRedirected||0);
    if(result.guardRedirected>0)commanderStats.guardShareEvents++;
    reviewBucket(record).commanderDamage[defender.side]+=appliedToDefender;
    if(commanderStats.firstDamageAt==null){
      commanderStats.firstDamageAt=reviewRound(game.elapsed,3);
      reviewEvent("commander_damage",defender.side,"主帅首次负伤",
        reviewSideName(defender.side)+"主帅被敌"+reviewTypeName(sourceType)
        +" 以"+REVIEW_METHOD_NAMES[kind]+" 命中，入射伤害 "+reviewRound(total,1)
        +(result.guardRedirected>0
          ?"，亲卫分担 "+reviewRound(result.guardRedirected,1)+"，主帅实受 "
            +reviewRound(appliedToDefender,1)+"。"
          :"，当时无亲卫分担，主帅全额承受。"),
        {sourceType:sourceType,method:kind,damage:reviewRound(total,2),
          shared:reviewRound(result.guardRedirected||0,2),
          guardCount:result.guardCount||0},true);
    }
  }
}
function recordReviewRawDamage(defender,damage,attacker){
  var record=activeReviewRecord();
  if(!record||!defender||!(damage>0))return;
  var sourceSide=attacker?attacker.side:(defender.side==="player"?"enemy":"player");
  var sourceType=attacker?attacker.type:"spear";
  recordAllocatedDamage(sourceSide,sourceType,defender.side,defender.type,"braceReflect",damage);
  var arcStats=record.ledger.arc[sourceSide];
  arcStats.frontHits++;arcStats.frontDamage+=damage;
}
function recordReviewChargeImpact(unit,target,result,braced){
  var record=activeReviewRecord();
  if(!record||!unit||!target||!result||!result.allowed)return;
  var stats=record.ledger.chargeImpacts[unit.side];
  stats.total++;
  if(braced){
    stats.braced++;
    record.ledger.braces[target.side]++;
    reviewEvent("brace",target.side,"长枪拒马",
      reviewSideName(target.side)+"长枪列阵钉住敌枪骑冲锋，冲锋伤害被吃掉大半，骑兵自撞枪尖受反伤。",
      {momentum:reviewRound(result.momentum,2),
        chargeDamage:reviewRound(result.damage,1),
        counterDamage:reviewRound(result.counterDamage,1)},true);
  }else{
    stats.unbraced++;
    reviewEvent("charge_impact",unit.side,"枪骑冲锋命中",
      reviewSideName(unit.side)+"枪骑以动量 "+reviewRound(result.momentum,2)
      +" 撞入敌"+reviewTypeName(target.type)+"，冲锋判定伤害 "
      +reviewRound(result.damage,1)+(result.blocked?"，但撞上枪阵受阻。":"。"),
      {targetType:target.type,momentum:reviewRound(result.momentum,2),
        damage:reviewRound(result.damage,1),blocked:!!result.blocked},false);
  }
}
function recordReviewKill(unit,killer){
  var record=activeReviewRecord();
  if(!record||!unit)return;
  record.ledger.casualtiesByType[unit.side][unit.type]++;
  if(killer)record.ledger.killsByType[killer.side][killer.type]++;
  reviewBucket(record).casualties[unit.side]++;
  if(unit.type==="commander"){
    record.ledger.commander[unit.side].deathAt=reviewRound(game.elapsed,3);
    reviewEvent("commander_death",unit.side,"主帅落马",
      reviewSideName(unit.side)+"主帅阵亡"
      +(killer?"，最后一击来自敌"+reviewTypeName(killer.type)+"。":"。"),
      {killerType:killer?killer.type:null},true);
  }else{
    reviewEvent("casualty",unit.side,"士卒阵亡",
      reviewSideName(unit.side)+" "+reviewTypeName(unit.type)+" 阵亡"
      +(killer?"，击杀者为敌"+reviewTypeName(killer.type)+"。":"。")
      +"该方累计折损 "+game.casualties[unit.side]+" 人。",
      {unitType:unit.type,killerType:killer?killer.type:null},false);
  }
}
function sampleReviewHp(force){
  var record=activeReviewRecord();
  if(!record)return;
  var last=record.hpSeries[record.hpSeries.length-1];
  if(force||!last||game.elapsed-last.t>=1.999){
    if(last&&Math.abs(last.t-game.elapsed)<0.001&&force){
      record.hpSeries[record.hpSeries.length-1]=reviewHpSnapshot();
    }else{
      record.hpSeries.push(reviewHpSnapshot());
    }
  }
}
function roundReviewLedger(record){
  function walk(value){
    if(typeof value==="number")return reviewRound(value,2);
    if(Array.isArray(value))return value.map(walk);
    if(value&&typeof value==="object"){
      Object.keys(value).forEach(function(key){value[key]=walk(value[key]);});
    }
    return value;
  }
  walk(record.ledger);
}
function computeReviewPhases(record){
  var duration=Math.max(0,record.duration||0);
  var firstAction=Math.min(
    record.markers.firstArrowAt==null?Infinity:record.markers.firstArrowAt,
    record.markers.firstContactAt==null?Infinity:record.markers.firstContactAt
  );
  if(!isFinite(firstAction))firstAction=duration;
  firstAction=clamp(firstAction,0,duration);
  var initial=record.hpSeries[0];
  var decisive=null;
  if(initial){
    for(var i=0;i<record.hpSeries.length;i++){
      var point=record.hpSeries[i];
      var triggered=["player","enemy"].some(function(side){
        var start=initial.sides[side],now=point.sides[side];
        return (start.totalHp>0&&now.totalHp<=start.totalHp*0.45)
          ||(start.commanderHp>0&&now.commanderHp<=start.commanderHp*0.5)
          ||(start.alive>0&&now.alive<=start.alive*0.5);
      });
      if(triggered&&point.t>firstAction){decisive=point.t;break;}
    }
  }
  if(decisive==null)decisive=Math.max(firstAction,duration*0.66);
  decisive=clamp(decisive,firstAction,duration);
  record.markers.decisiveAt=reviewRound(decisive,3);
  var definitions=[
    {id:"maneuver",name:"开局机动",start:0,end:firstAction,
      note:"列阵接近，尚未进入箭矢/近战交换"},
    {id:"engagement",name:"接战交换",start:firstAction,end:decisive,
      note:"远程与近战交换，阵型与集火开始兑现"},
    {id:"decisive",name:"决战收官",start:decisive,end:duration,
      note:"一方生命/兵力/主帅跌破临界，胜负在此定型"}
  ];
  record.phases=definitions.map(function(phase){
    var stats={
      id:phase.id,name:phase.name,note:phase.note,
      start:reviewRound(phase.start,2),end:reviewRound(phase.end,2),
      duration:reviewRound(Math.max(0,phase.end-phase.start),2),
      damage:{player:0,enemy:0},casualties:{player:0,enemy:0},
      commanderDamage:{player:0,enemy:0}
    };
    record.ledger.timeBuckets.forEach(function(bucket){
      var midpoint=(bucket.tStart+bucket.tEnd)/2;
      var inPhase=phase.id==="decisive"
        ?midpoint>=phase.start&&midpoint<=phase.end+0.001
        :midpoint>=phase.start&&midpoint<phase.end;
      if(phase.start===phase.end&&phase.id!=="maneuver")inPhase=false;
      if(!inPhase)return;
      ["player","enemy"].forEach(function(side){
        stats.damage[side]+=bucket.damage[side]||0;
        stats.casualties[side]+=bucket.casualties[side]||0;
        stats.commanderDamage[side]+=bucket.commanderDamage[side]||0;
      });
    });
    ["player","enemy"].forEach(function(side){
      stats.damage[side]=reviewRound(stats.damage[side],1);
      stats.commanderDamage[side]=reviewRound(stats.commanderDamage[side],1);
    });
    return stats;
  });
}
function computeReviewTurningPoints(record){
  var points=[];
  var series=record.hpSeries||[];
  if(series.length>1){
    var best=null;
    for(var i=0;i<series.length;i++){
      for(var j=i+1;j<series.length&&series[j].t-series[i].t<=6.01;j++){
        if(series[j].t-series[i].t<3.9)continue;
        var before=series[i].sides.player.totalHp-series[i].sides.enemy.totalHp;
        var after=series[j].sides.player.totalHp-series[j].sides.enemy.totalHp;
        var swing=after-before;
        if(!best||Math.abs(swing)>Math.abs(best.swing)){
          best={start:series[i].t,end:series[j].t,swing:swing};
        }
      }
    }
    if(best&&Math.abs(best.swing)>=40){
      points.push({
        kind:"hp_swing",t:reviewRound(best.start,2),end:reviewRound(best.end,2),
        title:"最大生命差摆动",
        detail:formatTime(best.start)+"–"+formatTime(best.end)+" 内，蓝红全军生命差向"
          +(best.swing>0?"蓝方":"红方")+"摆动 "+reviewRound(Math.abs(best.swing),0)
          +" 点，是本场最陡的交换窗口；回看这段决策与接敌位置。"
      });
    }
  }
  ["player","enemy"].forEach(function(side){
    var first=record.ledger.commander[side].firstDamageAt;
    if(first!=null){
      points.push({kind:"commander_damage",t:first,side:side,
        title:reviewSideShort(side)+"主帅首次负伤",
        detail:formatTime(first)+" "+reviewSideName(side)
          +"主帅开始承伤；全场主帅实受 "
          +reviewRound(record.ledger.commander[side].damageTaken,1)
          +"，亲卫分担 "+reviewRound(record.ledger.commander[side].sharedByGuards,1)+"。"});
    }
    var times=record.ledger.guardBreaks[side].times||[];
    var bestCluster=null;
    times.forEach(function(start){
      var count=times.filter(function(t){return t>=start&&t<start+6;}).length;
      if(!bestCluster||count>bestCluster.count)bestCluster={start:start,count:count};
    });
    if(bestCluster&&bestCluster.count>=3){
      points.push({kind:"guard_break_cluster",t:bestCluster.start,side:side,
        title:reviewSideShort(side)+"破防簇",
        detail:formatTime(bestCluster.start)+" 起 6 秒内 "+reviewSideName(side)
          +" 出现 "+bestCluster.count+" 次破防，盾墙在这一窗口被集火/近战压垮。"});
    }
  });
  if(record.markers.firstContactAt!=null){
    points.push({kind:"first_contact",t:record.markers.firstContactAt,
      title:"首次短兵相接",
      detail:formatTime(record.markers.firstContactAt)
        +" 首次近战接敌；此前机动与阵型决定了谁先把克制关系送到对位上。"});
  }
  points.sort(function(a,b){return a.t-b.t;});
  record.turningPoints=points;
}
function finalizeReviewRecord(outcome,reason){
  var record=activeReviewRecord();
  if(!record)return null;
  sampleReviewHp(true);
  record.finished=true;
  record.finishedAt=new Date().toISOString();
  record.outcome=outcome;
  record.outcomeLabel=outcome==="victory"?"蓝方胜":outcome==="defeat"?"红方胜":"平局";
  record.reason=reason;
  record.duration=reviewRound(game.elapsed,3);
  record.durationTicks=game.tick;
  record.replay.durationTicks=game.tick;
  record.casualties=Object.assign({},game.casualties);
  record.combatStats=reviewClone(game.combatStats);
  record.agentStats={};
  ["player","enemy"].forEach(function(side){
    var runtime=game.agentRuntime[side];
    record.agentStats[side]=runtime?{
      decisions:runtime.decisions,acceptedCommands:runtime.acceptedCommands,
      commanderOrders:runtime.commanderOrders,rejectedBatches:runtime.rejectedBatches,
      rejectedCommands:runtime.rejectedCommands,errors:runtime.errors,
      lastDecisionAt:runtime.lastDecisionAt,lastError:runtime.lastError
    }:null;
    record.ledger.commander[side].finalHp=game.commanders[side]
      ?reviewRound(Math.max(0,game.commanders[side].hp),1):0;
  });
  record.finalState=reviewHpSnapshot();
  roundReviewLedger(record);
  computeReviewPhases(record);
  computeReviewTurningPoints(record);
  reviewEventAfterFinish(record,outcome,reason);
  saveReviewHistory(record);
  game.selectedReviewId=record.id;
  return record;
}
function reviewEventAfterFinish(record,outcome,reason){
  record.timeline.push({
    t:record.duration,tick:record.durationTicks,kind:"battle_end",side:null,
    title:"战斗结束 · "+record.outcomeLabel,detail:reason,key:true,
    data:{outcome:outcome}
  });
}
function loadReviewHistory(){
  try{
    var raw=window.localStorage.getItem(REVIEW_STORAGE_KEY);
    var parsed=raw?JSON.parse(raw):[];
    game.reviewHistory=Array.isArray(parsed)?parsed.filter(function(record){
      return record&&record.id&&record.schemaVersion===REVIEW_SCHEMA_VERSION;
    }):[];
  }catch(error){
    game.reviewHistory=[];
  }
  if(game.reviewHistory.length&&!game.selectedReviewId){
    game.selectedReviewId=game.reviewHistory[0].id;
  }
  return game.reviewHistory;
}
function persistReviewHistory(){
  var records=game.reviewHistory.slice(0,REVIEW_MAX_RECORDS);
  while(records.length){
    try{
      var text=JSON.stringify(records);
      if(text.length>REVIEW_MAX_STORAGE_CHARS&&records.length>1){
        records.pop();continue;
      }
      window.localStorage.setItem(REVIEW_STORAGE_KEY,text);
      game.reviewHistory=records;
      return true;
    }catch(error){
      if(records.length<=1){
        /* 单场过大时保留账本/时间线，放弃该场重演军令以便仍能复盘导出 */
        var slim=reviewClone(records[0]);
        if(slim.replay&&slim.replay.events&&slim.replay.events.length){
          slim.replay.events=[];slim.replay.manualInputEvents=[];
          slim.replay.strippedForStorage=true;
          records=[slim];continue;
        }
        return false;
      }
      records.pop();
    }
  }
  return false;
}
function saveReviewHistory(record){
  game.reviewHistory=game.reviewHistory.filter(function(item){return item.id!==record.id;});
  game.reviewHistory.unshift(record);
  persistReviewHistory();
}
function selectedReviewRecord(){
  if(game.reviewRecord&&game.reviewRecord.finished
    &&game.reviewRecord.id===game.selectedReviewId)return game.reviewRecord;
  var found=game.reviewHistory.find(function(record){
    return record.id===game.selectedReviewId;
  });
  if(found)return found;
  if(game.reviewRecord&&game.reviewRecord.finished)return game.reviewRecord;
  return game.reviewHistory[0]||null;
}
function reviewExportData(record){
  return{
    schemaVersion:REVIEW_SCHEMA_VERSION,
    exportedAt:new Date().toISOString(),
    fieldNotes:{
      purpose:"Snowfield 战后复盘与归因数据，供人或 AI 诊断胜负原因；不是策略协议快照。",
      sides:"player=蓝方玄甲，enemy=红方赤烬；outcome victory/defeat 以蓝方视角计。",
      damageMatrix:"ledger.damageMatrix[攻击方][来源兵种][目标兵种]=实际分配到该目标兵种的生命伤害；亲卫分担主帅伤害时记到亲卫兵种，含过量伤害。",
      methods:"ledger.damageByMethod 分 melee/arrow/charge/braceReflect；arc 侧背账与方法账重叠，不可相加。",
      blocked:"ledger.blocked.rawDamage 为被格挡攻击的原始入射伤害，未扣护甲与侧背修正，只作相对比较。",
      hpSeries:"约每 2 秒采样；totalHp 含主帅，combatHp 不含主帅，byType 给各兵种生命与存活数。",
      decisions:"decisions 按时间记录 Agent/CPU/手动决策摘要、接受与被拒数量；timeline 为对齐后的关键事件与决策索引。",
      phases:"phases 按首箭/首接敌与生命/兵力/主帅临界点拆分；阶段伤害按 2 秒时间桶中点归属，为近似归因。",
      replay:"replay.events 是被接受军令与手动命令在原 tick 的重放指令，manualInputEvents 是主帅移动输入变化；同种子重放应复现原场。"
    },
    battle:record
  };
}
function downloadReviewJson(record){
  if(!record)return false;
  var text=JSON.stringify(reviewExportData(record),null,2);
  var blob=new Blob([text],{type:"application/json;charset=utf-8"});
  var url=URL.createObjectURL(blob);
  var link=document.createElement("a");
  link.href=url;
  link.download="snowfield-review-seed"+record.seed+"-"+record.id+".json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(function(){URL.revokeObjectURL(url);},1000);
  showToast("复盘 JSON 已导出");
  return true;
}
function topReviewDamageFlows(record,side,limit){
  var flows=[];
  REVIEW_TYPES.forEach(function(source){
    REVIEW_TYPES.forEach(function(target){
      var damage=record.ledger.damageMatrix[side][source][target]||0;
      if(damage>0)flows.push({source:source,target:target,damage:damage});
    });
  });
  return flows.sort(function(a,b){return b.damage-a.damage;}).slice(0,limit||3);
}
function reviewSummaryText(record){
  if(!record)return "";
  var lines=[];
  lines.push("《雪原兵符》一页战报");
  lines.push("结果："+record.outcomeLabel+"（"+record.reason+"） 用时 "+formatTime(record.duration)
    +" · 种子 "+record.seed+(record.fairDuel?" · 公平对决同阵容":""));
  lines.push("统御：蓝方 "+record.controllers.player.displayName
    +" vs 红方 "+record.controllers.enemy.displayName);
  lines.push("阵容：蓝 "+TYPE_ORDER.map(function(t){return reviewTypeName(t)+record.rosters.player[t];}).join("/")
    +"（"+formatMoney(record.rosterCosts.player)+"）；红 "
    +TYPE_ORDER.map(function(t){return reviewTypeName(t)+record.rosters.enemy[t];}).join("/")
    +"（"+formatMoney(record.rosterCosts.enemy)+"）");
  lines.push("折损：蓝 "+record.casualties.player+" · 红 "+record.casualties.enemy
    +"；终局全军生命（含主帅）蓝 "+record.finalState.sides.player.totalHp
    +" · 红 "+record.finalState.sides.enemy.totalHp);
  lines.push("");
  lines.push("阶段拆分：");
  record.phases.forEach(function(phase){
    lines.push("- "+phase.name+" "+formatTime(phase.start)+"–"+formatTime(phase.end)
      +"：输出蓝 "+phase.damage.player+" / 红 "+phase.damage.enemy
      +"，折损蓝 "+phase.casualties.player+" / 红 "+phase.casualties.enemy
      +"，主帅承伤蓝 "+phase.commanderDamage.player+" / 红 "+phase.commanderDamage.enemy);
  });
  lines.push("");
  lines.push("关键账本（蓝 / 红）：");
  ["player","enemy"].forEach(function(side){
    var ledger=record.ledger,stats=record.combatStats[side];
    var arrows=ledger.arrows[side];
    var accuracy=arrows.shots?Math.round(arrows.hits/arrows.shots*100):0;
    lines.push("- "+reviewSideName(side)+"：总输出 "
      +reviewRound(REVIEW_TYPES.reduce(function(sum,t){
        return sum+ledger.damageDealtByType[side][t];
      },0),0)
      +"；近战 "+reviewRound(ledger.damageByMethod[side].melee,0)
      +" / 箭 "+reviewRound(ledger.damageByMethod[side].arrow,0)
      +" / 冲锋 "+reviewRound(ledger.damageByMethod[side].charge,0)
      +" / 拒马反伤 "+reviewRound(ledger.damageByMethod[side].braceReflect,0)
      +"；格挡 "+stats.blocks+"、破防 "+stats.guardBreaks+"、拒马 "+stats.braces
      +"、侧背击 "+stats.flankHits+"（"+reviewRound(ledger.arc[side].flankDamage,0)+" 伤）"
      +"；箭 "+arrows.hits+"/"+arrows.shots+"（"+accuracy+"%）"
      +"；主帅实受 "+reviewRound(ledger.commander[side].damageTaken,0)
      +"、亲卫分担 "+reviewRound(ledger.commander[side].sharedByGuards,0));
  });
  lines.push("");
  lines.push("主要伤害流向：");
  ["player","enemy"].forEach(function(side){
    lines.push("- "+reviewSideName(side)+"："+topReviewDamageFlows(record,side,4).map(function(flow){
      return reviewTypeName(flow.source)+"→"+reviewTypeName(flow.target)+" "
        +reviewRound(flow.damage,0);
    }).join("；"));
  });
  var rejected=["player","enemy"].map(function(side){
    var stats=record.agentStats&&record.agentStats[side];
    return stats?reviewSideShort(side)+"决策 "+stats.decisions+" 次、被拒 "+stats.rejectedBatches+" 批":null;
  }).filter(Boolean);
  if(rejected.length)lines.push("决策："+rejected.join("；")+"。");
  if(record.turningPoints.length){
    lines.push("");
    lines.push("转折点：");
    record.turningPoints.forEach(function(point){
      lines.push("- "+formatTime(point.t)+" "+point.title+"："+point.detail);
    });
  }
  lines.push("");
  lines.push("诊断提示（只陈述数据，不冒充因果）：先看阶段输出差在哪一段拉开，再对齐该时段 decisions 与 timeline；"
    +"若侧背伤/破防/主帅承伤显著偏高，优先查朝向、集火与亲卫站位；若箭命中率差大，查目标速度与停步时机。");
  return lines.join("\n");
}
function copyReviewSummary(record){
  if(!record)return Promise.resolve(false);
  var text=reviewSummaryText(record);
  function done(){showToast("一页战报已复制");return true;}
  if(navigator.clipboard&&navigator.clipboard.writeText){
    return navigator.clipboard.writeText(text).then(done,function(){
      return fallbackCopyReviewSummary(text)?done():false;
    });
  }
  return Promise.resolve(fallbackCopyReviewSummary(text)?done():false);
}
function fallbackCopyReviewSummary(text){
  var area=document.createElement("textarea");
  area.value=text;
  area.setAttribute("readonly","");
  area.style.position="fixed";area.style.left="-9999px";
  document.body.appendChild(area);
  area.select();
  var ok=false;
  try{ok=document.execCommand("copy");}catch(error){ok=false;}
  area.remove();
  if(!ok)showToast("复制失败，请导出 JSON");
  return ok;
}
function reviewMetricRows(record){
  var ledger=record.ledger,cs=record.combatStats;
  function totalDealt(side){
    return REVIEW_TYPES.reduce(function(sum,type){
      return sum+ledger.damageDealtByType[side][type];
    },0);
  }
  function totalTaken(side){
    return REVIEW_TYPES.reduce(function(sum,type){
      return sum+ledger.damageTakenByType[side][type];
    },0);
  }
  function arrowText(side){
    var arrows=ledger.arrows[side];
    return arrows.hits+"/"+arrows.shots+"（"
      +(arrows.shots?Math.round(arrows.hits/arrows.shots*100):0)+"%）";
  }
  function decisionText(side){
    var stats=record.agentStats&&record.agentStats[side];
    if(stats)return stats.decisions+" 次 / 被拒 "+stats.rejectedBatches+" 批";
    var count=record.decisions.filter(function(entry){return entry.side===side;}).length;
    return count?count+" 次":"—";
  }
  return[
    ["总输出 / 总承伤",reviewRound(totalDealt("player"),0)+" / "+reviewRound(totalTaken("player"),0),
      reviewRound(totalDealt("enemy"),0)+" / "+reviewRound(totalTaken("enemy"),0)],
    ["格挡（挡下原始伤害）",cs.player.blocks+"（"+reviewRound(ledger.blocked.player.rawDamage,0)+"）",
      cs.enemy.blocks+"（"+reviewRound(ledger.blocked.enemy.rawDamage,0)+"）"],
    ["破防",cs.player.guardBreaks,cs.enemy.guardBreaks],
    ["拒马 / 冲锋命中",cs.player.braces+" / "+ledger.chargeImpacts.player.total,
      cs.enemy.braces+" / "+ledger.chargeImpacts.enemy.total],
    ["侧背击（伤害）",cs.player.flankHits+"（"+reviewRound(ledger.arc.player.flankDamage,0)+"）",
      cs.enemy.flankHits+"（"+reviewRound(ledger.arc.enemy.flankDamage,0)+"）"],
    ["箭命中 / 发射",arrowText("player"),arrowText("enemy")],
    ["齐射爆发 / 挥空",ledger.arrows.player.volleyBursts+" / "+cs.player.whiffs,
      ledger.arrows.enemy.volleyBursts+" / "+cs.enemy.whiffs],
    ["主帅实受 / 亲卫分担",reviewRound(ledger.commander.player.damageTaken,0)+" / "
      +reviewRound(ledger.commander.player.sharedByGuards,0)+"（"+cs.player.guardRedirects+" 次）",
      reviewRound(ledger.commander.enemy.damageTaken,0)+" / "
      +reviewRound(ledger.commander.enemy.sharedByGuards,0)+"（"+cs.enemy.guardRedirects+" 次）"],
    ["决策 / 被拒",decisionText("player"),decisionText("enemy")]
  ];
}
function renderReviewHistory(){
  var box=$("review-history");
  if(!box)return;
  if(!game.reviewHistory.length){
    box.innerHTML='<div class="review-empty">尚无战录。打完一局后，这里会保留最近 '
      +REVIEW_MAX_RECORDS+' 场，可查看、导出或删除。</div>';
    return;
  }
  box.innerHTML=game.reviewHistory.map(function(record){
    var when=record.finishedAt?new Date(record.finishedAt):null;
    var whenText=when&&isFinite(when.getTime())
      ?when.toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})
      :"时间未知";
    return '<div class="review-history-row'+(record.id===game.selectedReviewId?" active":"")+'">'
      +"<div><strong>"+escapeHtml(record.outcomeLabel||"未完成")+"</strong> · "
      +escapeHtml(record.controllers.player.displayName)+" vs "
      +escapeHtml(record.controllers.enemy.displayName)
      +"<small>"+escapeHtml(whenText)+" · 用时 "+formatTime(record.duration)
      +" · 种子 "+record.seed+(record.fairDuel?" · 公平对决":"")
      +" · 折损蓝 "+record.casualties.player+" / 红 "+record.casualties.enemy+"</small></div>"
      +'<div class="review-history-actions">'
      +'<button type="button" data-review-action="view" data-review-id="'+escapeHtml(record.id)+'">查看</button>'
      +'<button type="button" data-review-action="export" data-review-id="'+escapeHtml(record.id)+'">导出</button>'
      +'<button type="button" data-review-action="delete" data-review-id="'+escapeHtml(record.id)+'">删除</button>'
      +"</div></div>";
  }).join("");
}
function reviewMatrixHtml(record,side){
  var max=0;
  REVIEW_TYPES.forEach(function(source){
    REVIEW_TYPES.forEach(function(target){
      max=Math.max(max,record.ledger.damageMatrix[side][source][target]||0);
    });
  });
  var head="<tr><th>"+reviewSideName(side)+"输出↓ / 承伤→</th>"
    +REVIEW_TYPES.map(function(type){
      return "<th>"+reviewTypeName(type)+"</th>";
    }).join("")+"</tr>";
  var rows=REVIEW_TYPES.map(function(source){
    return "<tr><td>"+reviewTypeName(source)+"</td>"
      +REVIEW_TYPES.map(function(target){
        var value=record.ledger.damageMatrix[side][source][target]||0;
        var alpha=max?Math.min(0.72,value/max*0.72):0;
        var color=side==="player"?"51,72,94":"165,68,53";
        return '<td style="background:rgba('+color+","+alpha.toFixed(2)+')">'
          +(value?reviewRound(value,0):"·")+"</td>";
      }).join("")+"</tr>";
  }).join("");
  return '<div class="matrix-wrap"><h4>'+reviewSideName(side)
    +'伤害矩阵</h4><table class="review-table damage-matrix"><thead>'
    +head+"</thead><tbody>"+rows+"</tbody></table></div>";
}
function reviewMethodHtml(record,side){
  var values=REVIEW_METHODS.map(function(method){
    return{method:method,value:record.ledger.damageByMethod[side][method]||0};
  });
  var max=Math.max.apply(null,values.map(function(item){return item.value;}).concat([1]));
  return "<h4 style=\"font-family:var(--serif);margin:0 0 7px;letter-spacing:.08em\">"
    +reviewSideName(side)+"输出方式</h4>"
    +values.map(function(item){
      return '<div class="method-row"><span>'+REVIEW_METHOD_NAMES[item.method]
        +'</span><span class="method-track"><i class="'+(side==="enemy"?"red":"")
        +'" style="width:'+Math.round(item.value/max*100)+'%"></i></span><output>'
        +reviewRound(item.value,0)+"</output></div>";
    }).join("")
    +'<div class="method-row"><span>侧背修饰</span><span class="method-track"><i class="'
    +(side==="enemy"?"red":"")+'" style="width:'
    +Math.round(Math.min(100,record.ledger.arc[side].flankDamage/max*100))
    +'%"></i></span><output>'+reviewRound(record.ledger.arc[side].flankDamage,0)
    +"</output></div>";
}
function reviewTimelineHtml(record){
  var events=record.timeline.filter(function(event){
    if(reviewTimelineFilter==="all")return true;
    if(reviewTimelineFilter==="key")return event.key;
    if(reviewTimelineFilter==="decision")return event.kind==="decision";
    if(reviewTimelineFilter==="casualty")return event.kind==="casualty"||event.kind==="commander_death";
    if(reviewTimelineFilter==="mechanic"){
      return ["guard_break","brace","charge_impact","volley","commander_damage"].indexOf(event.kind)>=0;
    }
    return true;
  });
  if(!events.length)return '<div class="review-empty">这一类暂无事件。</div>';
  var kindNames={battle_start:"开局",first_arrow:"首箭",first_contact:"接敌",
    first_damage:"首伤",decision:"决策",casualty:"阵亡",commander_death:"主帅",
    commander_damage:"主帅",guard_break:"破防",brace:"拒马",charge_impact:"冲锋",
    volley:"齐射",controller_change:"统御",manual_order:"军令",battle_end:"结束"};
  return events.map(function(event){
    return '<button type="button" class="timeline-row" data-review-seek="'+event.t
      +'" title="跳到该时刻重演"><time>'+formatTime(event.t)+'</time>'
      +'<span class="timeline-kind">'+escapeHtml(kindNames[event.kind]||event.kind)+"</span>"
      +'<span class="timeline-copy"><strong>'+escapeHtml(event.title)+"</strong>"
      +(event.detail?"<small>"+escapeHtml(event.detail)+"</small>":"")
      +"</span></button>";
  }).join("");
}
function renderReview(){
  renderReviewHistory();
  var record=selectedReviewRecord();
  var content=$("review-content");
  if(!record){
    $("review-subtitle").textContent="伤害账本、决策日志与生命曲线对齐到同一条时间线，用来回答为什么赢、为什么输。";
    content.innerHTML='<div class="review-empty">还没有可复盘的战斗。先在编军页选好双方统御——测 Agent 强弱建议先点「公平对决」——打完一局后回来，这里会有完整账本。</div>';
    return;
  }
  game.selectedReviewId=record.id;
  renderReviewHistory();
  var replayable=record.replay&&Array.isArray(record.replay.events)
    &&!record.replay.strippedForStorage;
  var liveBattle=game.phase==="battle"&&!game.replayActive;
  $("review-subtitle").textContent=record.outcomeLabel+" · 蓝方 "
    +record.controllers.player.displayName+" vs 红方 "
    +record.controllers.enemy.displayName+" · 种子 "+record.seed
    +" · 用时 "+formatTime(record.duration)
    +(record.fairDuel?" · 公平对决同阵容":"")
    +"。"+record.reason;
  var metricRows=reviewMetricRows(record).map(function(row){
    return "<tr><td>"+escapeHtml(row[0])+'</td><td class="blue">'
      +escapeHtml(row[1])+'</td><td class="red">'+escapeHtml(row[2])+"</td></tr>";
  }).join("");
  var phaseHtml=record.phases.map(function(phase){
    return '<div class="phase-cell"><h4>'+escapeHtml(phase.name)+"</h4><time>"
      +formatTime(phase.start)+"–"+formatTime(phase.end)+" · "
      +reviewRound(phase.duration,0)+" 秒</time><p>"+escapeHtml(phase.note)
      +"<br>输出 <b class=\"blue\">蓝 "+phase.damage.player
      +'</b> / <b class="red">红 '+phase.damage.enemy+"</b>"
      +"<br>折损 蓝 "+phase.casualties.player+" / 红 "+phase.casualties.enemy
      +"<br>主帅承伤 蓝 "+phase.commanderDamage.player
      +" / 红 "+phase.commanderDamage.enemy+"</p></div>";
  }).join("");
  var turningHtml=record.turningPoints.length?record.turningPoints.map(function(point){
    return '<div class="turning-item"><strong>'+escapeHtml(point.title)+"</strong> "
      +'<button type="button" data-review-seek="'+point.t+'">'
      +formatTime(point.t)+" 重演</button><br>"+escapeHtml(point.detail)+"</div>";
  }).join(""):'<div class="turning-item">本场没有显著摆动窗口，胜负更像全程交换的累积。</div>';
  var filters=[["key","关键事件"],["all","全部"],["decision","决策"],
    ["casualty","伤亡"],["mechanic","机制"]].map(function(item){
      return '<button type="button" data-timeline-filter="'+item[0]+'" class="'
        +(reviewTimelineFilter===item[0]?"active":"")+'">'+item[1]+"</button>";
    }).join("");
  content.innerHTML=
    '<div class="review-actions">'
    +'<button type="button" class="primary" data-review-action="replay"'
    +(!replayable||liveBattle?" disabled":"")+">进入视觉重演</button>"
    +'<button type="button" data-review-action="export-current">导出 JSON（给 AI）</button>'
    +'<button type="button" data-review-action="copy-current">复制一页战报</button>'
    +(liveBattle?'<span class="review-note">战斗进行中不可进入重演，以免中断本场；可先查看历史战录。</span>'
      :!replayable?'<span class="review-note">这场战录为节省本机空间已去掉重演军令，账本与导出仍完整。</span>'
      :'<span class="review-note">重演按种子与录制军令确定性重跑，结束时校验伤亡与关键统计是否与原场一致。</span>')
    +"</div>"
    +'<section class="review-section"><h3>战果总览</h3><div class="review-summary">'
    +"<div><span>结果</span><strong>"+escapeHtml(record.outcomeLabel)+"</strong><small>"
    +escapeHtml(record.reason)+"</small></div>"
    +"<div><span>用时 / 种子</span><strong>"+formatTime(record.duration)+"</strong><small>种子 "
    +record.seed+(record.fairDuel?" · 公平对决":"")+"</small></div>"
    +"<div><span>折损 蓝 / 红</span><strong>"+record.casualties.player+" / "
    +record.casualties.enemy+"</strong><small>含主帅</small></div>"
    +"<div><span>终局生命 蓝 / 红</span><strong>"
    +reviewRound(record.finalState.sides.player.totalHp,0)+" / "
    +reviewRound(record.finalState.sides.enemy.totalHp,0)
    +"</strong><small>全军含主帅</small></div>"
    +"<div><span>军费 蓝 / 红</span><strong>"+formatMoney(record.rosterCosts.player)
    +" / "+formatMoney(record.rosterCosts.enemy)+"</strong><small>"
    +(record.rosterCosts.player===record.rosterCosts.enemy?"等军费":"军费不等，强弱结论需打折")
    +"</small></div></div></section>"
    +'<section class="review-section"><h3>阶段拆分<small>首箭 '
    +(record.markers.firstArrowAt==null?"—":formatTime(record.markers.firstArrowAt))
    +" · 首接敌 "
    +(record.markers.firstContactAt==null?"—":formatTime(record.markers.firstContactAt))
    +" · 决战始于 "+formatTime(record.markers.decisiveAt||record.duration)
    +'</small></h3><div class="phase-grid">'+phaseHtml+"</div></section>"
    +'<section class="review-section"><h3>关键账本对照</h3>'
    +'<table class="review-table"><thead><tr><th>指标</th><th>蓝方玄甲</th><th>红方赤烬</th></tr></thead><tbody>'
    +metricRows+"</tbody></table>"
    +'<p class="review-note">格挡/破防/拒马/侧背击/箭命中与结算页同一口径；侧背伤是弧区修饰，与输出方式账重叠；总输出与主帅承伤含最后一击的过量伤害。</p></section>'
    +'<section class="review-section"><h3>伤害账本<small>行=来源兵种，列=承伤兵种；亲卫分担记到亲卫兵种</small></h3>'
    +'<div class="review-grid"><div>'+reviewMatrixHtml(record,"player")
    +reviewMethodHtml(record,"player")+'</div><div>'
    +reviewMatrixHtml(record,"enemy")+reviewMethodHtml(record,"enemy")
    +"</div></div></section>"
    +'<section class="review-section"><h3>全军生命曲线<small>每约 2 秒采样，含主帅</small></h3>'
    +'<canvas id="review-hp-chart" aria-label="双方全军生命随时间变化曲线"></canvas>'
    +'<div class="chart-legend"><span><i style="background:var(--player)"></i>蓝方玄甲</span>'
    +'<span><i style="background:var(--enemy)"></i>红方赤烬</span>'
    +"<span>竖线：首箭 / 首接敌 / 决战</span></div></section>"
    +'<section class="review-section"><h3>转折点</h3><div class="turning-list">'
    +turningHtml+"</div></section>"
    +'<section class="review-section"><h3>事件与决策时间线<small>点时间戳跳入重演</small></h3>'
    +'<div class="timeline-filters">'+filters+'</div>'
    +'<div class="review-timeline">'+reviewTimelineHtml(record)+"</div>"
    +'<p class="review-note">导出 JSON 含 schemaVersion、fieldNotes、阵容/统御/种子、完整账本、生命序列、'
    +"决策摘要、时间线、阶段、转折点与重演军令，可直接交给 AI 诊断。</p></section>";
  drawReviewHpChart(record);
}
function drawReviewHpChart(record){
  var canvas=$("review-hp-chart");
  if(!canvas||!record.hpSeries.length)return;
  var rect=canvas.getBoundingClientRect();
  var width=Math.max(300,rect.width||900),height=Math.max(200,rect.height||280);
  var dpr=Math.min(2,window.devicePixelRatio||1);
  canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
  var ctx=canvas.getContext("2d");
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,width,height);
  var pad={left:52,right:16,top:16,bottom:34};
  var plotW=width-pad.left-pad.right,plotH=height-pad.top-pad.bottom;
  var maxT=Math.max(1,record.duration);
  var maxHp=Math.max.apply(null,record.hpSeries.map(function(point){
    return Math.max(point.sides.player.totalHp,point.sides.enemy.totalHp);
  }).concat([1]));
  maxHp*=1.08;
  ctx.strokeStyle="rgba(23,24,20,.14)";ctx.fillStyle="#8b8e85";
  ctx.font="11px sans-serif";ctx.lineWidth=1;
  for(var i=0;i<=4;i++){
    var y=pad.top+plotH*i/4;
    ctx.beginPath();ctx.moveTo(pad.left,y);ctx.lineTo(pad.left+plotW,y);ctx.stroke();
    ctx.fillText(String(Math.round(maxHp*(1-i/4))),8,y+4);
  }
  for(var j=0;j<=4;j++){
    var x=pad.left+plotW*j/4;
    ctx.fillText(formatTime(maxT*j/4),x-14,height-10);
  }
  function marker(t,label){
    if(t==null||!isFinite(t))return;
    var x=pad.left+plotW*clamp(t/maxT,0,1);
    ctx.strokeStyle="rgba(177,138,72,.65)";
    ctx.beginPath();ctx.moveTo(x,pad.top);ctx.lineTo(x,pad.top+plotH);ctx.stroke();
    ctx.fillStyle="#8b6f35";ctx.fillText(window.__sfTr?window.__sfTr(label):label,x+3,pad.top+11);
  }
  marker(record.markers.firstArrowAt,"首箭");
  marker(record.markers.firstContactAt,"接敌");
  marker(record.markers.decisiveAt,"决战");
  [["player","#33485e"],["enemy","#a54435"]].forEach(function(pair){
    ctx.strokeStyle=pair[1];ctx.lineWidth=2.4;ctx.beginPath();
    record.hpSeries.forEach(function(point,index){
      var x=pad.left+plotW*clamp(point.t/maxT,0,1);
      var y=pad.top+plotH*(1-point.sides[pair[0]].totalHp/maxHp);
      if(index===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
    });
    ctx.stroke();
  });
}
function openReviewCenter(recordId){
  if(recordId)game.selectedReviewId=recordId;
  loadReviewHistory();
  if(game.reviewRecord&&game.reviewRecord.finished
    &&!game.reviewHistory.some(function(record){return record.id===game.reviewRecord.id;})){
    game.reviewHistory.unshift(game.reviewRecord);
  }
  $("review-center").hidden=false;
  renderReview();
  var sheet=$("review-sheet");
  if(sheet&&sheet.focus)sheet.focus({preventScroll:true});
  game.reviewPausedBattle=false;
  if(game.phase==="battle"&&!game.replayActive&&!game.paused){
    setPaused(true);
    $("pause-veil").hidden=true;
    game.reviewPausedBattle=true;
  }
}
function closeReviewCenter(){
  $("review-center").hidden=true;
  if(game.reviewPausedBattle&&game.phase==="battle"&&!game.replayActive){
    setPaused(false);
  }
  game.reviewPausedBattle=false;
}
function currentManualInputState(){
  if(game.replayActive){
    return game.replayManualInput||{keys:new Set(),yaw:0,joyX:0,joyY:0};
  }
  return{keys:input.keys,yaw:input.yaw,joyX:input.joyX,joyY:input.joyY};
}
function sampleReviewManualInput(){
  var record=activeReviewRecord();
  if(!record||game.control.player!=="manual")return;
  var keys=["KeyW","KeyA","KeyS","KeyD","ArrowUp","ArrowDown","ArrowLeft","ArrowRight",
    "ShiftLeft","ShiftRight"].filter(function(code){return input.keys.has(code);});
  var sample={
    tick:game.tick,t:reviewRound(game.elapsed,3),keys:keys,
    yaw:reviewRound(input.yaw,5),joyX:reviewRound(input.joyX,4),
    joyY:reviewRound(input.joyY,4)
  };
  var signature=JSON.stringify([sample.keys,sample.yaw,sample.joyX,sample.joyY]);
  if(signature!==reviewLastManualSample){
    reviewLastManualSample=signature;
    record.replay.manualInputEvents.push(sample);
  }
}
function captureReviewContext(){
  return{
    phase:game.phase,seed:game.seed,budget:game.budget,
    roster:Object.assign({},game.roster),
    formations:Object.assign({},game.formations),
    enemyRoster:Object.assign({},game.enemyRoster),
    enemyFormations:Object.assign({},game.enemyFormations),
    control:Object.assign({},game.control),
    agentKey:Object.assign({},game.agentKey)
  };
}
function restoreReviewContext(context){
  if(!context)return;
  game.seed=context.seed;game.budget=context.budget;
  game.roster=Object.assign({},context.roster);
  game.formations=Object.assign({},context.formations);
  game.enemyRoster=Object.assign({},context.enemyRoster);
  game.enemyFormations=Object.assign({},context.enemyFormations);
  game.control=Object.assign({},context.control);
  game.agentKey=Object.assign({},context.agentKey);
  validateControllers();
  ["player","enemy"].forEach(function(side){
    game.agentRuntime[side]=game.control[side]==="agent"&&game.agentKey[side]
      ?freshAgentRuntime(side,game.agentKey[side]):null;
  });
  createArmyPanel();
  updateDeployment();
  refreshControllerSelects();
  updateControlUi();
}
function replaySetController(side,descriptor){
  if(!descriptor)return;
  var changed=game.control[side]!==descriptor.control
    ||game.agentKey[side]!==(descriptor.key||null);
  game.control[side]=descriptor.control;
  game.agentKey[side]=descriptor.key||null;
  if(descriptor.control==="agent"){
    if(changed||!game.agentRuntime[side]){
      game.agentRuntime[side]=freshAgentRuntime(side,descriptor.key||"replay-agent");
    }
  }else{
    game.agentRuntime[side]=null;
    game.commanderOrders[side]=null;
    if(game.orders[side])delete game.orders[side].commander;
  }
  if(side==="player"){
    game.playerIntervention=descriptor.control==="manual";
    if(changed){
      game.manualControl.player.forEach(function(id){
        game.unitOrders.player.delete(id);
      });
      game.manualControl.player.clear();
    }
  }
  updateControlUi();
  if(game.replayActive)$("command-dock").style.display="none";
}
function applyReplayEvent(event){
  if(!event)return;
  if(event.kind==="agentCommands"){
    var runtime=game.agentRuntime[event.side]
      ||{agentId:(event.agentKey||"replay-agent")+"@"+event.side,
        squads:{},commanderOrders:0};
    (event.commands||[]).forEach(function(command){
      applyAgentCommand(event.side,reviewClone(command),runtime);
    });
  }else if(event.kind==="cpuCommands"){
    (event.commands||[]).forEach(function(command){
      if(command.type==="formation"){
        setFormation(event.side,command.group,command.formation,true);
      }else{
        issueOrder(event.side,command.group,command.action,command.target||null,true);
      }
    });
    var commander=game.commanders[event.side];
    if(commander&&event.commanderAiTarget){
      commander.aiTarget=new THREE.Vector3(
        event.commanderAiTarget.x,0,event.commanderAiTarget.z);
    }
  }else if(event.kind==="quickIntent"){
    input.pointerGround=event.pointerGround||null;
    var intent=QUICK_INTENTS[event.key];
    if(intent)intent();
  }else if(event.kind==="manualUnitCommand"){
    if(event.selectionFormation)game.selectionFormation=event.selectionFormation;
    executeUnitCommandFor("player",event.unitIds||[],event.action,
      event.target||null,"player",null);
  }else if(event.kind==="manualFormation"){
    executeUnitFormation(event.unitIds||[],event.formation);
  }else if(event.kind==="intervention"){
    game.playerIntervention=!!event.enabled;
    if(!event.enabled){
      game.manualControl.player.forEach(function(id){
        game.unitOrders.player.delete(id);
      });
      game.manualControl.player.clear();
    }
    updateSelectionUi();
  }else if(event.kind==="controllerChange"){
    replaySetController(event.side,event.descriptor);
  }
}
function prepareReplayEventLists(record){
  var events=(record.replay.events||[]).slice().sort(function(a,b){
    return (a.seq||0)-(b.seq||0);
  });
  game.replayEventLists={
    between:events.filter(function(event){return event.stage!=="inTick";}),
    inTick:events.filter(function(event){return event.stage==="inTick";}),
    manual:(record.replay.manualInputEvents||[]).slice()
      .sort(function(a,b){return a.tick-b.tick;})
  };
  game.replayEventIndex={between:0,inTick:0,manual:0};
}
function applyReplayBetweenEvents(){
  if(!game.replayActive||!game.replayEventLists)return;
  var list=game.replayEventLists.between;
  while(game.replayEventIndex.between<list.length
    &&list[game.replayEventIndex.between].tick<=game.tick){
    applyReplayEvent(list[game.replayEventIndex.between]);
    game.replayEventIndex.between++;
  }
}
function applyReplayInTickEvents(){
  if(!game.replayActive||!game.replayEventLists)return;
  var list=game.replayEventLists.inTick;
  while(game.replayEventIndex.inTick<list.length
    &&list[game.replayEventIndex.inTick].tick<=game.tick){
    applyReplayEvent(list[game.replayEventIndex.inTick]);
    game.replayEventIndex.inTick++;
  }
  var manual=game.replayEventLists.manual;
  while(game.replayEventIndex.manual<manual.length
    &&manual[game.replayEventIndex.manual].tick<=game.tick){
    var sample=manual[game.replayEventIndex.manual];
    game.replayManualInput={
      keys:new Set(sample.keys||[]),yaw:sample.yaw||0,
      joyX:sample.joyX||0,joyY:sample.joyY||0
    };
    game.replayEventIndex.manual++;
  }
}
function restartReplaySimulation(record){
  game.seed=record.seed;
  game.budget=record.budget;
  game.roster=Object.assign({},record.rosters.player);
  game.enemyRoster=Object.assign({},record.rosters.enemy);
  game.formations=Object.assign({},record.formations.player);
  game.enemyFormations=Object.assign({},record.formations.enemy);
  game.control={
    player:record.replay.initialControllers.player.control,
    enemy:record.replay.initialControllers.enemy.control
  };
  game.agentKey={
    player:record.replay.initialControllers.player.key||null,
    enemy:record.replay.initialControllers.enemy.key||null
  };
  game.replayEnded=false;
  game.replayManualInput={keys:new Set(),yaw:0,joyX:0,joyY:0};
  prepareReplayEventLists(record);
  startBattle({replay:true});
  game.cameraMode="free";
  input.pitch=0.55;input.distance=128;input.yaw=0;
  cameraTarget.set(0,0,0);game.cameraFocus.set(0,0,0);
  updateCameraModeUi();
  $("command-dock").style.display="none";
  document.body.classList.add("replaying");
  $("replay-bar").hidden=false;
  $("replay-scrub").max=record.duration;
  updateReplayBar();
}
function startReplay(record,seekSeconds,autoplay){
  if(!record||!record.replay||record.replay.strippedForStorage)return false;
  if(game.phase==="battle"&&!game.replayActive){
    showToast("战斗进行中不可进入重演，以免中断本场");
    return false;
  }
  if(!game.replayActive)game.replayReturn=captureReviewContext();
  game.replayActive=true;
  game.replayRecord=record;
  game.selectedReviewId=record.id;
  $("review-center").hidden=true;
  game.reviewPausedBattle=false;
  restartReplaySimulation(record);
  if(seekSeconds&&seekSeconds>0)seekReplay(seekSeconds);
  game.paused=!autoplay;
  $("pause-veil").hidden=true;
  $("replay-status").textContent="按种子与录制军令确定性重跑；拖动进度或点复盘时间戳跳转。";
  updateReplayBar();
  return true;
}
function seekReplay(seconds){
  var record=game.replayRecord;
  if(!game.replayActive||!record)return false;
  var targetTick=clamp(Math.round((Number(seconds)||0)*30),0,record.durationTicks||0);
  if(targetTick<game.tick||game.replayEnded&&targetTick<record.durationTicks){
    restartReplaySimulation(record);
  }
  game.paused=true;
  var guard=0;
  while(game.tick<targetTick&&!game.replayEnded&&guard<20000){
    applyReplayBetweenEvents();
    updateBattle(1/30);
    guard++;
  }
  $("pause-veil").hidden=true;
  if(!game.replayEnded){
    $("replay-status").textContent="按种子与录制军令确定性重跑；拖动进度或点复盘时间戳跳转。";
  }
  updateHud(true);
  updateReplayBar();
  return true;
}
function verifyReplay(record){
  var snapshot=reviewHpSnapshot();
  var fields=["blocks","guardBreaks","whiffs","braces","flankHits","shots","hits",
    "misses","guardRedirects"];
  var exact=game.casualties.player===record.casualties.player
    &&game.casualties.enemy===record.casualties.enemy
    &&["player","enemy"].every(function(side){
      return fields.every(function(field){
        return (game.combatStats[side][field]||0)
          ===(record.combatStats[side][field]||0);
      })&&Math.abs(snapshot.sides[side].totalHp
        -record.finalState.sides[side].totalHp)<=1.5;
    });
  return exact;
}
function finishReplayPlayback(outcome,reason){
  var record=game.replayRecord;
  game.replayEnded=true;
  game.paused=true;
  $("pause-veil").hidden=true;
  if(record){
    var exact=verifyReplay(record);
    $("replay-status").textContent=(exact
      ?"重演校验通过：伤亡、格挡/破防/拒马/侧背击/箭命中与终局生命均与原场一致。"
      :"重演已到终局，但与原场统计有差异；账本仍以原场记录为准。")
      +" 原场结果："+record.outcomeLabel+"。";
  }
  updateReplayBar();
  return true;
}
function updateReplayBar(){
  var record=game.replayRecord;
  if(!record||$("replay-bar").hidden)return;
  $("replay-scrub").value=Math.min(record.duration,game.elapsed);
  $("replay-speed").value=String(game.speed);
  $("replay-time").textContent=formatTime(game.elapsed)+" / "+formatTime(record.duration);
  $("replay-play").textContent=game.replayEnded?"从头重演":game.paused?"播放":"暂停";
}
function exitReplay(){
  var record=game.replayRecord;
  var context=game.replayReturn;
  if(!game.replayActive||!record)return false;
  document.body.classList.remove("replaying");
  if(context&&context.phase==="result"){
    if(!game.replayEnded)seekReplay(record.duration);
    game.replayActive=false;
    $("replay-bar").hidden=true;
    restoreReviewContext(context);
    game.phase="result";
    game.resultShown=true;
    game.paused=true;
    $("deployment").hidden=true;
    $("game-hud").hidden=false;
    $("battle-stamp").hidden=false;
    $("result-screen").hidden=false;
    $("pause-veil").hidden=true;
    $("command-dock").style.display=game.control.player==="manual"?"":"none";
  }else{
    game.replayActive=false;
    $("replay-bar").hidden=true;
    restoreReviewContext(context);
    returnToDeployment();
  }
  game.replayRecord=null;
  game.replayReturn=null;
  game.replayEnded=false;
  openReviewCenter(record.id);
  return true;
}

/* ============ 军令 ============ */
function orderFor(unit){
  var globalOrder=resolveEffectiveOrder(game.orders[unit.side]||{},unit);
  var individualOrder=game.unitOrders[unit.side].get(unit.id)||null;
  return resolveUnitOrder(globalOrder,individualOrder,game.manualControl[unit.side].has(unit.id));
}
function groupContains(group,unitType){
  if(group==="all")return true;
  if(group==="infantry")return TYPES[unitType]&&TYPES[unitType].role==="infantry";
  if(group==="cavalry")return TYPES[unitType]&&TYPES[unitType].role==="cavalry";
  return group===unitType;
}
function reanchorGroupAt(side,group,center,formation){
  var targets=liveUnits(side).filter(function(u){return u.type!=="commander"&&groupContains(group,u.type);});
  if(!targets.length)return false;
  var homes=formationHomesAtCenter(targets,center,formation||"line",side==="player"?1:-1);
  homes.forEach(function(home){
    home.unit.formation=formation||"line";
    home.unit.home.set(home.x,0,home.z);
    home.unit.formationTarget.set(home.x,0,home.z);
    home.unit.formationOffset={x:home.x-center.x,z:home.z-center.z};
  });
  return true;
}
function normalizeOrderTarget(target){
  if(!target||typeof target!=="object")return null;
  var normalized={};
  if(isFinite(target.x)&&isFinite(target.z)){normalized.x=Number(target.x);normalized.z=Number(target.z);}
  if(typeof target.priority==="string")normalized.priority=target.priority;
  if(typeof target.type==="string")normalized.type=target.type;
  if(isFinite(target.radius))normalized.radius=Number(target.radius);
  if(isFinite(target.unitId))normalized.unitId=Number(target.unitId);
  return Object.keys(normalized).length?normalized:null;
}
function issueOrder(side,group,action,target,silent){
  if(!GROUP_NAMES[group]||!ACTION_NAMES[action])return false;
  var normalizedTarget=normalizeOrderTarget(target);
  var version=++game.nextOrderVersion;
  setVersionedOrder(game.orders[side],group,action,normalizedTarget,version,game.elapsed);
  if(action==="move"&&normalizedTarget&&isFinite(normalizedTarget.x)){
    reanchorGroupAt(side,group,normalizedTarget,"line");
  }else if(action==="regroup"){
    var commander=game.commanders[side];
    var center=normalizedTarget&&isFinite(normalizedTarget.x)?normalizedTarget
      :(commander&&!commander.dead?{x:commander.pos.x,z:commander.pos.z}:null);
    if(center)reanchorGroupAt(side,group,center,"line");
  }
  if(!silent){
    addLog((side==="player"?"我方":"敌方")+GROUP_NAMES[group]+"："+ACTION_NAMES[action],side);
    if(side==="player")flashOrder(GROUP_NAMES[group]+" · "+ACTION_NAMES[action]);
  }
  return true;
}
function setControl(side,mode){
  return setController(side,mode);
}
function setFormation(side,group,formation,silent){
  if(!FORMATIONS[formation])return false;
  var targets=liveUnits(side).filter(function(u){return u.type!=="commander"&&groupContains(group,u.type);});
  if(!targets.length)return false;
  var center=targets.reduce(function(c,u){c.x+=u.pos.x;c.z+=u.pos.z;return c;},{x:0,z:0});
  center.x/=targets.length;center.z/=targets.length;
  var assignments=assignFormationHomes(targets,formation,side==="player"?1:-1);
  assignments.forEach(function(a){
    a.unit.formation=formation;
    a.unit.home.set(a.x,0,a.z);
    a.unit.formationTarget.set(a.x,0,a.z);
    a.unit.formationOffset={x:a.x-center.x,z:a.z-center.z};
  });
  if(!silent)addLog((side==="player"?"我方":"敌方")+GROUP_NAMES[group]+"改列"+FORMATIONS[formation]+"。",side);
  return true;
}
/* ============ 意图军令（快捷键 1–6，按新机制重做） ============
   手动玩家的一键战术意图：内部仍走现有群体/单位军令（冲锋状态机、齐射计时、
   保护命令不变），另加每单位 quick role 表达群体军令说不清的协同——
   拒马朝向、长枪跟进距离、包抄路线避枪阵、亲卫圈站位、后撤阵位。
   不改策略协议/快照，Agent 与 CPU 不受影响。意图持续生效直到新意图替换；
   选中部队的细操军令清除该单位 role 并覆盖之。 */
function qType(type){return liveUnits("player").filter(function(u){return u.type===type;});}
function qCentroid(units,fallback){
  if(!units.length)return fallback||{x:0,z:0};
  return{x:units.reduce(function(s,u){return s+u.pos.x;},0)/units.length,
    z:units.reduce(function(s,u){return s+u.pos.z;},0)/units.length};
}
function qAxes(){
  var own=qCentroid(combatants("player"),{x:0,z:55});
  var enemy=qCentroid(combatants("enemy"),{x:0,z:-55});
  var dx=enemy.x-own.x,dz=enemy.z-own.z,len=Math.hypot(dx,dz);
  var f=len>1?{x:dx/len,z:dz/len}:{x:0,z:-1};
  return{own:own,enemy:enemy,f:f,r:{x:-f.z,z:f.x}};
}
function qPoint(center,axes,lateral,forward){
  return{x:clamp(center.x+axes.r.x*lateral+axes.f.x*forward,-84,84),
    z:clamp(center.z+axes.r.z*lateral+axes.f.z*forward,-84,84)};
}
function qSetRole(units,role,extra){
  units.forEach(function(unit){
    game.manualControl.player.delete(unit.id);
    game.unitOrders.player.delete(unit.id);
    unit.quick=Object.assign({role:role,issuedAt:game.elapsed},extra||{});
  });
}
function qLaterals(units,spacing){
  var sorted=units.slice().sort(function(a,b){return a.slot-b.slot||a.id-b.id;});
  var map={};
  sorted.forEach(function(unit,i){map[unit.id]=(i-(sorted.length-1)/2)*spacing;});
  return map;
}
/* 沿 r 轴排横列（多排向后），写入 home/formationTarget，返回半宽 */
function qAssignLine(units,center,axes,spacing,forwardBase){
  if(!units.length)return 0;
  var sorted=units.slice().sort(function(a,b){
    var pa=(a.pos.x-center.x)*axes.r.x+(a.pos.z-center.z)*axes.r.z;
    var pb=(b.pos.x-center.x)*axes.r.x+(b.pos.z-center.z)*axes.r.z;
    return pa-pb;
  });
  var cols=Math.min(sorted.length,11);
  sorted.forEach(function(unit,i){
    var row=Math.floor(i/cols),col=i%cols;
    var rowCount=Math.min(cols,sorted.length-row*cols);
    var lateral=(col-(rowCount-1)/2)*spacing;
    var point=qPoint(center,axes,lateral,forwardBase-row*1.9);
    unit.home.set(point.x,0,point.z);
    unit.formationTarget.set(point.x,0,point.z);
    unit.formationOffset={x:point.x-center.x,z:point.z-center.z};
    unit.formation="line";
  });
  return (cols-1)/2*spacing;
}
function qNearestEnemyCavalry(from,maxDist){
  var best=null,bestDist=maxDist||Infinity;
  liveUnits("enemy").forEach(function(u){
    if(u.group!=="cavalry"&&u.type!=="commander")return;
    var d=distance2D(from,u.pos);
    if(d<bestDist){bestDist=d;best=u;}
  });
  return best;
}
/* 齐射选靶：与箭矢命中模型同向——慢速/静止/挤团/已破防最好射，
   疾驰横切的骑兵最难射；正面盾墙有集火攒破防的价值。 */
function qVolleyScore(shooterPos,cand,focusId){
  var dist=distance2D(shooterPos,cand.pos);
  var vel=cand.velocity||{x:0,z:0};
  var speed=Math.hypot(vel.x,vel.z);
  var dx=dist>0.01?(cand.pos.x-shooterPos.x)/dist:0;
  var dz=dist>0.01?(cand.pos.z-shooterPos.z)/dist:1;
  var vLat=Math.abs(vel.x*(-dz)+vel.z*dx);
  var bunch=0;
  liveUnits("enemy").forEach(function(u){
    if(u.id!==cand.id&&distance2D(u.pos,cand.pos)<6.5)bunch++;
  });
  var score=100-dist*0.55-speed*9-vLat*7+Math.min(bunch,6)*7
    +(1-Math.max(0,cand.hp)/cand.maxHp)*22;
  if((cand.guardBrokenT||0)>0)score+=55;
  if((cand.type==="sword"||cand.type==="spear")&&arcDotTo(cand,shooterPos)>0.5)score+=26;
  if(cand.type==="archer")score+=18;
  else if(cand.type==="horsearcher")score+=10;
  else if(cand.type==="commander")score+=4;
  if(cand.group==="cavalry"&&speed>4.5)score-=35;
  if(focusId&&cand.id===focusId)score+=42;
  return score;
}
function qPickTarget(unit){
  var mode=unit.quick&&unit.quick.targetMode;
  if(!mode)return null;
  var enemies=liveUnits("enemy");
  if(!enemies.length)return null;
  var best=null,bestScore=-Infinity;
  enemies.forEach(function(cand){
    var dist=distance2D(unit.pos,cand.pos);
    var score;
    if(mode==="volley"){
      var range=(TYPES[unit.type]&&TYPES[unit.type].rangedRange)||80;
      if(dist>range*1.25)return;
      score=qVolleyScore(unit.pos,cand,unit.quick.focusId);
    }else if(mode==="infantry"){
      score=-dist+((cand.type==="spear"||cand.type==="sword")?70:cand.type==="archer"?18:0);
    }else if(mode==="flank"){
      var arc=arcDotTo(cand,unit.pos);
      score=90-dist*0.8-arc*30
        +(cand.type==="archer"?42:cand.type==="horsearcher"?26:cand.type==="commander"?20:0);
      if(cand.type==="spear"){
        if(isBracedSpear(cand,unit.pos))score-=220;/* 不撞拒马枪阵正面 */
        else if(arc>0.5)score-=75;/* 列阵长枪正面也绕开 */
      }
    }else return;
    if(score>bestScore){bestScore=score;best=cand;}
  });
  return best;
}
function qIntentFeedback(key,title,logText,marker){
  game.quickIntent={key:key,issuedAt:game.elapsed};
  flashOrder(title);
  addLog(logText,"player");
  if(marker)showTargetMarker(marker);
  document.querySelectorAll(".command-dock button").forEach(function(button){
    button.classList.toggle("active",button.dataset.intent===key);
  });
}
/* 1 枪阵拒马：长枪停步列阵面向敌骑，刀盾护翼，弓兵居枪线之后 */
function qBrace(){
  var axes=qAxes(),spears=qType("spear"),swords=qType("sword"),archers=qType("archer");
  if(!spears.length&&!swords.length)return false;
  var anchor=spears.length?qCentroid(spears):qCentroid(swords);
  /* 阵线轴向以最近敌骑威胁为准：枪线正对来骑列阵，静止后 applyQuickFacing
     继续动态追踪来骑朝向；无骑兵威胁才面向敌军中心。 */
  var threat=qNearestEnemyCavalry(anchor,90);
  if(threat){
    var tdx=threat.pos.x-anchor.x,tdz=threat.pos.z-anchor.z;
    var tlen=Math.hypot(tdx,tdz);
    if(tlen>1){
      axes.f={x:tdx/tlen,z:tdz/tlen};
      axes.r={x:-axes.f.z,z:axes.f.x};
    }
  }
  var half=qAssignLine(spears,anchor,axes,1.9,0);
  qSetRole(spears,"braceSpear",{fx:axes.f.x,fz:axes.f.z});
  issueOrder("player","spear","hold",null,true);
  var swordLat={};
  swords.slice().sort(function(a,b){return a.slot-b.slot;}).forEach(function(unit,i){
    var side=i%2===0?-1:1,idx=Math.floor(i/2);
    swordLat[unit.id]=side*(half+3.4+idx*1.8);
  });
  swords.forEach(function(unit){
    qSetRole([unit],"braceSword",{lateral:swordLat[unit.id],back:-2.5,
      fx:axes.f.x,fz:axes.f.z,rx:axes.r.x,rz:axes.r.z,anchorType:spears.length?"spear":"sword"});
  });
  issueOrder("player","sword","hold",null,true);
  var archLat=qLaterals(archers,2.4);
  archers.forEach(function(unit){
    qSetRole([unit],"behindArcher",{lateral:archLat[unit.id],back:-9.5,
      fx:axes.f.x,fz:axes.f.z,rx:axes.r.x,rz:axes.r.z,
      anchorType:spears.length?"spear":"sword",targetMode:"volley",focusId:null});
  });
  issueOrder("player","archer","hold",null,true);
  qIntentFeedback("1","枪阵拒马",
    threat?"长枪停步列阵、面向敌骑拒马，刀盾护住两翼，弓兵退至枪线之后。"
      :"长枪停步列阵面向敌阵，刀盾护翼，弓兵居后待射。",anchor);
  return true;
}
/* 2 刀盾压上：刀盾接敌，长枪跟进支援距离，弓兵跟进射程 */
function qAdvance(){
  var axes=qAxes(),spears=qType("spear"),swords=qType("sword"),archers=qType("archer");
  if(!swords.length&&!spears.length)return false;
  var frontType=swords.length?"sword":"spear";
  var front=swords.length?swords:spears;
  qSetRole(front,"advanceFront",{targetMode:"infantry"});
  issueOrder("player",frontType,"charge",{x:axes.enemy.x,z:axes.enemy.z},true);
  if(swords.length&&spears.length){
    var spearLat=qLaterals(spears,1.9);
    spears.forEach(function(unit){
      qSetRole([unit],"trailSpear",{lateral:spearLat[unit.id],back:-8,
        fx:axes.f.x,fz:axes.f.z,rx:axes.r.x,rz:axes.r.z,anchorType:"sword"});
    });
    issueOrder("player","spear","hold",null,true);
  }
  var archLat=qLaterals(archers,2.4);
  archers.forEach(function(unit){
    qSetRole([unit],"behindArcher",{lateral:archLat[unit.id],back:-12,
      fx:axes.f.x,fz:axes.f.z,rx:axes.r.x,rz:axes.r.z,
      anchorType:frontType,targetMode:"volley",focusId:null});
  });
  issueOrder("player","archer","volley",{x:axes.enemy.x,z:axes.enemy.z,radius:22},true);
  qIntentFeedback("2","刀盾压上",
    "刀盾压上接敌，长枪跟进保持支援距离随时拒马，弓兵跟进到射程内。",axes.enemy);
  return true;
}
/* 3 弓兵齐射：集火最易射中/最值得破防的目标 */
function qVolley(){
  var shooters=qType("archer").concat(qType("horsearcher"))
    .filter(function(u){return u.ammo>0;});
  if(!shooters.length){showToast("没有可射击的弓兵");return false;}
  var center=qCentroid(shooters);
  var focus=null,bestScore=-Infinity;
  liveUnits("enemy").forEach(function(cand){
    if(distance2D(center,cand.pos)>105)return;
    var score=qVolleyScore(center,cand,null);
    if(score>bestScore){bestScore=score;focus=cand;}
  });
  if(!focus){showToast("射程内无敌");return false;}
  qSetRole(shooters,"volley",{targetMode:"volley",focusId:focus.id});
  shooters.forEach(function(unit){
    unit.attackTimer=Math.min(unit.attackTimer,0.25+(unit.slot%8)*0.11);
    unit.targetTimer=0;
  });
  var target={x:focus.pos.x,z:focus.pos.z,radius:16};
  issueOrder("player","archer","volley",target,true);
  issueOrder("player","horsearcher","volley",target,true);
  var why=(focus.guardBrokenT||0)>0?"其格挡已溃，集火收割"
    :(focus.type==="sword"||focus.type==="spear")?"集火盾墙攒破防"
    :"慢速挤团，最好射中";
  qIntentFeedback("3","弓兵齐射",
    "弓兵弓骑齐射敌"+(focus.type==="commander"?"主帅":TYPES[focus.type].name)
    +"一带——"+why+"，避开疾驰横切的骑兵。",{x:focus.pos.x,z:focus.pos.z});
  return true;
}
/* 4 骑兵包抄：绕鼠标所指侧/敌弱翼打侧背，避开枪阵正面 */
function qFlank(){
  var axes=qAxes(),lancers=qType("lancer"),horse=qType("horsearcher");
  if(!lancers.length&&!horse.length){showToast("没有骑兵可包抄");return false;}
  var enemy=combatants("enemy");
  var half=10,leftWeight=0,rightWeight=0;
  enemy.forEach(function(u){
    var proj=(u.pos.x-axes.enemy.x)*axes.r.x+(u.pos.z-axes.enemy.z)*axes.r.z;
    half=Math.max(half,Math.min(34,Math.abs(proj)));
    var w=u.type==="spear"?2:1;
    if(proj<0)leftWeight+=w;else rightWeight+=w;
  });
  var side,sideWhy;
  var pointer=input.pointerGround;
  if(pointer&&distance2D(pointer,axes.enemy)<75){
    side=((pointer.x-axes.enemy.x)*axes.r.x+(pointer.z-axes.enemy.z)*axes.r.z)>=0?1:-1;
    sideWhy="按鼠标所指";
  }else{
    side=leftWeight<=rightWeight?-1:1;
    sideWhy="敌阵弱翼";
  }
  var wp1=qPoint(axes.enemy,axes,side*(half+24),-6);
  var wp2=qPoint(axes.enemy,axes,side*(half+7),13);
  qSetRole(lancers,"flankLancer",{wp1:wp1,wp2:wp2,side:side,phase:0,
    fx:axes.f.x,fz:axes.f.z,targetMode:"flank"});
  issueOrder("player","lancer","flank",wp2,true);
  var wp2h=qPoint(axes.enemy,axes,side*(half+13),10);
  qSetRole(horse,"flankHorse",{wp1:wp1,wp2:wp2h,side:side,phase:0,
    fx:axes.f.x,fz:axes.f.z,targetMode:"volley",focusId:null});
  issueOrder("player","horsearcher","volley",{x:wp2h.x,z:wp2h.z,radius:24},true);
  qIntentFeedback("4","骑兵包抄",
    "骑兵"+sideWhy+"绕我方"+(side>0?"右":"左")+"翼包抄侧背，避开列阵长枪正面；"
    +"枪骑攒足加速距离再冲，弓骑在外围游射。",wp2);
  return true;
}
/* 5 亲卫集结：就近调刀盾长枪进亲卫圈，其余保持原令 */
function qGuard(){
  var commander=game.commanders.player;
  if(!commander||commander.dead)return false;
  var axes=qAxes();
  var pool=combatants("player").map(function(u){
    var bonus=u.type==="sword"?16:u.type==="spear"?13:u.type==="lancer"?4:u.type==="horsearcher"?2:0;
    return{unit:u,score:distance2D(u.pos,commander.pos)-bonus};
  }).sort(function(a,b){return a.score-b.score;});
  var infantry=pool.filter(function(p){return p.unit.type==="sword"||p.unit.type==="spear";});
  var chosen=infantry.slice(0,10);
  if(chosen.length<6){
    pool.forEach(function(p){
      if(chosen.length<6&&chosen.indexOf(p)<0)chosen.push(p);
    });
  }
  if(!chosen.length){showToast("无兵可调入亲卫");return false;}
  var chosenIds={};
  chosen.forEach(function(p){chosenIds[p.unit.id]=true;});
  combatants("player").forEach(function(u){
    if(u.quick&&u.quick.role==="guard"&&!chosenIds[u.id])u.quick=null;
  });
  var baseAngle=Math.atan2(axes.f.x,axes.f.z);
  chosen.forEach(function(p,i){
    var angle=baseAngle+(chosen.length>1?(i/(chosen.length-1)-0.5)*4.4:0);
    var radius=6.5+(i%2)*2.6;
    var offset={x:Math.sin(angle)*radius,z:Math.cos(angle)*radius};
    p.unit.formationOffset=offset;
    qSetRole([p.unit],"guard",{ox:offset.x,oz:offset.z});
  });
  executeUnitCommandFor("player",chosen.map(function(p){return p.unit.id;}),
    "protect",{unitId:commander.id},"quick",null);
  commander.guardPulseT=0;
  qIntentFeedback("5","亲卫集结",
    "就近调"+chosen.length+"名士卒进主帅十四米亲卫圈护主，其余部队保持原令。",
    {x:commander.pos.x,z:commander.pos.z});
  return true;
}
/* 6 后撤重整：脱离接战向本阵重整，骑兵掩护 */
function qRegroup(){
  var axes=qAxes();
  var own=combatants("player");
  if(!own.length)return false;
  var center={x:clamp(axes.own.x*0.5,-22,22),
    z:clamp(Math.max(axes.own.z+18,40),40,70)};
  var spears=qType("spear"),swords=qType("sword"),archers=qType("archer");
  var lancers=qType("lancer"),horse=qType("horsearcher");
  var half=qAssignLine(spears,center,axes,1.9,4);
  qAssignLine(archers,center,axes,2.4,-9);
  function wing(units,baseLateral,forward,screenForward,screenSecs){
    units.slice().sort(function(a,b){return a.slot-b.slot;}).forEach(function(unit,i){
      var side=i%2===0?-1:1,idx=Math.floor(i/2);
      var point=qPoint(center,axes,side*(baseLateral+idx*2),forward);
      unit.home.set(point.x,0,point.z);
      unit.formationTarget.set(point.x,0,point.z);
      unit.formationOffset={x:point.x-center.x,z:point.z-center.z};
      var screen=screenForward==null?null
        :qPoint(center,axes,side*baseLateral*0.55,screenForward);
      qSetRole([unit],"retreat",{px:point.x,pz:point.z,
        screen:screen,screenUntil:screen?game.elapsed+screenSecs:0,
        fx:axes.f.x,fz:axes.f.z});
    });
  }
  wing(swords,half+4.5,2,null,0);
  wing(lancers,half+13,-1,17,5);
  wing(horse,half+16,-5,14,3.5);
  qSetRole(spears.concat(archers),"retreat",{fx:axes.f.x,fz:axes.f.z});
  spears.concat(archers).forEach(function(unit){
    unit.quick.px=unit.formationTarget.x;unit.quick.pz=unit.formationTarget.z;
  });
  issueOrder("player","all","regroup",center,true);
  qIntentFeedback("6","后撤重整",
    "全军脱离接战向本阵后撤重整：枪前、刀翼、弓后，骑兵两翼掩护；主帅请居中军之后。",
    center);
  return true;
}
var QUICK_INTENTS={"1":qBrace,"2":qAdvance,"3":qVolley,"4":qFlank,"5":qGuard,"6":qRegroup};
function handleCommand(key){
  if(game.phase!=="battle"||game.paused)return false;
  if(game.control.player!=="manual"){showToast("蓝方由"+controllerName("player")+"统御");return false;}
  var intent=QUICK_INTENTS[key];
  if(!intent)return false;
  var pointerGround=input.pointerGround?{x:input.pointerGround.x,z:input.pointerGround.z}:null;
  var ok=intent();
  if(ok){
    var intentNames={"1":"枪阵拒马","2":"刀盾压上","3":"弓兵齐射","4":"骑兵包抄","5":"亲卫集结","6":"后撤重整"};
    reviewDecision({side:"player",controller:controllerDescriptor("player"),
      source:"manual",title:"手动意图军令 · "+intentNames[key],
      summary:"蓝方手动下达意图军令「"+intentNames[key]+"」。",
      submitted:1,accepted:1,rejectedBatches:0,rejectedCommands:0,
      commands:summarizeReviewCommands([{type:"quick_intent",action:intentNames[key]}])});
    recordReplayEvent({kind:"quickIntent",side:"player",key:key,pointerGround:pointerGround});
    var button=document.querySelector('.command-dock button[data-intent="'+key+'"]');
    if(button){
      button.classList.add("fired");
      window.setTimeout(function(){button.classList.remove("fired");},380);
    }
  }
  return ok;
}
/* 意图 role 的移动决策；返回 null 表示走通用军令行为（如齐射/压上前锋） */
function quickBehaviorFor(unit,targetInfo){
  var q=unit.quick;
  if(!q||unit.side!=="player")return null;
  var target=targetInfo.unit,targetDistance=targetInfo.distance;
  var desired=new THREE.Vector3();
  function toward(point){
    var dx=point.x-unit.pos.x,dz=point.z-unit.pos.z,len=Math.hypot(dx,dz);
    return len>0.01?new THREE.Vector3(dx/len,0,dz/len):new THREE.Vector3();
  }
  function result(action){return{desired:desired,action:action,target:target};}
  function anchorPoint(){
    var anchor=qCentroid(qType(q.anchorType),unit.pos);
    return{x:anchor.x+q.rx*q.lateral+q.fx*q.back,
      z:anchor.z+q.rz*q.lateral+q.fz*q.back};
  }
  if(q.role==="braceSpear"){
    var threat=qNearestEnemyCavalry(unit.pos,22);
    if(!threat&&distance2D(unit.pos,unit.formationTarget)>1.1)
      desired.copy(toward(unit.formationTarget));
    return result("hold");
  }
  if(q.role==="braceSword"){
    if(target&&targetDistance<10)desired.copy(toward(target.pos));
    else{
      var bp=anchorPoint(),bd=distance2D(unit.pos,bp);
      if(bd>1.6)desired.copy(toward(bp));
      return result(bd>14?"advance":"hold");
    }
    return result("charge");
  }
  if(q.role==="trailSpear"){
    var tp=anchorPoint(),td=distance2D(unit.pos,tp);
    var cavNear=qNearestEnemyCavalry(unit.pos,17);
    if(cavNear&&td<6)return result("hold");/* 敌骑逼近：停步列阵拒马 */
    if(td>1.8)desired.copy(toward(tp));
    return result("advance");
  }
  if(q.role==="behindArcher"){
    if(target&&targetDistance<11){
      desired.copy(unit.pos).sub(target.pos).setY(0).normalize();
      return result("volley");
    }
    var ap=anchorPoint();
    if(distance2D(unit.pos,ap)>2.2)desired.copy(toward(ap));
    return result("advance");
  }
  if(q.role==="flankLancer"||q.role==="flankHorse"){
    var wp=q.phase===0?q.wp1:q.wp2;
    if(q.phase===0&&(distance2D(unit.pos,q.wp1)<10
      ||(unit.pos.x-q.wp1.x)*q.fx+(unit.pos.z-q.wp1.z)*q.fz>4)){
      q.phase=1;wp=q.wp2;
    }
    if(q.role==="flankLancer"){
      var bracedFront=target&&target.type==="spear"&&isBracedSpear(target,unit.pos);
      if(target&&targetDistance<20&&!bracedFront){
        desired.copy(toward(target.pos));
        return result("flank");
      }
      desired.copy(toward(wp));
      /* 避开列阵长枪正面：近距离被枪阵正对时横向绕开 */
      var spearFront=null,spearDist=12;
      liveUnits("enemy").forEach(function(u){
        if(u.type!=="spear")return;
        var d=distance2D(unit.pos,u.pos);
        if(d<spearDist&&arcDotTo(u,unit.pos)>0.3){spearDist=d;spearFront=u;}
      });
      if(spearFront){
        var away=toward({x:unit.pos.x*2-spearFront.pos.x,z:unit.pos.z*2-spearFront.pos.z});
        desired.x+=away.x*1.2+q.side*(-q.fz)*0.8;
        desired.z+=away.z*1.2+q.side*(q.fx)*0.8;
        var dl=desired.length();if(dl>1)desired.multiplyScalar(1/dl);
      }
      return result("flank");
    }
    /* 弓骑：绕到侧翼外围游射，不贴身 */
    if(target&&targetDistance<30){
      desired.copy(unit.pos).sub(target.pos).setY(0).normalize();
      desired.x+=toward(wp).x*0.6;desired.z+=toward(wp).z*0.6;
      var hl=desired.length();if(hl>1)desired.multiplyScalar(1/hl);
    }else if(distance2D(unit.pos,wp)>4){
      desired.copy(toward(wp));
    }
    return result("skirmish");
  }
  if(q.role==="guard"){
    var commander=game.commanders.player;
    if(!commander||commander.dead){unit.quick=null;return null;}
    if(target&&targetDistance<9&&distance2D(target.pos,commander.pos)<18){
      desired.copy(toward(target.pos));
      return result("charge");
    }
    var gp={x:commander.pos.x+q.ox,z:commander.pos.z+q.oz};
    var gd=distance2D(unit.pos,gp);
    if(gd>2.2)desired.copy(toward(gp));
    return result(gd>14?"advance":"hold");
  }
  if(q.role==="retreat"){
    var rp=(q.screen&&game.elapsed<q.screenUntil)?q.screen:{x:q.px,z:q.pz};
    if(distance2D(unit.pos,rp)>1.6)desired.copy(toward(rp));
    return result("retreat");
  }
  return null;
}
/* 静止时面向威胁：拒马与格挡都吃朝向，站住了必须脸对来敌 */
function applyQuickFacing(unit,dt){
  var q=unit.quick;
  if(!q||unit.side!=="player"||unit.dead)return;
  if(game.manualControl.player.has(unit.id))return;
  if((unit.speedCurrent||0)>1.6)return;
  var facePoint=null;
  if(q.role==="braceSpear"||q.role==="trailSpear"){
    var threat=qNearestEnemyCavalry(unit.pos,60);
    facePoint=threat?threat.pos:qCentroid(combatants("enemy"),null);
  }else if(q.role==="braceSword"||q.role==="guard"||q.role==="retreat"){
    var near=unit.target&&!unit.target.dead&&distance2D(unit.pos,unit.target.pos)<42
      ?unit.target:null;
    facePoint=near?near.pos:qCentroid(combatants("enemy"),null);
  }
  if(facePoint)turnTowardUnit(unit,facePoint,2.4*dt);
}

/* ============ Agent 管理：策略注册、统御分配、协议快照 ============
   协议与原版一致：V1 群体军令（agents/protocol/v1.js）、
   V2 小队/单位/主帅命令（agents/protocol/v2.js），决策间隔 1200ms，
   V2 批次原子校验（1–40 条），命令经与手动/CPU 相同的下令路径执行。 */
var AGENT_DECISION_INTERVAL=1.2;
var builtinStrategies=(window.SnowfieldStrategies&&window.SnowfieldStrategies.list)||[];
var customStrategies=[];
var customStrategySeq=0;
var CUSTOM_MAX_STRATEGIES=20;
var CUSTOM_MAX_SOURCE_CHARS=1024*1024;
var CUSTOM_STORAGE_KEY="snowfield.customStrategies.v1";
function allStrategies(){
  return builtinStrategies.concat(customStrategies);
}
/* 分配指向已不存在的策略（被删除的自定义 / 已移除的内置）时回退：
   蓝方回手动、红方回 CPU。视觉重演不走这里，重演按录制军令执行。 */
function validateControllers(){
  if(game.replayActive)return false;
  var changed=false;
  ["player","enemy"].forEach(function(side){
    if(game.control[side]==="agent"&&!strategyByKey(game.agentKey[side])){
      game.control[side]=side==="player"?"manual":"cpu";
      game.agentKey[side]=null;
      game.agentRuntime[side]=null;
      if(game.commanderOrders)game.commanderOrders[side]=null;
      if(game.orders&&game.orders[side])delete game.orders[side].commander;
      changed=true;
    }
  });
  if(changed&&game.control.player==="manual")game.playerIntervention=true;
  return changed;
}
function strategyByKey(key){
  var list=allStrategies();
  for(var i=0;i<list.length;i++)if(list[i].key===key)return list[i];
  return null;
}
function strategyProtocol(strategy){
  return Number(strategy&&strategy.meta&&strategy.meta.protocolVersion)||1;
}
function controllerValue(side){
  if(game.control[side]==="agent"&&game.agentKey[side])return "strategy:"+game.agentKey[side];
  return game.control[side];
}
function controllerName(side){
  if(game.control[side]==="manual")return "手动指挥";
  if(game.control[side]==="cpu")return "电脑 CPU";
  var strategy=strategyByKey(game.agentKey[side]);
  return strategy?strategy.displayName+(strategy.meta&&strategy.meta.version?" · v"+strategy.meta.version:""):"策略（已移除）";
}
function freshAgentRuntime(side,key){
  return{
    key:key,agentId:key+"@"+side,memory:{},decisionNumber:0,
    timer:AGENT_DECISION_INTERVAL,pending:false,squads:{},
    decisions:0,acceptedCommands:0,commanderOrders:0,
    rejectedBatches:0,rejectedCommands:0,errors:0,
    lastError:null,lastDecisionAt:null
  };
}
function setController(side,value){
  if(side!=="player"&&side!=="enemy")return false;
  var nextControl=null,nextKey=null;
  if(value==="manual"){
    if(side!=="player"){showToast("红方不能手动指挥，请选择电脑或策略");return false;}
    nextControl="manual";
  }else if(value==="cpu"){
    nextControl="cpu";
  }else if(typeof value==="string"&&value.indexOf("strategy:")===0){
    nextKey=value.slice("strategy:".length);
    if(!strategyByKey(nextKey)){showToast("策略不存在或尚未加载");return false;}
    nextControl="agent";
  }else return false;
  var changed=game.control[side]!==nextControl||game.agentKey[side]!==nextKey;
  game.control[side]=nextControl;
  game.agentKey[side]=nextKey;
  if(nextControl==="agent"){
    if(changed||!game.agentRuntime[side]||game.agentRuntime[side].key!==nextKey){
      game.agentRuntime[side]=freshAgentRuntime(side,nextKey);
    }
  }else{
    game.agentRuntime[side]=null;
    game.commanderOrders[side]=null;
    if(game.orders[side])delete game.orders[side].commander;
  }
  if(side==="player"){
    game.playerIntervention=nextControl==="manual";
    if(changed){
      game.manualControl.player.forEach(function(id){game.unitOrders.player.delete(id);});
      game.manualControl.player.clear();
    }
  }
  updateControlUi();
  if(changed&&game.phase==="battle"){
    addLog((side==="player"?"蓝方玄甲":"红方赤烬")+"改由"+controllerName(side)+"统御。",side);
    if(activeReviewRecord()){
      var descriptor=controllerDescriptor(side);
      game.reviewRecord.controllerChanges.push({
        t:reviewRound(game.elapsed,3),tick:game.tick,side:side,descriptor:descriptor
      });
      reviewEvent("controller_change",side,"统御变更",
        reviewSideName(side)+"改由"+descriptor.displayName+"统御。",
        {descriptor:descriptor},true);
      recordReplayEvent({kind:"controllerChange",side:side,descriptor:descriptor});
    }
  }
  return true;
}
function compactAgentOrder(order,unitId){
  if(!order)return null;
  return{
    action:order.action,
    target:order.target||null,
    targetUnitId:order.targetUnitId!=null?order.targetUnitId:(order.target&&order.target.unitId!=null?order.target.unitId:null),
    version:order.version!=null?order.version:null,
    source:order.source||null,
    agentId:order.agentId||null,
    issuedAt:order.issuedAt!=null?order.issuedAt:null,
    formation:order.formation||null,
    direction:order.direction||null,
    unitIds:unitId!=null?[unitId]:(Array.isArray(order.unitIds)?order.unitIds.slice():[])
  };
}
function cleanupRuntimeSquads(runtime,side){
  var alive=new Set(combatants(side).map(function(u){return u.id;}));
  Object.keys(runtime.squads).forEach(function(squadId){
    var squad=runtime.squads[squadId];
    squad.unitIds=squad.unitIds.filter(function(id){return alive.has(id);});
    if(!squad.unitIds.length)delete runtime.squads[squadId];
  });
}
function buildAgentSnapshot(side,strategy,runtime){
  var protocolVersion=strategyProtocol(strategy);
  cleanupRuntimeSquads(runtime,side);
  var squads={};
  Object.keys(runtime.squads).forEach(function(squadId){
    var squad=runtime.squads[squadId];
    squads[squadId]={squadId:squadId,name:squad.name,unitIds:squad.unitIds.slice(),
      createdAt:squad.createdAt!=null?squad.createdAt:null,
      updatedAt:squad.updatedAt!=null?squad.updatedAt:null};
  });
  var unitSquads={};
  Object.keys(squads).forEach(function(squadId){
    squads[squadId].unitIds.forEach(function(unitId){
      (unitSquads[unitId]=unitSquads[unitId]||[]).push(squadId);
    });
  });
  var units=game.units.filter(function(u){return u.type!=="commander";}).map(function(unit){
    var currentOrder=orderFor(unit);
    var individualOrder=game.unitOrders[unit.side].get(unit.id)||null;
    var entry={
      id:unit.id,side:unit.side,type:unit.type,group:unit.group,
      x:Number(unit.pos.x.toFixed(2)),z:Number(unit.pos.z.toFixed(2)),
      hp:Math.max(0,Number(unit.hp.toFixed(1))),maxHp:unit.maxHp,
      state:unit.dead?"dead":unit.chargePhase&&unit.chargePhase!=="ready"?"charge:"+unit.chargePhase
        :unit.attackTimer>0?"engaged":"active",
      speed:Number((unit.speedCurrent||0).toFixed(2)),
      formation:unit.formation,
      formationQuality:unitFormationQuality(unit),
      dead:unit.dead,
      ammo:TYPES[unit.type]&&TYPES[unit.type].rangedRange?unit.ammo:null,
      maxAmmo:TYPES[unit.type]&&TYPES[unit.type].rangedRange?TYPES[unit.type].ammo:null,
      chargePhase:unit.chargePhase||null,
      chargeCooldown:unit.chargeCooldown||0
    };
    if(protocolVersion===2){
      entry.formationTarget={x:Number(unit.formationTarget.x.toFixed(2)),z:Number(unit.formationTarget.z.toFixed(2))};
      entry.facing={x:Number(unit.facing.x.toFixed(3)),z:Number(unit.facing.z.toFixed(3))};
      entry.currentOrder=compactAgentOrder(currentOrder,unit.id);
      entry.orderVersion=currentOrder&&currentOrder.version!=null?currentOrder.version
        :(individualOrder?individualOrder.version:null);
      entry.orderSource=currentOrder?currentOrder.source||null
        :(individualOrder?individualOrder.source||null:null);
      entry.manualControlLocked=game.manualControl[unit.side].has(unit.id);
      entry.squadIds=unit.side===side?(unitSquads[unit.id]||[]):[];
    }
    return entry;
  });
  var commanders={};
  ["player","enemy"].forEach(function(s){
    var commander=game.commanders[s];
    if(!commander)return;
    var order=game.commanderOrders[s]||null;
    commanders[s]={
      id:commander.id,side:s,type:"commander",
      x:Number(commander.pos.x.toFixed(2)),z:Number(commander.pos.z.toFixed(2)),
      hp:Math.max(0,Number(commander.hp.toFixed(1))),maxHp:commander.maxHp,
      dead:commander.dead,state:commander.dead?"dead":"active",
      guardCount:commanderGuards(commander).length,
      guardRadius:COMMANDER_GUARD.radius,
      guardDamageShare:COMMANDER_GUARD.share
    };
    if(protocolVersion===2){
      commanders[s].currentOrder=compactAgentOrder(order,commander.id);
      commanders[s].orderVersion=order?order.version:null;
      commanders[s].orderSource=order?order.source||null:null;
    }
  });
  var sides={};
  ["player","enemy"].forEach(function(s){
    var living=units.filter(function(u){return u.side===s&&!u.dead;});
    var countByType={},lostByType={},formations={};
    TYPE_ORDER.forEach(function(type){countByType[type]=0;lostByType[type]=0;});
    units.forEach(function(u){
      if(u.side!==s)return;
      if(u.dead)lostByType[u.type]=(lostByType[u.type]||0)+1;
      else countByType[u.type]=(countByType[u.type]||0)+1;
    });
    living.forEach(function(u){formations[u.formation]=(formations[u.formation]||0)+1;});
    var orders={};
    Object.keys(game.orders[s]||{}).forEach(function(group){
      var order=game.orders[s][group];
      orders[group]=order?{action:order.action,target:order.target||null,
        version:order.version!=null?order.version:null,
        issuedAt:order.issuedAt!=null?order.issuedAt:null,
        priority:order.priority||0}:null;
    });
    sides[s]={
      alive:living.length,
      casualties:game.casualties[s]||0,
      countByType:countByType,
      lostByType:lostByType,
      currentFormations:formations,
      orders:orders,
      formationQuality:game.formationQuality[s]!=null?game.formationQuality[s]:1,
      position:living.length?{
        x:Number((living.reduce(function(sum,u){return sum+u.x;},0)/living.length).toFixed(2)),
        z:Number((living.reduce(function(sum,u){return sum+u.z;},0)/living.length).toFixed(2))
      }:{x:0,z:0}
    };
  });
  var snapshot={
    protocol:{name:"snowfield-agent",version:protocolVersion},
    battleId:game.battleId,
    simulationTime:game.elapsed,
    simulationTick:game.tick,
    battlePhase:game.phase==="battle"?"battle":game.phase,
    battlefieldSize:{width:180,depth:180},
    controlledSide:side,
    observation:{mode:"full-battlefield",fogOfWar:false},
    agent:{id:runtime.agentId,name:strategy.displayName,
      version:strategy.meta.version||"1",strategy:strategy.meta.id||strategy.key,
      status:"online",bound:true},
    control:{
      player:game.control.player==="agent"?"external":game.control.player,
      enemy:game.control.enemy==="agent"?"external":game.control.enemy
    },
    sides:sides,
    units:units,
    commanders:commanders,
    statistics:{
      charge:null,volley:null,collision:null,
      formationQuality:{player:game.formationQuality.player,enemy:game.formationQuality.enemy},
      aiAssessment:null,aiAssessments:null
    }
  };
  if(protocolVersion===2){
    snapshot.agentSquads=squads;
    snapshot.manualControl=Array.from(game.manualControl[side]);
    snapshot.capabilities={
      commanderOrders:true,unitOrders:true,unitFormations:true,
      commanderGuard:{radius:COMMANDER_GUARD.radius,damageShare:COMMANDER_GUARD.share},
      persistentSquads:true,maxUnitsPerCommand:500,maxSquads:16,atomicBatches:true
    };
  }
  return snapshot;
}
var AGENT_GROUPS={all:1,infantry:1,cavalry:1,spear:1,sword:1,archer:1,lancer:1,horsearcher:1,commander:1};
var AGENT_ACTIONS={charge:1,line:1,hold:1,skirmish:1,flank:1,focus:1,follow:1,regroup:1,volley:1,ceasefire:1,move:1};
var COMMANDER_ACTIONS={move:1,hold:1,follow:1,regroup:1};
var TARGET_PRIORITIES={nearest:1,infantry:1,cavalry:1,archer:1,spear:1,sword:1,lancer:1,horsearcher:1};
function agentInvalid(code,message,order){
  return{ok:false,code:code,message:message,order:order||null};
}
function validateAgentTargetV1(target,snapshot,side){
  if(target===null||target===undefined)return{ok:true,target:null};
  if(typeof target!=="object"||Array.isArray(target)){
    return agentInvalid("INVALID_TARGET","target must be an object");
  }
  var normalized={};
  if(target.x!==undefined||target.z!==undefined){
    if(!isFinite(target.x)||!isFinite(target.z)){
      return agentInvalid("INVALID_TARGET","target x and z must both be finite numbers");
    }
    if(Math.abs(target.x)>90||Math.abs(target.z)>90){
      return agentInvalid("TARGET_OUT_OF_BOUNDS","target area is outside the battlefield");
    }
    normalized.x=Number(target.x);normalized.z=Number(target.z);
  }
  if(target.priority!==undefined){
    if(!TARGET_PRIORITIES[target.priority]){
      return agentInvalid("INVALID_TARGET","unknown target priority: "+target.priority);
    }
    normalized.priority=target.priority;
  }
  if(target.type!==undefined){
    if(!TARGET_PRIORITIES[target.type]||target.type==="nearest"){
      return agentInvalid("INVALID_TARGET","unknown target type: "+target.type);
    }
    normalized.type=target.type;
  }
  if(target.radius!==undefined){
    if(!isFinite(target.radius)||target.radius<=0||target.radius>90){
      return agentInvalid("INVALID_TARGET","target radius must be between 0 and 90");
    }
    normalized.radius=Number(target.radius);
  }
  if(target.unitId!==undefined){
    var unit=null;
    snapshot.units.forEach(function(c){if(c.id===target.unitId)unit=c;});
    if(!unit)return agentInvalid("INVALID_TARGET_UNIT","unit "+target.unitId+" does not exist");
    if(unit.dead)return agentInvalid("INVALID_TARGET_UNIT","unit "+target.unitId+" is dead");
    if(unit.side===side)return agentInvalid("INVALID_TARGET_UNIT","an Agent cannot target its own unit");
    normalized.unitId=unit.id;normalized.x=unit.x;normalized.z=unit.z;normalized.type=unit.type;
  }
  return{ok:true,target:Object.keys(normalized).length?normalized:null};
}
function validateAgentBatchV1(snapshot,side,batch){
  function envelope(code,message){
    return{ok:false,code:code,message:message,accepted:[],rejected:[]};
  }
  if(!batch||typeof batch!=="object"||Array.isArray(batch))return envelope("INVALID_BATCH","batch must be an object");
  if((batch.protocolVersion==null?1:batch.protocolVersion)!==1)return envelope("PROTOCOL_VERSION_MISMATCH","protocol version 1 is required");
  if(!batch.battleId||batch.battleId!==snapshot.battleId)return envelope("STALE_BATTLE_SESSION","battleId does not match the active battle");
  if(!batch.batchId||typeof batch.batchId!=="string"||batch.batchId.length>96)return envelope("INVALID_BATCH_ID","batchId must be a non-empty string");
  if(!Array.isArray(batch.commands)||batch.commands.length===0)return envelope("EMPTY_BATCH","commands must contain at least one command");
  if(batch.commands.length>40)return envelope("BATCH_TOO_LARGE","a batch may contain at most 40 commands");
  var accepted=[],rejected=[],seenIds=new Set();
  batch.commands.forEach(function(raw){
    var command=raw&&typeof raw==="object"?raw:{};
    var base={clientOrderId:command.clientOrderId,type:command.type,group:command.group,
      action:command.action,priority:isFinite(command.priority)?command.priority:0};
    if(!command.clientOrderId||typeof command.clientOrderId!=="string"){
      rejected.push(agentInvalid("INVALID_ORDER_ID","clientOrderId is required",base));return;
    }
    if(seenIds.has(command.clientOrderId)){
      rejected.push(agentInvalid("DUPLICATE_ORDER_ID","duplicate clientOrderId in batch",base));return;
    }
    seenIds.add(command.clientOrderId);
    if(command.side!==undefined&&command.side!==side){
      rejected.push(agentInvalid("SIDE_MISMATCH","an Agent may only command its assigned side",base));return;
    }
    if(command.type==="formation"){
      if(command.group==="commander"){
        rejected.push(agentInvalid("INVALID_FORMATION","commander does not use formation commands",base));return;
      }
      if(!AGENT_GROUPS[command.group]||!FORMATIONS[command.formation]){
        rejected.push(agentInvalid("INVALID_FORMATION","formation command requires valid group and formation",base));return;
      }
      accepted.push(Object.assign({},base,{type:"formation",side:side,formation:command.formation}));
      return;
    }
    if(command.type!=="order"){
      rejected.push(agentInvalid("INVALID_COMMAND","only order and formation commands are accepted",base));return;
    }
    if(!AGENT_GROUPS[command.group]||!AGENT_ACTIONS[command.action]){
      rejected.push(agentInvalid("INVALID_ORDER","unknown group or action",base));return;
    }
    if(command.group==="commander"){
      if(!COMMANDER_ACTIONS[command.action]){
        rejected.push(agentInvalid("INVALID_COMMANDER_ACTION","commander supports move, hold, follow and regroup",base));return;
      }
      if(snapshot.commanders[side]&&snapshot.commanders[side].dead){
        rejected.push(agentInvalid("COMMANDER_DEAD","the commander is dead",base));return;
      }
      if(command.action==="move"&&(!command.target||!isFinite(command.target.x)||!isFinite(command.target.z))){
        rejected.push(agentInvalid("INVALID_COMMANDER_MOVE","commander move requires a target x/z position",base));return;
      }
    }
    if(command.priority!==undefined&&(!isFinite(command.priority)||command.priority<-100||command.priority>100)){
      rejected.push(agentInvalid("INVALID_PRIORITY","priority must be between -100 and 100",base));return;
    }
    var targetResult=validateAgentTargetV1(command.target,snapshot,side);
    if(!targetResult.ok){
      targetResult.order=base;rejected.push(targetResult);return;
    }
    accepted.push(Object.assign({},base,{type:"order",side:side,target:targetResult.target}));
  });
  if(accepted.length===0){
    return{ok:false,code:"NO_VALID_COMMANDS",message:"no valid commands were accepted",
      accepted:accepted,rejected:rejected};
  }
  accepted.sort(function(a,b){return a.priority-b.priority;});
  return{ok:true,accepted:accepted,rejected:rejected,protocolVersion:1};
}
function agentSelectionError(snapshot,side,unitIds){
  if(!Array.isArray(unitIds)||unitIds.length===0){
    return agentInvalid("INVALID_UNIT_IDS","unitIds must be a non-empty array");
  }
  if(unitIds.length>500)return agentInvalid("UNIT_SELECTION_TOO_LARGE","unitIds may contain at most 500 units");
  for(var i=0;i<unitIds.length;i++){
    if(!Number.isInteger(unitIds[i]))return agentInvalid("INVALID_UNIT_ID","every unit ID must be an integer");
  }
  if(new Set(unitIds).size!==unitIds.length){
    return agentInvalid("DUPLICATE_UNIT_ID","unitIds must not contain duplicates");
  }
  for(var j=0;j<unitIds.length;j++){
    var unit=null;
    snapshot.units.forEach(function(c){if(c.id===unitIds[j])unit=c;});
    if(!unit)return agentInvalid("INVALID_UNIT_ID","unit "+unitIds[j]+" does not exist");
    if(unit.side!==side)return agentInvalid("UNIT_SIDE_MISMATCH","unit "+unitIds[j]+" belongs to another side");
    if(unit.dead)return agentInvalid("UNIT_DEAD","unit "+unitIds[j]+" is dead");
    if(unit.manualControlLocked){
      return agentInvalid("UNIT_MANUAL_CONTROLLED","unit "+unitIds[j]+" is locked by manual player control");
    }
  }
  return null;
}
function validateAgentTargetV2(target,snapshot,side,action){
  var profile=UNIT_COMMANDS[action];
  if(!profile)return agentInvalid("INVALID_UNIT_ACTION","unknown action: "+action);
  if(profile.target==="none"){
    if(target!==null&&target!==undefined){
      return agentInvalid("UNEXPECTED_TARGET",action+" does not accept a target");
    }
    return{ok:true,target:null};
  }
  if(action==="prioritize"){
    if(!target||typeof target!=="object"||Array.isArray(target)){
      return agentInvalid("INVALID_PRIORITY_TARGET","prioritize requires an object target");
    }
    var priority=target.priority!=null?target.priority:target.type;
    if(!TARGET_PRIORITIES[priority]||priority==="nearest"){
      return agentInvalid("INVALID_PRIORITY_TARGET","prioritize requires a concrete target type");
    }
    return{ok:true,target:{priority:priority,type:priority}};
  }
  if(profile.target==="enemy"||profile.target==="ally"){
    if(!target||!Number.isInteger(target.unitId)){
      return agentInvalid("INVALID_TARGET_UNIT",action+" requires target.unitId");
    }
    var unit=null;
    snapshot.units.forEach(function(c){if(c.id===target.unitId)unit=c;});
    if(!unit)return agentInvalid("INVALID_TARGET_UNIT","unit "+target.unitId+" does not exist");
    if(unit.dead)return agentInvalid("INVALID_TARGET_UNIT","unit "+target.unitId+" is dead");
    if(profile.target==="enemy"&&unit.side===side){
      return agentInvalid("INVALID_TARGET_UNIT","target must be an enemy unit");
    }
    if(profile.target==="ally"&&unit.side!==side){
      return agentInvalid("INVALID_TARGET_UNIT","target must be a friendly unit");
    }
    return{ok:true,target:{unitId:unit.id,x:unit.x,z:unit.z,type:unit.type}};
  }
  if(!target||!isFinite(target.x)||!isFinite(target.z)){
    return agentInvalid("INVALID_TARGET",action+" requires finite target x and z coordinates");
  }
  if(Math.abs(target.x)>90||Math.abs(target.z)>90){
    return agentInvalid("TARGET_OUT_OF_BOUNDS","target area is outside the battlefield");
  }
  var normalized={x:Number(target.x),z:Number(target.z)};
  if(target.priority!==undefined){
    if(!TARGET_PRIORITIES[target.priority])return agentInvalid("INVALID_TARGET","unknown target priority");
    normalized.priority=target.priority;
  }
  if(target.radius!==undefined){
    if(!isFinite(target.radius)||target.radius<=0||target.radius>90){
      return agentInvalid("INVALID_TARGET","target radius must be between 0 and 90");
    }
    normalized.radius=Number(target.radius);
  }
  return{ok:true,target:normalized};
}
function validateAgentUnitAction(snapshot,side,unitIds,action,target){
  var selection=agentSelectionError(snapshot,side,unitIds);
  if(selection)return selection;
  if(!UNIT_COMMANDS[action])return agentInvalid("INVALID_UNIT_ACTION","unknown action: "+action);
  if(["volley","fireAtWill","ceasefire"].indexOf(action)>=0){
    var ranged=unitIds.map(function(id){
      var found=null;
      snapshot.units.forEach(function(c){if(c.id===id)found=c;});
      return found;
    }).filter(function(unit){
      return unit&&(unit.type==="archer"||unit.type==="horsearcher")&&unit.ammo>0;
    });
    if(ranged.length===0){
      return agentInvalid("NO_RANGED_UNITS","the selection contains no ranged unit with ammunition");
    }
  }
  return validateAgentTargetV2(target,snapshot,side,action);
}
var SQUAD_ID_PATTERN=/^[A-Za-z0-9_.-]{1,64}$/;
function validateAgentSquadId(squadId){
  if(typeof squadId!=="string"||!SQUAD_ID_PATTERN.test(squadId)){
    return agentInvalid("INVALID_SQUAD_ID","squadId must contain 1-64 letters, digits, dot, underscore or hyphen");
  }
  return null;
}
function validateAgentSquadName(name,squadId){
  if(name===undefined)return squadId;
  if(typeof name!=="string"||name.trim().length===0||name.length>80)return null;
  return name.trim();
}
function agentSquadMembershipError(snapshot,side,unitIds,exceptSquadId){
  var selection=agentSelectionError(snapshot,side,unitIds);
  if(selection)return selection;
  var membership={};
  Object.keys(snapshot.agentSquads||{}).forEach(function(squadId){
    snapshot.agentSquads[squadId].unitIds.forEach(function(unitId){
      membership[unitId]=squadId;
    });
  });
  for(var i=0;i<unitIds.length;i++){
    var existing=membership[unitIds[i]];
    if(existing&&existing!==exceptSquadId){
      return agentInvalid("UNIT_ALREADY_IN_SQUAD","unit "+unitIds[i]+" already belongs to squad "+existing);
    }
  }
  return null;
}
function validateAgentCommandV2(snapshot,side,command){
  var base={clientOrderId:command.clientOrderId,type:command.type,action:command.action,
    commanderId:command.commanderId,squadId:command.squadId,
    priority:isFinite(command.priority)?command.priority:0};
  function fail(code,message){return agentInvalid(code,message,base);}
  if(!command.clientOrderId||typeof command.clientOrderId!=="string"){
    return fail("INVALID_ORDER_ID","clientOrderId is required");
  }
  if(command.side!==undefined&&command.side!==side){
    return fail("SIDE_MISMATCH","an Agent may only command its assigned side");
  }
  if(command.version!==undefined){
    return fail("CLIENT_ORDER_VERSION_FORBIDDEN","clients cannot set the engine order version");
  }
  if(command.priority!==undefined&&(!isFinite(command.priority)||command.priority<-100||command.priority>100)){
    return fail("INVALID_PRIORITY","priority must be between -100 and 100");
  }
  if(command.type==="commander_order"){
    var ownCommander=snapshot.commanders[side]||null;
    if(!ownCommander)return fail("COMMANDER_NOT_FOUND","the assigned side has no commander");
    if(command.commanderId!==undefined){
      if(!Number.isInteger(command.commanderId))return fail("INVALID_COMMANDER_ID","commanderId must be an integer");
      if(command.commanderId!==ownCommander.id){
        var enemySide=side==="player"?"enemy":"player";
        if(snapshot.commanders[enemySide]&&snapshot.commanders[enemySide].id===command.commanderId){
          return fail("COMMANDER_NOT_OWNED","an Agent cannot command the opposing commander");
        }
        return fail("COMMANDER_NOT_FOUND","commander does not exist");
      }
    }
    if(ownCommander.dead)return fail("COMMANDER_DEAD","the commander is dead");
    if(!COMMANDER_ACTIONS[command.action]){
      return fail("INVALID_COMMANDER_ACTION","commander supports move, hold, follow and regroup");
    }
    var commanderTarget=null;
    if(command.action==="move"){
      var target=command.target;
      if(!target||typeof target!=="object"||Array.isArray(target)){
        return fail("INVALID_COMMANDER_TARGET","move requires a target object");
      }
      var extra=Object.keys(target).filter(function(k){return k!=="x"&&k!=="z";});
      if(extra.length)return fail("INVALID_COMMANDER_TARGET","commander move target accepts only finite x and z coordinates");
      if(!isFinite(target.x)||!isFinite(target.z)){
        return fail("INVALID_COMMANDER_TARGET","commander move requires finite x and z coordinates");
      }
      if(Math.abs(target.x)>90||Math.abs(target.z)>90){
        return fail("TARGET_OUT_OF_BOUNDS","target area is outside the battlefield");
      }
      commanderTarget={x:Number(target.x),z:Number(target.z)};
    }else if(command.target!==undefined&&command.target!==null){
      return fail("INVALID_COMMANDER_TARGET",command.action+" does not accept a target");
    }
    return{ok:true,command:Object.assign({},base,{type:"commander_order",side:side,
      commanderId:ownCommander.id,target:commanderTarget})};
  }
  if(command.type==="unit_order"){
    var unitResult=validateAgentUnitAction(snapshot,side,command.unitIds,command.action,command.target);
    if(!unitResult.ok){unitResult.order=base;return unitResult;}
    return{ok:true,command:Object.assign({},base,{type:"unit_order",side:side,
      unitIds:command.unitIds.slice(),target:unitResult.target})};
  }
  if(command.type==="unit_formation"){
    var selection=agentSelectionError(snapshot,side,command.unitIds);
    if(selection){selection.order=base;return selection;}
    if(!FORMATIONS[command.formation])return fail("INVALID_FORMATION","unknown formation");
    return{ok:true,command:Object.assign({},base,{type:"unit_formation",side:side,
      unitIds:command.unitIds.slice(),formation:command.formation})};
  }
  if(command.type==="squad_create"||command.type==="squad_update"||command.type==="squad_delete"||command.type==="squad_order"){
    var squadIdError=validateAgentSquadId(command.squadId);
    if(squadIdError){squadIdError.order=base;return squadIdError;}
    var existing=(snapshot.agentSquads||{})[command.squadId]||null;
    if(command.type==="squad_create"){
      if(existing)return fail("SQUAD_ALREADY_EXISTS","squadId already exists");
      if(Object.keys(snapshot.agentSquads||{}).length>=16){
        return fail("SQUAD_LIMIT_REACHED","an Agent may create 16 squads");
      }
      var createError=agentSquadMembershipError(snapshot,side,command.unitIds,null);
      if(createError){createError.order=base;return createError;}
      var createName=validateAgentSquadName(command.name,command.squadId);
      if(!createName)return fail("INVALID_SQUAD_NAME","squad name is invalid");
      return{ok:true,command:Object.assign({},base,{type:"squad_create",side:side,
        squadId:command.squadId,name:createName,unitIds:command.unitIds.slice()})};
    }
    if(!existing)return fail("SQUAD_NOT_FOUND","squad does not exist");
    if(command.type==="squad_update"){
      var nextIds=command.unitIds===undefined?existing.unitIds.slice():command.unitIds;
      var updateError=agentSquadMembershipError(snapshot,side,nextIds,command.squadId);
      if(updateError){updateError.order=base;return updateError;}
      var updateName=command.name===undefined?existing.name
        :validateAgentSquadName(command.name,command.squadId);
      if(!updateName)return fail("INVALID_SQUAD_NAME","squad name is invalid");
      return{ok:true,command:Object.assign({},base,{type:"squad_update",side:side,
        squadId:command.squadId,name:updateName,unitIds:nextIds.slice()})};
    }
    if(command.type==="squad_delete"){
      return{ok:true,command:Object.assign({},base,{type:"squad_delete",side:side,
        squadId:command.squadId})};
    }
    var liveMembers=existing.unitIds.filter(function(unitId){
      var found=null;
      snapshot.units.forEach(function(c){if(c.id===unitId)found=c;});
      return found&&!found.dead;
    });
    if(liveMembers.length===0)return fail("EMPTY_SQUAD","squad has no living members");
    var squadResult=validateAgentUnitAction(snapshot,side,liveMembers,command.action,command.target);
    if(!squadResult.ok){squadResult.order=base;return squadResult;}
    return{ok:true,command:Object.assign({},base,{type:"squad_order",side:side,
      squadId:command.squadId,unitIds:liveMembers,target:squadResult.target})};
  }
  return fail("INVALID_COMMAND","unsupported V2 command type");
}
function validateAgentBatchV2(snapshot,side,batch){
  function envelope(code,message){
    return{ok:false,code:code,message:message,accepted:[],rejected:[]};
  }
  if(!batch||typeof batch!=="object"||Array.isArray(batch))return envelope("INVALID_BATCH","batch must be an object");
  if(Number(batch.protocolVersion)!==2)return envelope("PROTOCOL_VERSION_MISMATCH","protocol version 2 is required");
  if(!batch.battleId||typeof batch.battleId!=="string")return envelope("INVALID_BATTLE_ID","battleId is required");
  if(batch.battleId!==snapshot.battleId)return envelope("STALE_BATTLE_SESSION","battleId does not match the active battle");
  if(!batch.batchId||typeof batch.batchId!=="string"||batch.batchId.length>96)return envelope("INVALID_BATCH_ID","batchId must be a non-empty string");
  if(!Array.isArray(batch.commands)||batch.commands.length===0)return envelope("EMPTY_BATCH","commands must contain at least one command");
  if(batch.commands.length>40)return envelope("BATCH_TOO_LARGE","a batch may contain at most 40 commands");
  var accepted=[],rejected=[],seenIds=new Set(),commanderOrderSeen=false;
  var workingSquads={};
  Object.keys(snapshot.agentSquads||{}).forEach(function(squadId){
    var squad=snapshot.agentSquads[squadId];
    workingSquads[squadId]={squadId:squadId,name:squad.name,unitIds:squad.unitIds.slice()};
  });
  var workingSnapshot=Object.assign({},snapshot,{agentSquads:workingSquads});
  batch.commands.forEach(function(raw){
    var command=raw&&typeof raw==="object"&&!Array.isArray(raw)?raw:{};
    if(seenIds.has(command.clientOrderId)){
      rejected.push(agentInvalid("DUPLICATE_ORDER_ID","duplicate clientOrderId in batch"));
      return;
    }
    if(command.clientOrderId)seenIds.add(command.clientOrderId);
    if(command.type==="commander_order"){
      if(commanderOrderSeen){
        rejected.push(agentInvalid("CONFLICTING_COMMANDER_ORDERS","a batch may contain at most one commander command"));
        return;
      }
      commanderOrderSeen=true;
    }
    var result=validateAgentCommandV2(workingSnapshot,side,command);
    if(result.ok){
      accepted.push(result.command);
      if(result.command.type==="squad_create"){
        workingSquads[result.command.squadId]={squadId:result.command.squadId,
          name:result.command.name,unitIds:result.command.unitIds.slice()};
      }else if(result.command.type==="squad_update"){
        workingSquads[result.command.squadId]=Object.assign({},
          workingSquads[result.command.squadId],
          {name:result.command.name,unitIds:result.command.unitIds.slice()});
      }else if(result.command.type==="squad_delete"){
        delete workingSquads[result.command.squadId];
      }
    }else rejected.push(result);
  });
  if(rejected.length>0){
    return{ok:false,code:"INVALID_COMMAND_BATCH",
      message:"the entire V2 batch was rejected because at least one command is invalid",
      accepted:[],rejected:rejected,protocolVersion:2,atomic:true};
  }
  accepted.sort(function(a,b){return a.priority-b.priority;});
  return{ok:true,accepted:accepted,rejected:[],protocolVersion:2,atomic:true};
}
function applyAgentCommand(side,command,runtime){
  if(command.type==="commander_order"||(command.type==="order"&&command.group==="commander")){
    var commander=game.commanders[side];
    if(!commander||commander.dead)return;
    if(command.action==="hold"){
      commander.home.set(commander.pos.x,0,commander.pos.z);
    }
    game.commanderOrders[side]={
      action:command.action,
      target:command.target||null,
      version:++game.nextOrderVersion,
      issuedAt:game.elapsed,
      source:"agent",
      agentId:runtime.agentId
    };
    game.orders[side].commander={
      action:command.action,target:command.target||null,
      version:game.commanderOrders[side].version,issuedAt:game.elapsed
    };
    runtime.commanderOrders++;
    return;
  }
  if(command.type==="formation"){
    setFormation(side,command.group,command.formation,true);
    return;
  }
  if(command.type==="unit_order"||command.type==="squad_order"){
    executeUnitCommandFor(side,command.unitIds,command.action,command.target||null,"agent",runtime.agentId);
    return;
  }
  if(command.type==="unit_formation"){
    executeUnitFormation(command.unitIds,command.formation);
    return;
  }
  if(command.type==="squad_create"){
    runtime.squads[command.squadId]={squadId:command.squadId,
      name:String(command.name||command.squadId).slice(0,80),
      unitIds:command.unitIds.slice(),createdAt:game.elapsed,updatedAt:game.elapsed};
    return;
  }
  if(command.type==="squad_update"){
    var existing=runtime.squads[command.squadId];
    if(existing){
      existing.name=String(command.name!=null?command.name:existing.name).slice(0,80);
      existing.unitIds=command.unitIds.slice();
      existing.updatedAt=game.elapsed;
    }
    return;
  }
  if(command.type==="squad_delete"){
    delete runtime.squads[command.squadId];
    return;
  }
  if(command.type==="order"){
    issueOrder(side,command.group,command.action,command.target||null,true);
  }
}
function noteAgentError(side,runtime,strategy,message){
  runtime.errors++;
  runtime.lastError=message;
  if(runtime.errors===1||runtime.errors%10===0){
    addLog(strategy.displayName+" 决策异常："+message,side);
  }
  if(!$("agent-center").hidden)renderAgentRuntime();
}
function finishAgentDecision(side,runtime,strategy,decisionNumber,snapshot,decision){
  if(game.phase!=="battle")return;
  if(game.agentRuntime[side]!==runtime)return;
  if(!decision||typeof decision!=="object"||!Array.isArray(decision.commands)){
    reviewDecision({side:side,controller:controllerDescriptor(side),source:"agent",
      decisionNumber:decisionNumber,title:controllerName(side)+" 决策异常",
      summary:"decide 未返回 { commands: [] }，本拍无军令。",
      submitted:0,accepted:0,rejectedBatches:0,rejectedCommands:0,error:"INVALID_DECISION"});
    noteAgentError(side,runtime,strategy,"decide 必须返回 { commands: [] }");
    return;
  }
  if(decision.memory)runtime.memory=decision.memory;
  var commands=decision.commands.map(function(command,index){
    var copy=Object.assign({},command);
    copy.side=side;
    if(!copy.clientOrderId){
      copy.clientOrderId=runtime.agentId+"-"+game.seed+"-"+decisionNumber+"-"+index;
    }
    return copy;
  });
  if(commands.length===0){
    reviewDecision({side:side,controller:controllerDescriptor(side),source:"agent",
      decisionNumber:decisionNumber,title:controllerName(side)+" 决策",
      summary:"本拍返回空命令，保持现有军令。",
      submitted:0,accepted:0,rejectedBatches:0,rejectedCommands:0,
      commands:summarizeReviewCommands([])});
    return;
  }
  var protocolVersion=strategyProtocol(strategy);
  var validation=protocolVersion===2
    ?validateAgentBatchV2(snapshot,side,{
        protocolVersion:2,battleId:game.battleId,
        batchId:runtime.agentId+"-"+game.seed+"-"+decisionNumber,commands:commands})
    :validateAgentBatchV1(snapshot,side,{
        protocolVersion:1,battleId:game.battleId,
        batchId:runtime.agentId+"-"+game.seed+"-"+decisionNumber,commands:commands});
  if(validation.rejected.length>0||!validation.ok){
    runtime.rejectedBatches++;
    runtime.rejectedCommands+=validation.rejected.length;
    var first=validation.rejected[0];
    runtime.lastError=(first?first.code+": "+first.message
      :validation.code+": "+validation.message);
    if(runtime.rejectedBatches===1||runtime.rejectedBatches%10===0){
      addLog(strategy.displayName+" 军令被拒（"+runtime.lastError+"）",side);
    }
  }
  var rejectedBatch=validation.rejected.length>0||!validation.ok;
  var firstRejected=validation.rejected[0];
  reviewDecision({side:side,controller:controllerDescriptor(side),source:"agent",
    decisionNumber:decisionNumber,title:controllerName(side)+" 决策 #"+decisionNumber,
    summary:rejectedBatch
      ?"提交 "+commands.length+" 条，整批被拒（"
        +(firstRejected?firstRejected.code:validation.code)+"），无军令生效。"
      :"提交 "+commands.length+" 条，接受 "+validation.accepted.length+" 条："
        +Object.keys(summarizeReviewCommands(validation.accepted).byAction).join("、")+"。",
    submitted:commands.length,accepted:validation.accepted.length,
    rejectedBatches:rejectedBatch?1:0,
    rejectedCommands:validation.rejected.length,
    error:rejectedBatch?(firstRejected?firstRejected.code+": "+firstRejected.message
      :validation.code+": "+validation.message):null,
    commands:summarizeReviewCommands(validation.accepted)});
  if(validation.accepted.length){
    recordReplayEvent({kind:"agentCommands",side:side,agentKey:runtime.key,
      decisionNumber:decisionNumber,commands:reviewClone(validation.accepted)});
  }
  validation.accepted.forEach(function(command){
    applyAgentCommand(side,command,runtime);
    runtime.acceptedCommands++;
  });
  if(validation.ok)runtime.lastError=null;
  if(!$("agent-center").hidden)renderAgentRuntime();
}
function runAgentDecision(side){
  var strategy=strategyByKey(game.agentKey[side]);
  var runtime=game.agentRuntime[side];
  if(!strategy||!runtime||runtime.pending)return;
  runtime.decisionNumber++;
  runtime.decisions++;
  runtime.lastDecisionAt=game.elapsed;
  var decisionNumber=runtime.decisionNumber;
  var snapshot;
  try{
    snapshot=buildAgentSnapshot(side,strategy,runtime);
  }catch(error){
    reviewDecision({side:side,controller:controllerDescriptor(side),source:"agent",
      decisionNumber:decisionNumber,title:controllerName(side)+" 决策异常",
      summary:"快照构建失败："+String(error&&error.message||error),
      submitted:0,accepted:0,rejectedBatches:0,rejectedCommands:0,error:"SNAPSHOT_ERROR"});
    noteAgentError(side,runtime,strategy,"快照构建失败："+(error&&error.message||error));
    return;
  }
  var decision;
  try{
    decision=strategy.decide(snapshot,{
      memory:runtime.memory,side:side,decisionNumber:decisionNumber
    });
  }catch(error){
    reviewDecision({side:side,controller:controllerDescriptor(side),source:"agent",
      decisionNumber:decisionNumber,title:controllerName(side)+" 决策异常",
      summary:"decide 抛错："+String(error&&error.message||error),
      submitted:0,accepted:0,rejectedBatches:0,rejectedCommands:0,error:"DECIDE_ERROR"});
    noteAgentError(side,runtime,strategy,String(error&&error.message||error));
    return;
  }
  if(decision&&typeof decision.then==="function"){
    runtime.pending=true;
    var battleId=game.battleId;
    decision.then(function(resolved){
      runtime.pending=false;
      if(game.battleId!==battleId)return;
      finishAgentDecision(side,runtime,strategy,decisionNumber,snapshot,resolved);
    },function(error){
      runtime.pending=false;
      if(game.battleId!==battleId)return;
      reviewDecision({side:side,controller:controllerDescriptor(side),source:"agent",
        decisionNumber:decisionNumber,title:controllerName(side)+" 决策异常",
        summary:"异步 decide 失败："+String(error&&error.message||error),
        submitted:0,accepted:0,rejectedBatches:0,rejectedCommands:0,error:"DECIDE_ERROR"});
      noteAgentError(side,runtime,strategy,String(error&&error.message||error));
    });
    return;
  }
  finishAgentDecision(side,runtime,strategy,decisionNumber,snapshot,decision);
}
function updateAgents(dt){
  ["player","enemy"].forEach(function(side){
    if(game.control[side]!=="agent")return;
    var runtime=game.agentRuntime[side];
    if(!runtime)return;
    runtime.timer+=dt;
    if(runtime.timer<AGENT_DECISION_INTERVAL)return;
    runtime.timer=0;
    runAgentDecision(side);
  });
}

/* ============ Agent 管理窗口 UI ============ */
function escapeHtml(text){
  return String(text==null?"":text).replace(/[&<>"']/g,function(c){
    return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
  });
}
function controllerOptionsHtml(side){
  var options=[];
  if(side==="player")options.push('<option value="manual">手动指挥（WASD + 军令）</option>');
  options.push('<option value="cpu">电脑 CPU（原版战术）</option>');
  var groups=[
    {label:"V1 策略",test:function(s){return strategyProtocol(s)===1&&!s.custom;}},
    {label:"V2 策略",test:function(s){return strategyProtocol(s)===2&&!s.custom&&["muse-v2-agent","muse-v2-agent-v041","muse-v2-agent-v050","muse-v2-agent-v060"].indexOf(s.key)<0;}},
    {label:"V2 Agent",test:function(s){return !s.custom&&["muse-v2-agent","muse-v2-agent-v041","muse-v2-agent-v050","muse-v2-agent-v060"].indexOf(s.key)>=0;}},
    {label:"自定义策略",test:function(s){return !!s.custom;}}
  ];
  groups.forEach(function(group){
    var members=allStrategies().filter(group.test);
    if(!members.length)return;
    options.push('<optgroup label="'+group.label+'">');
    members.forEach(function(strategy){
      options.push('<option value="strategy:'+escapeHtml(strategy.key)+'">'
        +escapeHtml(strategy.displayName)+" · v"+escapeHtml(strategy.meta.version||"?")
        +" · 协议 V"+strategyProtocol(strategy)+"</option>");
    });
    options.push("</optgroup>");
  });
  return options.join("");
}
function refreshControllerSelects(){
  document.querySelectorAll("[data-controller-select]").forEach(function(select){
    select.innerHTML=controllerOptionsHtml(select.dataset.controllerSelect);
    select.value=controllerValue(select.dataset.controllerSelect);
  });
}
function renderStrategyList(){
  var list=$("strategy-list");
  if(!list)return;
  var strategies=allStrategies();
  $("strategy-count").textContent=builtinStrategies.length+" 个内置"
    +(customStrategies.length?" · "+customStrategies.length+" 个自定义":"")
    +(builtinStrategies.length?"":"（内置策略包未加载）");
  list.innerHTML=strategies.map(function(strategy){
    var isPlayer=game.control.player==="agent"&&game.agentKey.player===strategy.key;
    var isEnemy=game.control.enemy==="agent"&&game.agentKey.enemy===strategy.key;
    return '<div class="strategy-row'+(isPlayer?" active-player":"")+(isEnemy?" active-enemy":"")+'">'
      +"<div>"
      +'<span class="strategy-name">'+escapeHtml(strategy.displayName)+"</span>"
      +'<span class="strategy-meta">'+escapeHtml(strategy.file)
      +" · id "+escapeHtml(strategy.meta.id||strategy.key)
      +" · v"+escapeHtml(strategy.meta.version||"?")
      +" · 协议 V"+strategyProtocol(strategy)
      +(strategy.custom?" · 自定义":"")+"</span>"
      +(strategy.meta.description
        ?'<div class="strategy-desc">'+escapeHtml(strategy.meta.description)+"</div>":"")
      +"</div>"
      +'<div class="strategy-assign">'
      +'<button type="button" data-assign-side="player" data-assign-key="'+escapeHtml(strategy.key)+'"'
      +(isPlayer?' class="on-player"':"")+">"+(isPlayer?"蓝方统御中":"派给蓝方")+"</button>"
      +'<button type="button" data-assign-side="enemy" data-assign-key="'+escapeHtml(strategy.key)+'"'
      +(isEnemy?' class="on-enemy"':"")+">"+(isEnemy?"红方统御中":"派给红方")+"</button>"
      +(strategy.custom
        ?'<button type="button" class="strategy-remove" data-remove-key="'+escapeHtml(strategy.key)+'" aria-label="删除自定义策略 '+escapeHtml(strategy.displayName)+'">删除</button>'
        :"")
      +"</div></div>";
  }).join("");
}
function renderAgentRuntime(){
  ["player","enemy"].forEach(function(side){
    var box=$("runtime-"+side);
    if(!box)return;
    var runtime=game.agentRuntime[side];
    var title=(side==="player"?"蓝方玄甲":"红方赤烬")+" · "+controllerName(side);
    if(game.control[side]!=="agent"||!runtime){
      box.innerHTML="<strong>"+escapeHtml(title)+"</strong>"
        +'<dl><dt>状态</dt><dd>'+(game.control[side]==="manual"?"手动指挥":"电脑 CPU 统御")+"</dd></dl>";
      return;
    }
    box.innerHTML="<strong>"+escapeHtml(title)+"</strong><dl>"
      +"<dt>决策次数</dt><dd>"+runtime.decisions
      +(runtime.lastDecisionAt!=null?"（最近 "+formatTime(runtime.lastDecisionAt)+"）":"")+"</dd>"
      +"<dt>已执行命令</dt><dd>"+runtime.acceptedCommands
      +"（含主帅命令 "+runtime.commanderOrders+"）</dd>"
      +"<dt>被拒批次</dt><dd>"+runtime.rejectedBatches
      +" 批 / "+runtime.rejectedCommands+" 条</dd>"
      +"<dt>当前小队</dt><dd>"+Object.keys(runtime.squads).length+" 个</dd>"
      +(runtime.lastError
        ?'<dt>最近错误</dt><dd class="error">'+escapeHtml(runtime.lastError)+"</dd>":"")
      +"</dl>";
  });
}
var agentCenterPausedBattle=false;
function openAgentCenter(){
  refreshControllerSelects();
  renderStrategyList();
  renderAgentRuntime();
  $("agent-center").hidden=false;
  agentCenterPausedBattle=false;
  if(game.phase==="battle"&&!game.paused){
    setPaused(true);
    $("pause-veil").hidden=true;
    agentCenterPausedBattle=true;
  }
}
function closeAgentCenter(){
  $("agent-center").hidden=true;
  if(agentCenterPausedBattle&&game.phase==="battle"){
    setPaused(false);
  }
  agentCenterPausedBattle=false;
}

/* ============ 自定义策略上传 ============ */
function transformStrategyModule(text){
  var code=String(text);
  var helpersReady=!!(window.SnowfieldStrategies&&window.SnowfieldStrategies.helpers);
  code=code.replace(/import\s*\{([^}]*)\}\s*from\s*["'][^"']*\/?(common\.js|v2-common\.mjs)["'];?/g,
    function(match,names,mod){
      if(!helpersReady)throw new Error("辅助库未加载，无法注入 "+mod);
      return "const {"+names+"} = window.SnowfieldStrategies.helpers."
        +(mod==="common.js"?"common":"v2Common")+";";
    });
  if(/^\s*import\s/m.test(code)){
    throw new Error("只支持单文件策略（可 import ./common.js 或 ./v2-common.mjs），请把其它依赖打包进同一文件");
  }
  var exported=[];
  code=code.replace(/export\s*\{([^}]*)\};?/g,function(match,names){
    names.split(",").forEach(function(part){
      var pair=part.trim().split(/\s+as\s+/);
      if(pair[0])exported.push({local:pair[0].trim(),name:(pair[1]||pair[0]).trim()});
    });
    return "";
  });
  code=code.replace(/export\s+default\s+/,"const __snowfieldDefault = ");
  code=code.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\s)/gm,"");
  if(/^\s*export\s/m.test(code))throw new Error("无法解析该文件的 export 语法");
  var captures=exported.map(function(entry){
    return JSON.stringify(entry.name)+": (typeof "+entry.local+' !== "undefined" ? '+entry.local+" : undefined)";
  });
  captures.push('"meta": (typeof meta !== "undefined" ? meta : undefined)');
  captures.push('"decide": (typeof decide !== "undefined" ? decide : undefined)');
  captures.push('"default": (typeof __snowfieldDefault !== "undefined" ? __snowfieldDefault : undefined)');
  return "(function(register){\n\"use strict\";\n"+code
    +"\nregister({"+captures.join(",")+"});\n})(window.__snowfieldCustomRegister);";
}
function loadStrategyViaScript(text){
  return new Promise(function(resolve,reject){
    var transformed;
    try{
      transformed=transformStrategyModule(text);
    }catch(error){
      reject(error);
      return;
    }
    var blob=new Blob([transformed],{type:"text/javascript"});
    var url=URL.createObjectURL(blob);
    var script=document.createElement("script");
    var settled=false;
    window.__snowfieldCustomRegister=function(mod){
      if(settled)return;
      settled=true;
      cleanup();
      resolve(mod);
    };
    function cleanup(){
      URL.revokeObjectURL(url);
      script.remove();
      if(window.__snowfieldCustomRegister)delete window.__snowfieldCustomRegister;
    }
    script.onerror=function(){
      if(settled)return;
      settled=true;
      cleanup();
      reject(new Error("策略文件执行失败（语法错误或加载时抛错）"));
    };
    script.src=url;
    document.head.appendChild(script);
    window.setTimeout(function(){
      if(settled)return;
      settled=true;
      cleanup();
      reject(new Error("策略文件加载超时，未导出 decide"));
    },4000);
  });
}
function loadStrategyModule(text){
  var blob=new Blob([text],{type:"text/javascript"});
  var url=URL.createObjectURL(blob);
  var imported;
  try{
    imported=import(url);
  }catch(error){
    imported=Promise.reject(error);
  }
  return imported.then(function(mod){
    URL.revokeObjectURL(url);
    return mod;
  },function(importError){
    URL.revokeObjectURL(url);
    return loadStrategyViaScript(text).catch(function(fallbackError){
      throw fallbackError&&fallbackError.message?fallbackError:importError;
    });
  });
}
function persistCustomStrategies(){
  try{
    var payload=customStrategies.map(function(strategy){
      return{file:strategy.file,source:strategy.sourceText||""};
    });
    window.localStorage.setItem(CUSTOM_STORAGE_KEY,JSON.stringify(payload));
    return true;
  }catch(error){
    return false;
  }
}
function registerCustomStrategy(mod,fileName,sourceText,options){
  options=options||{};
  var meta=(mod&&mod.meta)||(mod&&mod.default&&mod.default.meta)||null;
  var decide=(mod&&mod.decide)||(mod&&mod.default&&mod.default.decide)
    ||(mod&&typeof mod.default==="function"?mod.default:null);
  if(typeof decide!=="function"){
    throw new Error("文件没有导出 decide(snapshot, context) 函数");
  }
  meta=Object.assign({},meta||{});
  if(!meta.name)meta.name=String(fileName||"自定义策略").replace(/\.(mjs|js)$/i,"");
  if(!meta.id)meta.id=String(fileName||meta.name).replace(/\.(mjs|js)$/i,"")||"custom";
  if(!meta.version)meta.version="custom";
  var protocolVersion=Number(meta.protocolVersion)||1;
  if(protocolVersion!==1&&protocolVersion!==2){
    throw new Error("meta.protocolVersion 只支持 1 或 2，收到 "+meta.protocolVersion);
  }
  meta.protocolVersion=protocolVersion;
  /* 同 meta id + name 视为同一策略的更新：原地替换，key 与已分配的统御保持不变 */
  var existing=null;
  for(var i=0;i<customStrategies.length;i++){
    if(customStrategies[i].meta.id===meta.id&&customStrategies[i].meta.name===meta.name){
      existing=customStrategies[i];break;
    }
  }
  if(!existing&&customStrategies.length>=CUSTOM_MAX_STRATEGIES){
    throw new Error("自定义策略已达上限 "+CUSTOM_MAX_STRATEGIES+" 个，请先删除一些再上传");
  }
  var strategy={
    key:existing?existing.key:"custom:"+(++customStrategySeq),
    file:fileName||"custom.mjs",
    displayName:meta.name+"（自定义）",
    meta:meta,
    decide:decide,
    custom:true,
    sourceText:sourceText||"",
    replacedExisting:!!existing,
    persisted:true
  };
  if(existing)customStrategies[customStrategies.indexOf(existing)]=strategy;
  else customStrategies.push(strategy);
  ["player","enemy"].forEach(function(side){
    if(game.control[side]==="agent"&&game.agentKey[side]===strategy.key){
      game.agentRuntime[side]=freshAgentRuntime(side,strategy.key);
    }
  });
  if(!options.skipPersist)strategy.persisted=persistCustomStrategies();
  refreshControllerSelects();
  updateControlUi();
  return strategy;
}
function removeCustomStrategy(key){
  var index=-1;
  for(var i=0;i<customStrategies.length;i++){
    if(customStrategies[i].key===key){index=i;break;}
  }
  if(index<0)return false;
  var removed=customStrategies.splice(index,1)[0];
  ["player","enemy"].forEach(function(side){
    if(game.control[side]==="agent"&&game.agentKey[side]===key){
      setController(side,side==="player"?"manual":"cpu");
    }
  });
  var persisted=persistCustomStrategies();
  refreshControllerSelects();
  updateControlUi();
  var status=$("upload-status");
  if(status){
    status.className="upload-status";
    status.textContent="已删除自定义策略："+removed.displayName
      +"（"+removed.file+"）。库中还剩 "+customStrategies.length+" 个自定义策略。"
      +(persisted?"":"本机保存失败，刷新后删除可能不生效。");
  }
  showToast("已删除 "+removed.displayName);
  return true;
}
function loadCustomStrategyText(text,fileName,options){
  if(String(text).length>CUSTOM_MAX_SOURCE_CHARS){
    return Promise.reject(new Error("文件超过 1 MB 上限，请打包成更小的单文件策略"));
  }
  return loadStrategyModule(text).then(function(mod){
    return registerCustomStrategy(mod,fileName,text,options);
  });
}
/* 刷新后从本机恢复自定义策略；逐个加载，坏文件跳过不影响其余 */
function restoreCustomStrategies(){
  var stored=[];
  try{
    var raw=window.localStorage.getItem(CUSTOM_STORAGE_KEY);
    var parsed=raw?JSON.parse(raw):[];
    if(Array.isArray(parsed))stored=parsed.filter(function(item){
      return item&&typeof item.source==="string"&&item.source;
    }).slice(0,CUSTOM_MAX_STRATEGIES);
  }catch(error){
    stored=[];
  }
  if(!stored.length)return Promise.resolve(0);
  var restored=0,failed=[];
  var chain=Promise.resolve();
  stored.forEach(function(item){
    chain=chain.then(function(){
      return loadCustomStrategyText(item.source,item.file||"custom.mjs",{skipPersist:true})
        .then(function(){restored++;})
        .catch(function(error){
          failed.push((item.file||"custom.mjs")+"："+String(error&&error.message||error));
        });
    });
  });
  return chain.then(function(){
    validateControllers();
    refreshControllerSelects();
    updateControlUi();
    var status=$("upload-status");
    if(status&&(restored||failed.length)){
      status.className="upload-status"+(failed.length&&!restored?" error":"");
      status.textContent=(restored?"已从本机恢复 "+restored+" 个自定义策略，可在策略库中派给蓝方/红方。":"")
        +(failed.length?(restored?"\n":"")+"恢复失败 "+failed.length+" 个："+failed.join("；"):"");
    }
    return restored;
  });
}

/* ============ 选择与单位军令 ============ */
function selectedUnitObjects(){
  var selected=new Set(game.selection);
  return game.units.filter(function(u){
    return selected.has(u.id)&&u.side==="player"&&u.type!=="commander"&&!u.dead;
  });
}
function selectionCenter(){
  var units=selectedUnitObjects();
  if(!units.length)return null;
  var c=units.reduce(function(s,u){s.x+=u.pos.x;s.z+=u.pos.z;return s;},{x:0,z:0});
  return{x:c.x/units.length,z:c.z/units.length};
}
function updateSelectionRings(){
  var selected=new Set(game.selection);
  game.units.forEach(function(unit){
    if(unit.visual.selectionRing)unit.visual.selectionRing.visible=selected.has(unit.id)&&!unit.dead;
  });
}
function setSelection(ids,mode){
  var aliveFriendly=new Set(game.units.filter(function(u){
    return u.side==="player"&&u.type!=="commander"&&!u.dead;
  }).map(function(u){return u.id;}));
  var valid=ids.filter(function(id){return aliveFriendly.has(id);});
  if(mode==="add"){
    var merged=new Set(game.selection);valid.forEach(function(id){merged.add(id);});
    game.selection=Array.from(merged);
  }else if(mode==="toggle"){
    var current=new Set(game.selection);
    valid.forEach(function(id){if(current.has(id))current.delete(id);else current.add(id);});
    game.selection=Array.from(current);
  }else{
    game.selection=Array.from(new Set(valid));
  }
  if(game.cameraMode==="selection"&&game.selection.length===0)game.cameraMode="free";
  updateSelectionRings();
  updateSelectionUi();
  updateCameraModeUi();
}
function updateSelectionUi(){
  var units=selectedUnitObjects();
  var panel=$("selection-panel"),context=$("command-context");
  if(!units.length||game.phase!=="battle"){
    panel.hidden=true;context.hidden=true;
    return;
  }
  panel.hidden=false;context.hidden=false;
  var counts={};
  units.forEach(function(u){counts[u.type]=(counts[u.type]||0)+1;});
  $("selection-count").textContent="选中 "+units.length+" 人";
  $("selection-types").textContent=TYPE_ORDER.filter(function(t){return counts[t];})
    .map(function(t){return TYPES[t].name+" "+counts[t];}).join(" · ");
  var order=orderFor(units[0]);
  $("selection-order").textContent=order?(UNIT_COMMAND_LABELS[order.action]||ACTION_NAMES[order.action]||order.action):"无";
  $("selection-formation").textContent=FORMATIONS[game.selectionFormation]||"横列";
  var center=selectionCenter();
  $("selection-center").textContent=center?Math.round(center.x)+", "+Math.round(center.z):"—";
  var avgHp=units.reduce(function(s,u){return s+Math.max(0,u.hp)/u.maxHp;},0)/units.length;
  $("selection-hp").textContent=Math.round(avgHp*100)+"%";
  var ammoUnits=units.filter(function(u){return TYPES[u.type].rangedRange;});
  $("selection-ammo").textContent=ammoUnits.length
    ?ammoUnits.reduce(function(s,u){return s+u.ammo;},0)+" 支":"—";
  var showIntervention=game.control.player!=="manual";
  $("intervention-row").hidden=!showIntervention;
  if(showIntervention){
    $("intervention-toggle").classList.toggle("on",game.playerIntervention);
    $("intervention-toggle").textContent=game.playerIntervention?"恢复电脑托管":"临时人工接管";
    $("intervention-state").textContent=game.playerIntervention?"选中单位由你指挥":"当前为观察模式";
  }
}
function updateControlUi(){
  $("player-controller-label").textContent=controllerName("player");
  $("enemy-controller-label").textContent=controllerName("enemy");
  $("intel-player-controller").textContent=controllerName("player");
  $("intel-enemy-controller").textContent=controllerName("enemy");
  $("enemy-doctrine-value").textContent=controllerName("enemy");
  $("commander-mode-note").textContent=game.control.player==="manual"?"自动迎敌":"由"+controllerName("player")+"统御";
  document.querySelectorAll("[data-controller-select]").forEach(function(select){
    select.value=controllerValue(select.dataset.controllerSelect);
  });
  $("matchup-summary").textContent=controllerName("player")+" vs "+controllerName("enemy")
    +(game.control.player!=="manual"&&game.control.enemy!=="manual"?"（观战）":"");
  /* 意图军令只属于手动蓝方；策略/CPU 统御时整排隐藏 */
  $("command-dock").style.display=game.control.player==="manual"?"":"none";
  renderStrategyList();
  renderAgentRuntime();
  updateSelectionUi();
}
function setCameraMode(mode){
  if(["commander","free","selection"].indexOf(mode)<0)return;
  if(mode==="selection"&&!game.selection.length){showToast("先选中部队");return;}
  if(mode==="free")game.cameraFocus.copy(cameraTarget);
  game.cameraMode=mode;
  updateCameraModeUi();
}
function updateCameraModeUi(){
  /* 自由/观战镜头用更宽 FOV 装下相距九十米的两军，主帅镜头保持原 FOV */
  var targetFov=game.cameraMode==="free"?56:42;
  if(camera.fov!==targetFov){camera.fov=targetFov;camera.updateProjectionMatrix();}
  $("camera-mode-switch").querySelectorAll("button").forEach(function(button){
    button.classList.toggle("active",button.dataset.cameraMode===game.cameraMode);
  });
  $("camera-mode-label").textContent=
    game.cameraMode==="commander"?"跟随主帅":game.cameraMode==="selection"?"跟随选中部队":"自由战场";
}
function focusSelectedOrCommander(){
  if(game.selection.length)setCameraMode("selection");
  else setCameraMode("commander");
  input.distance=15;
}
function resetCameraView(){
  input.yaw=0;input.pitch=0.32;input.distance=15;
  setCameraMode("commander");
}
function projectedUnits(side,includeCommander){
  var rect=canvas.getBoundingClientRect();
  var v=new THREE.Vector3();
  return game.units.filter(function(u){
    return u.side===side&&!u.dead&&(includeCommander||u.type!=="commander");
  }).map(function(unit){
    v.set(unit.pos.x,unit.type==="commander"||TYPES[unit.type]&&TYPES[unit.type].horse?1.6:1.0,unit.pos.z).project(camera);
    return{id:unit.id,x:(v.x*0.5+0.5)*rect.width,y:(-v.y*0.5+0.5)*rect.height,visible:v.z<1,dead:unit.dead};
  });
}
function pickUnitAtScreen(point,side,includeCommander){
  var projected=projectedUnits(side,includeCommander);
  var best=null,bestDistance=26;
  projected.forEach(function(p){
    if(!p.visible)return;
    var d=Math.hypot(p.x-point.x,p.y-point.y);
    if(d<bestDistance){bestDistance=d;best=p;}
  });
  return best?game.units.find(function(u){return u.id===best.id;}):null;
}
function groundPointAtScreen(point){
  var rect=canvas.getBoundingClientRect();
  var ndc=new THREE.Vector2((point.x/rect.width)*2-1,-(point.y/rect.height)*2+1);
  var raycaster=new THREE.Raycaster();
  raycaster.setFromCamera(ndc,camera);
  var plane=new THREE.Plane(new THREE.Vector3(0,1,0),0);
  var hit=new THREE.Vector3();
  if(!raycaster.ray.intersectPlane(plane,hit))return null;
  return{x:clamp(hit.x,-88,88),z:clamp(hit.z,-88,88)};
}
function showTargetMarker(target){
  if(!target||!isFinite(target.x)){targetMarker.visible=false;return;}
  targetMarker.position.set(target.x,0.04,target.z);
  targetMarker.visible=true;
}
function reanchorUnitsAt(units,target,formation){
  if(!units.length||!target)return;
  var homes=formationHomesAtCenter(units,target,formation,units[0].side==="enemy"?-1:1);
  homes.forEach(function(home){
    home.unit.home.set(home.x,0,home.z);
    home.unit.formationTarget.set(home.x,0,home.z);
    home.unit.formationOffset={x:home.x-target.x,z:home.z-target.z};
  });
}
function executeUnitFormation(unitIds,formation){
  if(!FORMATIONS[formation]||!unitIds.length)return false;
  var units=unitIds.map(function(id){return game.units.find(function(u){return u.id===id;});}).filter(Boolean);
  if(units.length!==unitIds.length)return false;
  var center=units.reduce(function(c,u){c.x+=u.pos.x;c.z+=u.pos.z;return c;},{x:0,z:0});
  center.x/=units.length;center.z/=units.length;
  formationHomesAtCenter(units,center,formation,units[0].side==="enemy"?-1:1).forEach(function(home){
    home.unit.formation=formation;
    home.unit.home.set(home.x,0,home.z);
    home.unit.formationTarget.set(home.x,0,home.z);
    home.unit.formationOffset={x:home.x-center.x,z:home.z-center.z};
  });
  if(units[0].side==="player")game.selectionFormation=formation;
  return true;
}
function executeUnitCommand(unitIds,action,target){
  return executeUnitCommandFor("player",unitIds,action,target,"player",null);
}
function executeUnitCommandFor(side,unitIds,action,target,source,agentId){
  var profile=UNIT_COMMANDS[action];
  if(!profile||!unitIds.length)return{ok:false,code:"INVALID"};
  var units=unitIds.map(function(id){return game.units.find(function(u){return u.id===id;});})
    .filter(function(u){return u&&u.side===side&&!u.dead&&u.type!=="commander";});
  if(!units.length)return{ok:false,code:"INVALID"};
  if(["volley","fireAtWill","ceasefire"].indexOf(action)>=0){
    units=units.filter(function(u){return (u.type==="archer"||u.type==="horsearcher")&&u.ammo>0;});
    if(!units.length)return{ok:false,code:"NO_RANGED_UNITS"};
  }
  if(action==="protect"){
    var ally=target&&target.unitId?game.units.find(function(u){
      return u.id===target.unitId&&u.side===side&&!u.dead;
    }):null;
    if(!ally)return{ok:false,code:"INVALID_TARGET_UNIT"};
  }
  if(action==="focus"||action==="pursue"){
    var enemy=target&&target.unitId?game.units.find(function(u){
      return u.id===target.unitId&&u.side!==side&&!u.dead;
    }):null;
    if(!enemy)return{ok:false,code:"INVALID_TARGET_UNIT"};
  }
  if(action==="prioritize"&&(!target||!target.priority||target.priority==="nearest")){
    return{ok:false,code:"INVALID_PRIORITY_TARGET"};
  }
  var version=++game.nextOrderVersion;
  var center=units.reduce(function(c,u){c.x+=u.pos.x;c.z+=u.pos.z;return c;},{x:0,z:0});
  center.x/=units.length;center.z/=units.length;
  var normalizedTarget=target?Object.assign({},target):null;
  var orderFormation=source==="agent"
    ?(units[0].formation||"line")
    :(game.selectionFormation||units[0].formation||"line");
  if(normalizedTarget&&isFinite(normalizedTarget.x)&&isFinite(normalizedTarget.z)){
    if(["move","advance","attackMove","retreat","regroup","defendArea"].indexOf(action)>=0){
      reanchorUnitsAt(units,normalizedTarget,orderFormation);
    }
  }else if(action==="holdPosition"||action==="stopPursuit"){
    units.forEach(function(unit){
      unit.home.copy(unit.pos);
      unit.formationTarget.copy(unit.pos);
      unit.formationOffset={x:0,z:0};
    });
  }
  var direction=null;
  if(normalizedTarget&&isFinite(normalizedTarget.x)){
    direction={x:normalizedTarget.x-center.x,z:normalizedTarget.z-center.z};
    var len=Math.hypot(direction.x,direction.z);
    if(len>0.001){direction.x/=len;direction.z/=len;}
  }
  var order={
    unitIds:units.map(function(u){return u.id;}),
    action:action,target:normalizedTarget,
    targetUnitId:normalizedTarget?normalizedTarget.unitId||null:null,
    version:version,issuedAt:game.elapsed,
    formation:orderFormation,direction:direction,
    source:source||"player",agentId:agentId||null,
    locked:source!=="agent"&&source!=="quick"
  };
  units.forEach(function(unit){
    game.unitOrders[side].set(unit.id,order);
    if(source!=="agent"&&source!=="quick"){
      game.manualControl[side].add(unit.id);
      unit.quick=null;/* 选兵细操覆盖意图军令 */
    }
  });
  return{ok:true,order:order,unitIds:order.unitIds};
}
function applySelectedFormation(formation){
  if(!FORMATIONS[formation]||!game.selection.length)return false;
  var unitIds=game.selection.slice();
  if(!executeUnitFormation(game.selection,formation)){showToast("当前选择无法调整阵型");return false;}
  reviewDecision({side:"player",controller:controllerDescriptor("player"),source:"manual",
    title:"手动阵型军令",summary:"选中 "+unitIds.length+" 人改列"+FORMATIONS[formation]+"。",
    submitted:1,accepted:1,rejectedBatches:0,rejectedCommands:0,
    commands:summarizeReviewCommands([{type:"unit_formation",action:formation}])});
  recordReplayEvent({kind:"manualFormation",side:"player",unitIds:unitIds,formation:formation});
  updateSelectionUi();
  showToast("选中部队改为"+FORMATIONS[formation]);
  return true;
}
function issueSelectedUnitCommand(action,target){
  if(!UNIT_COMMANDS[action])return false;
  if(!selectedUnitObjects().length){showToast("没有可指挥的选中单位");return false;}
  if(game.control.player!=="manual"&&!game.playerIntervention){
    showToast("当前为观察模式，请先启用临时人工接管");return false;
  }
  var result=executeUnitCommand(game.selection,action,target||null);
  if(!result.ok){
    var messages={
      NO_RANGED_UNITS:"选中单位中没有可射击的弓兵",
      INVALID_TARGET_UNIT:action==="protect"?"必须选择一名存活友军作为保护目标":"必须选择合法敌方目标",
      INVALID_PRIORITY_TARGET:"请先选择优先兵种"
    };
    showToast(messages[result.code]||"单位军令无效");
    return false;
  }
  game.playerIntervention=true;
  reviewDecision({side:"player",controller:controllerDescriptor("player"),source:"manual",
    title:"手动选兵军令 · "+(UNIT_COMMAND_LABELS[action]||action),
    summary:"选中 "+result.unitIds.length+" 人执行「"+(UNIT_COMMAND_LABELS[action]||action)+"」。",
    submitted:1,accepted:1,rejectedBatches:0,rejectedCommands:0,
    commands:summarizeReviewCommands([{type:"unit_order",action:action}])});
  recordReplayEvent({kind:"manualUnitCommand",side:"player",unitIds:result.unitIds.slice(),
    action:action,target:reviewClone(target||null),
    selectionFormation:game.selectionFormation});
  if(result.order.target&&isFinite(result.order.target.x))showTargetMarker(result.order.target);
  showToast(UNIT_COMMAND_LABELS[action]+" · "+result.unitIds.length+" 人");
  updateSelectionUi();
  return true;
}
function setIntervention(enabled){
  if(game.control.player==="manual"){game.playerIntervention=true;updateSelectionUi();return false;}
  var changedIntervention=game.playerIntervention!==!!enabled;
  game.playerIntervention=!!enabled;
  if(changedIntervention){
    reviewEvent("manual_order","player",enabled?"临时人工接管":"恢复托管",
      enabled?"蓝方选中单位改由手动指挥，策略军令对这些单位失效。"
        :"蓝方选中单位恢复策略/CPU 托管。",{enabled:!!enabled},true);
    recordReplayEvent({kind:"intervention",side:"player",enabled:!!enabled});
  }
  if(!enabled){
    game.manualControl.player.forEach(function(id){game.unitOrders.player.delete(id);});
    game.manualControl.player.clear();
  }
  updateSelectionUi();
  showToast(enabled?"已启用临时人工接管":"选中单位已恢复托管");
  return true;
}
function saveSelectedFormation(slot){
  if(!game.selection.length){showToast("先选中部队再保存编队");return false;}
  game.tempFormations[slot]=Array.from(new Set(game.selection));
  showToast("已保存临时编队 "+slot);
  updateSelectionUi();
  return true;
}
function recallFormation(slot){
  var ids=(game.tempFormations[slot]||[]).filter(function(id){
    var u=game.units.find(function(c){return c.id===id;});
    return u&&!u.dead;
  });
  if(!ids.length)return false;
  setSelection(ids,"replace");
  showToast("已选择编队 "+slot);
  return true;
}
function dissolveSelectedFormation(){
  Object.keys(game.tempFormations).forEach(function(slot){
    if(game.tempFormations[slot].some(function(id){return game.selection.indexOf(id)>=0;})){
      delete game.tempFormations[slot];
    }
  });
  updateSelectionUi();
  showToast("包含当前选择的临时编队已解散");
}
function startTargetCommand(action){
  var profile=UNIT_COMMANDS[action];
  if(!profile||!selectedUnitObjects().length)return false;
  if(game.control.player!=="manual"&&!game.playerIntervention){
    showToast("当前为观察模式，请先启用临时人工接管");return false;
  }
  if(action==="prioritize"){
    return issueSelectedUnitCommand(action,{priority:game.preferredTargetType});
  }
  if(profile.target==="none")return issueSelectedUnitCommand(action);
  game.pendingCommand={action:action,targetType:profile.target};
  var banner=$("target-command-banner");
  banner.hidden=false;
  banner.textContent=UNIT_COMMAND_LABELS[action]+" · 点击"+
    (profile.target==="enemy"?"敌方单位":profile.target==="ally"?"友军":"战场位置")+" · Esc 取消";
  canvas.style.cursor="crosshair";
  return true;
}
function cancelTargetCommand(){
  if(!game.pendingCommand)return false;
  game.pendingCommand=null;
  $("target-command-banner").hidden=true;
  canvas.style.cursor="default";
  return true;
}
function resolveTargetCommand(point){
  var pending=game.pendingCommand;
  if(!pending)return;
  var target=null;
  if(pending.targetType==="enemy"||pending.targetType==="ally"){
    var unit=pickUnitAtScreen(point,pending.targetType==="enemy"?"enemy":"player",true);
    if(!unit){showToast("未命中合法单位");return;}
    target={unitId:unit.id,x:unit.pos.x,z:unit.pos.z};
  }else{
    target=groundPointAtScreen(point);
    if(!target)return;
    target.radius=pending.action==="defendArea"?14:10;
  }
  if(issueSelectedUnitCommand(pending.action,target)){
    cancelTargetCommand();
    showTargetMarker(target);
  }
}

/* ============ AI 与行为 ============ */
function getPlayerMoveVector(){
  var manual=currentManualInputState();
  var forward=new THREE.Vector3(-Math.sin(manual.yaw),0,-Math.cos(manual.yaw));
  var right=new THREE.Vector3(Math.cos(manual.yaw),0,-Math.sin(manual.yaw));
  var direction=new THREE.Vector3();
  if(manual.keys.has("KeyW")||manual.keys.has("ArrowUp"))direction.add(forward);
  if(manual.keys.has("KeyS")||manual.keys.has("ArrowDown"))direction.sub(forward);
  if(manual.keys.has("KeyD")||manual.keys.has("ArrowRight"))direction.add(right);
  if(manual.keys.has("KeyA")||manual.keys.has("ArrowLeft"))direction.sub(right);
  if(manual.joyX||manual.joyY){
    direction.addScaledVector(right,manual.joyX);
    direction.addScaledVector(forward,-manual.joyY);
  }
  if(direction.lengthSq()>0)direction.normalize();
  return direction;
}
function updateAI(dt){
  game.lastAiTick+=dt;
  if(game.lastAiTick<2.2)return;
  game.lastAiTick=0;
  ["player","enemy"].forEach(function(side){
    if(game.control[side]!=="cpu")return;
    var plan=planCpuTactics(game.units,side,game.elapsed,game.formationQuality[side]);
    var appliedCommands=[];
    plan.commands.forEach(function(command){
      if(command.type==="formation"){
        var matches=liveUnits(side).filter(function(u){
          return u.type!=="commander"&&groupContains(command.group,u.type);
        });
        if(matches.length&&matches.every(function(u){return u.formation===command.formation;}))return;
        setFormation(side,command.group,command.formation);
        appliedCommands.push(reviewClone(command));
        return;
      }
      var existing=game.orders[side][command.group];
      var sameTarget=JSON.stringify(existing?existing.target||null:null)===JSON.stringify(command.target||null);
      if(existing&&existing.action===command.action&&sameTarget)return;
      issueOrder(side,command.group,command.action,command.target||null,true);
      appliedCommands.push(reviewClone(command));
    });
    var commander=game.commanders[side];
    var commanderAiTarget=null;
    if(commander&&!commander.dead){
      var centers=Object.values(plan.assessment.enemy.centers).filter(Boolean)
        .sort(function(a,b){
          return Math.hypot(a.x-commander.pos.x,a.z-commander.pos.z)
               -Math.hypot(b.x-commander.pos.x,b.z-commander.pos.z);
        });
      if(centers.length){
        commander.aiTarget=new THREE.Vector3(centers[0].x,0,centers[0].z);
        commanderAiTarget={x:centers[0].x,z:centers[0].z};
      }
    }
    reviewDecision({side:side,controller:controllerDescriptor(side),source:"cpu",
      title:reviewSideName(side)+" CPU 决策",
      summary:appliedCommands.length
        ?"新下达 "+appliedCommands.length+" 条群体军令："
          +appliedCommands.map(function(command){
            return (GROUP_NAMES[command.group]||command.group)+"·"
              +(command.type==="formation"?FORMATIONS[command.formation]
                :(ACTION_NAMES[command.action]||command.action));
          }).join("、")+"。"
        :"维持现有军令，无新命令生效。",
      submitted:plan.commands.length,accepted:appliedCommands.length,
      rejectedBatches:0,rejectedCommands:0,
      commands:summarizeReviewCommands(appliedCommands)});
    if(appliedCommands.length||commanderAiTarget){
      recordReplayEvent({kind:"cpuCommands",side:side,commands:appliedCommands,
        commanderAiTarget:commanderAiTarget});
    }
  });
}
function moveUnitByDirection(unit,direction,dt,pace){
  if(!unit||unit.dead)return;
  var targetVelocity=direction.clone().multiplyScalar(unit.speed*(pace||1)*((unit.staggerT||0)>0?0.35:1));
  unit.velocity.lerp(targetVelocity,clamp(dt*7,0,1));
  unit.pos.addScaledVector(unit.velocity,dt);
  unit.pos.x=clamp(unit.pos.x,-87,87);
  unit.pos.z=clamp(unit.pos.z,-87,87);
  unit.speedCurrent=unit.velocity.length();
  if(direction.lengthSq()>0.01){
    unit.facing.lerp(direction.clone().normalize(),clamp(dt*9,0,1)).normalize();
  }
}
function updateCommander(unit,dt){
  if(!unit||unit.dead)return new THREE.Vector3();
  if(unit.side==="player"&&game.control.player==="manual"){
    var move=getPlayerMoveVector();
    var manualKeys=currentManualInputState().keys;
    var sprinting=manualKeys.has("ShiftLeft")||manualKeys.has("ShiftRight");
    moveUnitByDirection(unit,move,dt,sprinting?1.45:1);
    return move;
  }
  if(game.control[unit.side]==="agent"){
    /* 与原版 headless 主帅执行一致：move/hold/follow/regroup，
       无命令时默认跟随全军中心；近身仍自动迎敌（战斗在 updateUnitCombat）。 */
    var order=game.commanderOrders[unit.side];
    var action=order?order.action:"follow";
    var destination=null;
    if(action==="move"&&order.target){
      destination={x:order.target.x,z:order.target.z};
    }else if(action==="follow"||action==="regroup"){
      var army=combatants(unit.side);
      if(army.length){
        /* 停在本阵中心后方 8 米指挥，留在亲卫圈内；不是站在阵线正前方当靶子 */
        destination={
          x:army.reduce(function(s,u){return s+u.pos.x;},0)/army.length,
          z:army.reduce(function(s,u){return s+u.pos.z;},0)/army.length
            +(unit.side==="player"?8:-8)
        };
      }
    }else if(action==="hold"){
      destination={x:unit.home.x,z:unit.home.z};
    }
    if(destination){
      var dx=destination.x-unit.pos.x,dz=destination.z-unit.pos.z;
      var dist=Math.hypot(dx,dz);
      var holdDistance=action==="hold"?1.2:1.2;
      if(dist>holdDistance){
        var direction=new THREE.Vector3(dx/dist,0,dz/dist);
        /* 跟随/重整时压住马速留在本阵亲卫圈内；明确 move 命令才全速机动 */
        moveUnitByDirection(unit,direction,dt,action==="hold"?0.55:action==="move"?1:0.65);
        return direction;
      }
    }
    unit.velocity.multiplyScalar(0.9);
    unit.speedCurrent=unit.velocity.length();
    return new THREE.Vector3();
  }
  var potentialTarget=unit.target;
  if(potentialTarget&&!potentialTarget.dead&&distance2D(unit.pos,potentialTarget.pos)<48){
    var direction=potentialTarget.pos.clone().sub(unit.pos).setY(0);
    var distance=direction.length();
    direction.normalize();
    if(distance>unit.meleeRange*0.92)moveUnitByDirection(unit,direction,dt,0.62);
    else{unit.velocity.multiplyScalar(0.9);unit.speedCurrent=unit.velocity.length();}
    return direction;
  }
  if(unit.aiTarget){
    var aiDirection=unit.aiTarget.clone().sub(unit.pos).setY(0);
    if(aiDirection.length()>3){
      aiDirection.normalize();
      moveUnitByDirection(unit,aiDirection,dt,0.5);
      return aiDirection;
    }
  }
  unit.velocity.multiplyScalar(0.9);
  unit.speedCurrent=unit.velocity.length();
  return new THREE.Vector3();
}
function behaviorFor(unit,targetInfo){
  var order=orderFor(unit);
  var action=order?order.action:(unit.group==="archer"?"line":unit.group==="commander"?"focus":"hold");
  var target=targetInfo.unit;
  var targetDistance=targetInfo.distance;
  var desired=new THREE.Vector3();
  var definition=TYPES[unit.type];
  var isRanged=!!(definition&&definition.rangedRange);
  var canShoot=isRanged&&unit.ammo>0;
  function toward(point){return point.clone().sub(unit.pos).setY(0).normalize();}
  function result(act){return{desired:desired,action:act||action,target:target};}
  if(unit.type==="commander")return result();
  if(unit.quick&&!game.manualControl[unit.side].has(unit.id)){
    var quickBehavior=quickBehaviorFor(unit,targetInfo);
    if(quickBehavior)return quickBehavior;
  }
  if(action==="regroup"||action==="follow"){
    var commander=game.commanders[unit.side];
    var anchor=order&&order.target&&isFinite(order.target.x)
      ?new THREE.Vector3(order.target.x,0,order.target.z)
      :(commander&&!commander.dead?commander.pos:unit.home);
    var rally=anchor.clone().add(new THREE.Vector3(unit.formationOffset.x||0,0,unit.formationOffset.z||0));
    if(distance2D(unit.pos,rally)>(action==="follow"?3:2.4))desired.copy(toward(rally));
    return result();
  }
  if(action==="holdPosition"||action==="stopPursuit"||action==="move"||action==="retreat"){
    var plantForBrace=unit.type==="spear"&&target
      &&(target.type==="lancer"||target.type==="commander")&&targetDistance<18;
    if(!plantForBrace&&distance2D(unit.pos,unit.formationTarget)>1.2)
      desired.copy(toward(unit.formationTarget));
    return result();
  }
  if(action==="advance"){
    var direction=order&&order.direction
      ?new THREE.Vector3(order.direction.x,0,order.direction.z).normalize()
      :unit.facing.clone().setY(0).normalize();
    if(distance2D(unit.pos,unit.formationTarget)>1.5)desired.copy(toward(unit.formationTarget));
    else if(direction.lengthSq()>0)desired.copy(direction);
    return result();
  }
  if(action==="attackMove"){
    if(target&&targetDistance<34)desired.copy(toward(target.pos));
    else if(distance2D(unit.pos,unit.formationTarget)>1.4)desired.copy(toward(unit.formationTarget));
    return result();
  }
  if(action==="defendArea"&&order&&order.target){
    var area=new THREE.Vector3(order.target.x,0,order.target.z);
    var radius=order.target.radius||14;
    if(target&&distance2D(target.pos,area)<=radius&&targetDistance<30)desired.copy(toward(target.pos));
    else if(distance2D(unit.pos,unit.formationTarget)>1.2)desired.copy(toward(unit.formationTarget));
    return result();
  }
  if(action==="protect"&&order&&order.targetUnitId){
    var protectedUnit=game.units.find(function(c){return c.id===order.targetUnitId&&!c.dead;});
    if(protectedUnit){
      var followPoint=protectedUnit.pos.clone().add(new THREE.Vector3(
        unit.formationOffset.x||0,0,unit.formationOffset.z||-2));
      if(target&&targetDistance<25&&distance2D(target.pos,protectedUnit.pos)<20)desired.copy(toward(target.pos));
      else if(distance2D(unit.pos,followPoint)>2.5)desired.copy(toward(followPoint));
    }
    return result();
  }
  if(action==="focus"||action==="pursue"||action==="prioritize"){
    if(target)desired.copy(toward(target.pos));
    else if(action==="prioritize"&&distance2D(unit.pos,unit.formationTarget)>1.4)desired.copy(toward(unit.formationTarget));
    return result();
  }
  if(isRanged){
    if(action==="ceasefire"){
      if(distance2D(unit.pos,unit.home)>2.5)desired.copy(toward(unit.home));
      return result();
    }
    var standRange=action==="volley"?definition.rangedRange*0.92:definition.rangedRange*0.78;
    var standFast=action==="hold"||action==="line";/* 坚守/横列：原地待敌入射程，不自行前出 */
    if(target&&canShoot){
      if(targetDistance<(unit.group==="cavalry"?26:11)){
        desired.copy(unit.pos).sub(target.pos).setY(0).normalize();
      }else if(!standFast&&targetDistance>standRange){
        desired.copy(toward(target.pos));
      }else if(standFast&&distance2D(unit.pos,unit.home)>2.5&&targetDistance>definition.rangedRange){
        desired.copy(toward(unit.home));
      }
    }else if(target){
      return{desired:toward(target.pos),action:"charge",target:target};
    }else if(distance2D(unit.pos,unit.home)>2.5){
      desired.copy(toward(unit.home));
    }
    return result();
  }
  if(action==="hold"){
    if(unit.type==="spear"){
      var cavNear=target&&(target.type==="lancer"||target.type==="commander")&&targetDistance<18;
      if(!cavNear&&distance2D(unit.pos,unit.home)>1.6)desired.copy(toward(unit.home));
    }else if(target&&targetDistance<19)desired.copy(toward(target.pos));
    else if(distance2D(unit.pos,unit.home)>1.3)desired.copy(toward(unit.home));
  }else if(action==="flank"&&target){
    var sideDirection=unit.slot%2===0?1:-1;
    var orderedTarget=order&&order.target&&isFinite(order.target.x)
      ?new THREE.Vector3(order.target.x,0,order.target.z):target.pos.clone();
    var toTarget=orderedTarget.clone().sub(unit.pos).setY(0);
    var perpendicular=new THREE.Vector3(-toTarget.z,0,toTarget.x).normalize();
    var flankingPoint=orderedTarget.clone().addScaledVector(perpendicular,
      sideDirection*Math.min(24,Math.max(8,toTarget.length()*0.4)));
    if(targetDistance<20)desired.copy(toward(target.pos));
    else desired.copy(toward(flankingPoint));
  }else if(target){
    desired.copy(toward(target.pos));
  }else if(action==="line"||action==="skirmish"){
    if(distance2D(unit.pos,unit.home)>2)desired.copy(toward(unit.home));
  }
  return result();
}

/* ============ 战斗 ============ */
function markAttack(unit){
  unit.attackAnimT=0;
  unit.attackAnimDur=unit.type==="archer"||unit.type==="horsearcher"?0.6
    :clamp(unit.attackInterval*0.9,0.45,1.0);
}
function fireArrow(unit,target){
  if(!unit||!target||unit.dead||target.dead)return false;
  var definition=TYPES[unit.type];
  if(!beginArrowShot(unit,definition.arrowInterval))return false;
  markAttack(unit);
  unit.releaseT=0;/* 松弦时刻：拉弓动画在此之前完成，箭矢由此刻接管 */
  var aim=computeArrowAim(unit.pos,target,definition.projectileSpeed);
  var distance=aim.distance;
  var duration=aim.duration;
  var start=unit.pos.clone().add(new THREE.Vector3(0.2,unit.visual.mounted?2.3:1.45,0));
  /* 落点为预判位置加瞄准误差，箭矢飞抵地面；途中撞上谁（目标或旁人）就命中谁 */
  var end=new THREE.Vector3(aim.x,0.1,aim.z);
  var shotStats=game.combatStats[unit.side];
  if(shotStats)shotStats.shots++;
  recordReviewArrowShot(unit,target);
  var arrow=makeArrowMesh();
  arrow.position.copy(start);
  projectileLayer.add(arrow);
  game.projectiles.push({
    object:arrow,start:start,end:end,previous:start.clone(),
    target:target,source:unit,elapsed:0,duration:duration,
    damage:definition.arrowDamage,arc:Math.min(6.2,distance*0.065)
  });
  return true;
}
function resolveAttack(attacker,defender,damage,kind){
  if(!defender||defender.dead)return null;
  kind=kind||"melee";
  var arcDot=attacker?arcDotTo(defender,attacker.pos):1;
  var result=rollCombatDamage(defender,damage,{kind:kind,arcDot:arcDot});
  if(result.blocked){
    defender.blockT=0;defender.sparkT=0;defender.sinceBlockT=0;
    var dStats=game.combatStats[defender.side];
    if(dStats)dStats.blocks++;
    if(result.guardBreak){
      defender.pendingAttack=null;
      if(dStats)dStats.guardBreaks++;
      if(game.elapsed-(game.lastGuardBreakLog[defender.side]||-99)>8){
        game.lastGuardBreakLog[defender.side]=game.elapsed;
        addLog((defender.side==="player"?"玄甲":"赤烬")
          +(defender.type==="commander"?"主帅":TYPES[defender.type].name)
          +"格挡被击溃，门户大开。",defender.side==="player"?"enemy":"player");
      }
    }
    recordReviewAttack(attacker,defender,damage,kind,result,0,[]);
    return result;
  }
  if((result.arc==="side"||result.arc==="rear")&&attacker){
    var aStats=game.combatStats[attacker.side];
    if(aStats)aStats.flankHits++;
  }
  var appliedDamage=result.damage;
  var guardAllocations=[];
  result.guardCount=0;result.guardRedirected=0;
  if(defender.type==="commander"&&appliedDamage>0){
    var guards=commanderGuards(defender);
    if(guards.length){
      /* 亲卫护主：一半伤害由 14 米内友军均摊，孤军主帅则全额承受 */
      var redirected=appliedDamage*COMMANDER_GUARD.share;
      var perGuard=redirected/guards.length;
      appliedDamage-=redirected;
      result.guardCount=guards.length;
      result.guardRedirected=redirected;
      defender.guardPulseT=0;
      var gStats=game.combatStats[defender.side];
      if(gStats){gStats.guardRedirects++;gStats.guardDamage+=redirected;}
      guardAllocations=guards.map(function(guard){
        return{type:guard.type,amount:perGuard};
      });
      guards.forEach(function(guard){
        guard.hp-=perGuard;
        guard.hitFlashT=0;guard.sparkT=0;
        if(guard.hp<=0)killUnit(guard,attacker);
      });
      if(game.elapsed-(game.lastGuardLog[defender.side]||-99)>12){
        game.lastGuardLog[defender.side]=game.elapsed;
        addLog("亲卫护主，"+guards.length+" 名友军为主帅分担伤害。",defender.side);
      }
    }
  }
  recordReviewAttack(attacker,defender,damage,kind,result,appliedDamage,guardAllocations);
  defender.hp-=appliedDamage;
  defender.hitFlashT=0;
  if(attacker&&attacker.type==="commander"&&kind==="melee"
    &&attacker.speedCurrent>4.5&&!defender.dead){
    var kdx=defender.pos.x-attacker.pos.x,kdz=defender.pos.z-attacker.pos.z;
    var klen=Math.hypot(kdx,kdz)||1;
    defender.knockback.x+=kdx/klen*1.7;defender.knockback.z+=kdz/klen*1.7;
    defender.staggerT=Math.max(defender.staggerT||0,0.3);
  }
  if(defender.hp<=0)killUnit(defender,attacker);
  return result;
}
function applyRawDamage(defender,damage,attacker){
  if(!defender||defender.dead||!isFinite(damage)||damage<=0)return;
  recordReviewRawDamage(defender,damage,attacker);
  defender.hp-=damage;
  defender.hitFlashT=0;
  if(defender.hp<=0)killUnit(defender,attacker);
}
function unitFormationQuality(unit){
  if(!unit.formationTarget)return 1;
  var d=Math.hypot(unit.pos.x-unit.formationTarget.x,unit.pos.z-unit.formationTarget.z);
  return clamp(1-d/12,0,1);
}
function processChargeImpact(unit,target,spatialHash){
  if(!unit||!target||target.dead||unit.chargePhase!=="impact")return;
  var toAttacker=new THREE.Vector3(unit.pos.x-target.pos.x,0,unit.pos.z-target.pos.z).normalize();
  var targetFrontal=target.facing.dot(toAttacker)>0.45;
  var braced=isBracedSpear(target,unit.pos);
  var result=evaluateChargeImpact(unit,target,{
    targetFormationQuality:unitFormationQuality(target),targetFrontal:targetFrontal,braced:braced
  });
  if(result.allowed){
    markAttack(unit);
    resolveAttack(unit,target,result.damage,"charge");
    if(result.counterDamage>0)applyRawDamage(unit,result.counterDamage,target);
    recordReviewChargeImpact(unit,target,result,braced);
    var dirX=target.pos.x-unit.pos.x,dirZ=target.pos.z-unit.pos.z;
    var dirLen=Math.hypot(dirX,dirZ)||1;dirX/=dirLen;dirZ/=dirLen;
    if(braced){
      unit.knockback.x-=dirX*2.4;unit.knockback.z-=dirZ*2.4;
      unit.staggerT=Math.max(unit.staggerT||0,0.6);
      var bStats=game.combatStats[target.side];
      if(bStats)bStats.braces++;
      addLog((target.side==="player"?"玄甲":"赤烬")+"长枪拒马，枪骑冲锋被钉在枪尖前。",target.side);
    }else{
      if(!target.dead){
        var kb=(1.5+result.momentum*3.2)
          *(target.group==="cavalry"||target.type==="commander"?0.45:1);
        target.knockback.x+=dirX*kb;target.knockback.z+=dirZ*kb;
        target.staggerT=Math.max(target.staggerT||0,0.35+result.momentum*0.35);
        target.pendingAttack=null;
      }
      spatialHash.queryCircle(target.pos.x,target.pos.z,1.8).forEach(function(secondary){
        if(secondary.id===target.id||secondary.side===unit.side||secondary.dead)return;
        resolveAttack(unit,secondary,result.damage*0.24,"charge");
        if(!secondary.dead&&secondary.group!=="cavalry"){
          var sx=secondary.pos.x-unit.pos.x,sz=secondary.pos.z-unit.pos.z;
          var slen=Math.hypot(sx,sz)||1;
          secondary.knockback.x+=sx/slen*1.6;secondary.knockback.z+=sz/slen*1.6;
          secondary.staggerT=Math.max(secondary.staggerT||0,0.3);
        }
      });
      addLog((unit.side==="player"?"玄甲":"赤烬")+"枪骑兵"+(result.blocked?"撞上枪阵受阻":"完成有效冲击")+"。",unit.side);
    }
  }
  completeChargeImpact(unit);
  if(braced&&result.allowed){
    unit.chargePhaseTime=2.2;/* 撞枪阵后恢复更久 */
    unit.velocity.multiplyScalar(0.12);/* 被拒马钉停 */
    unit.passThroughT=0;
  }else{
    /* 穿阵而过：保留大半动量继续前冲约一秒再回头重整，
       而不是撞停在人群里原地转圈（停下的骑兵正是弓兵的活靶） */
    unit.velocity.multiplyScalar(0.62);
    if(unit.velocity.length()<3.4)
      unit.velocity.copy(unit.facing).multiplyScalar(3.4);
    unit.passThroughT=1.0;
    unit.targetTimer=0;/* 穿阵后重新索敌 */
  }
}
function killUnit(unit,killer){
  if(unit.dead)return;
  unit.dead=true;
  unit.deathT=0;
  unit.speedCurrent=0;
  if(unit.visual.selectionRing)unit.visual.selectionRing.visible=false;
  unit.visual.hpSprite.visible=false;
  if(game.selection.indexOf(unit.id)>=0){
    setSelection(game.selection.filter(function(id){return id!==unit.id;}),"replace");
  }
  game.casualties[unit.side]++;
  recordReviewKill(unit,killer);
  if(unit.type==="commander"){
    addLog((unit.side==="player"?"谢无咎":"赤烬主帅")+"落马。",unit.side==="player"?"enemy":"player");
  }else if(killer&&killer.type==="commander"){
    addLog((unit.side==="player"?"玄甲":"赤烬")+TYPES[unit.type].name+"被主帅斩落。",killer.side);
  }
}
function turnTowardUnit(unit,point,maxStep){
  var dx=point.x-unit.pos.x,dz=point.z-unit.pos.z;
  if(Math.hypot(dx,dz)<0.0001)return;
  var current=Math.atan2(unit.facing.x,unit.facing.z);
  var desired=Math.atan2(dx,dz);
  var diff=desired-current;
  while(diff>Math.PI)diff-=Math.PI*2;
  while(diff<-Math.PI)diff+=Math.PI*2;
  var next=current+clamp(diff,-maxStep,maxStep);
  unit.facing.set(Math.sin(next),0,Math.cos(next));
}
function updateUnitCombat(unit,target,distance,dt){
  if(unit.dead)return;
  unit.attackTimer=Math.max(0,unit.attackTimer-dt);
  unit.chargeCooldown=Math.max(0,(unit.chargeCooldown||0)-dt);
  if(unit.pendingAttack){
    var pendingTarget=game.units.find(function(c){return c.id===unit.pendingAttack.targetId;});
    if(!pendingTarget||pendingTarget.dead){
      unit.pendingAttack=null;
    }else{
      unit.pendingAttack.remaining-=dt;
      if(unit.pendingAttack.remaining<=0){
        var currentDistance=distance2D(unit.pos,pendingTarget.pos);
        var result=resolvePreparedAttack(unit.pendingAttack,unit,pendingTarget,currentDistance);
        if(result.hit)resolveAttack(unit,pendingTarget,result.damage,"melee");
        else if(result.whiff){
          var wStats=game.combatStats[unit.side];
          if(wStats)wStats.whiffs++;
        }
        unit.pendingAttack=null;
      }
    }
  }
  if(!target||target.dead)return;
  if(unit.type!=="commander"&&distance<Math.max(6,unit.meleeRange*2.2)
    &&!(TYPES[unit.type]&&TYPES[unit.type].rangedRange&&unit.ammo>0&&distance>unit.meleeRange*1.4)){
    turnTowardUnit(unit,target.pos,(unit.group==="cavalry"?1.3:1.7)*dt);
  }
  var definition=TYPES[unit.type];
  var currentOrder=orderFor(unit);
  var canShoot=definition&&definition.rangedRange&&unit.ammo>0;
  var fireWhileMoving=!currentOrder||
    ["move","advance","retreat","regroup","stopPursuit"].indexOf(currentOrder.action)<0;
  if(currentOrder&&currentOrder.action==="ceasefire")return;
  if(canShoot&&distance<=definition.rangedRange&&(fireWhileMoving||distance<12)
    &&canShootAtAngle(unit,target)&&unit.attackTimer<=0&&!unit.pendingAttack
    &&(!currentOrder||currentOrder.action!=="volley"||volleyShotDue(unit,currentOrder,game.elapsed))){
    fireArrow(unit,target);
    return;
  }
  if(unit.attackTimer<=0&&!unit.pendingAttack&&(unit.staggerT||0)<=0){
    var attack=createPreparedAttack(unit,target,distance,unitFormationQuality(unit));
    if(!attack)return;
    unit.pendingAttack=attack;
    unit.attackTimer=unit.attackInterval;
    markAttack(unit);
  }
}
function updateUnits(dt){
  var active=game.units.filter(function(u){return !u.dead;});
  var spatialHash=new SpatialHash(2.4).rebuild(active);
  var nearestAcross=Infinity;
  for(var ai=0;ai<active.length;ai++){
    var unit=active[ai];
    if(unit.dead)continue;
    unit.stillTime=unit.speedCurrent<0.9?(unit.stillTime||0)+dt:0;
    unit.guardPulseT=(unit.guardPulseT==null?99:unit.guardPulseT)+dt;
    unit.sinceBlockT=(unit.sinceBlockT==null?99:unit.sinceBlockT)+dt;
    unit.guardBrokenT=Math.max(0,(unit.guardBrokenT||0)-dt);
    unit.staggerT=Math.max(0,(unit.staggerT||0)-dt);
    if(unit.guardBrokenT<=0&&unit.sinceBlockT>1.6)
      unit.blockStamina=Math.min(100,(unit.blockStamina==null?100:unit.blockStamina)+11*dt);
    if(unit.knockback&&(Math.abs(unit.knockback.x)>0.01||Math.abs(unit.knockback.z)>0.01)){
      unit.pos.x+=unit.knockback.x*dt;unit.pos.z+=unit.knockback.z*dt;
      var kbDecay=Math.max(0,1-dt*6);
      unit.knockback.x*=kbDecay;unit.knockback.z*=kbDecay;
    }
    unit.targetTimer-=dt;
    var targetRefreshed=false;
    if(unit.targetTimer<=0||!unit.target||unit.target.dead){
      unit.target=spatialHash.nearest(unit.pos.x,unit.pos.z,
        unit.type==="commander"?34:118,
        function(candidate){return !candidate.dead&&candidate.side!==unit.side;}).unit;
      unit.targetTimer=0.55+rng()*0.5;
      targetRefreshed=true;
    }
    var currentOrder=orderFor(unit);
    if(currentOrder&&currentOrder.target&&currentOrder.target.unitId!==undefined&&currentOrder.target.unitId!==null){
      var orderedTarget=game.units.find(function(c){
        return c.id===currentOrder.target.unitId&&!c.dead&&c.side!==unit.side;
      });
      if(orderedTarget)unit.target=orderedTarget;
    }
    if(currentOrder&&targetRefreshed
      &&(currentOrder.target==null||currentOrder.target.unitId===undefined||currentOrder.target.unitId===null)
      &&["volley","focus","prioritize"].indexOf(currentOrder.action)>=0){
      var priority=(currentOrder.target&&(currentOrder.target.priority||currentOrder.target.type))||"nearest";
      var rangedDef=TYPES[unit.type];
      var area=currentOrder.target&&isFinite(currentOrder.target.x)?currentOrder.target:null;
      var candidates=area
        ?spatialHash.queryCircle(area.x,area.z,currentOrder.target.radius||18)
        :spatialHash.queryCircle(unit.pos.x,unit.pos.z,(rangedDef&&rangedDef.rangedRange)||118);
      unit.target=selectPriorityTarget(unit,candidates,priority,(rangedDef&&rangedDef.rangedRange)||118)||unit.target;
    }
    if(unit.quick&&unit.quick.targetMode&&!game.manualControl[unit.side].has(unit.id)
      &&(targetRefreshed||!unit.target||unit.target.dead)){
      var quickTarget=qPickTarget(unit);
      if(quickTarget)unit.target=quickTarget;
    }
    var targetInfo={unit:unit.target,distance:unit.target?distance2D(unit.pos,unit.target.pos):Infinity};
    if(TYPES[unit.type]&&TYPES[unit.type].rangedRange&&unit.target&&unit.speedCurrent<0.8){
      var aim=unit.target.pos.clone().sub(unit.pos).setY(0).normalize();
      unit.facing.lerp(aim,clamp(dt*6,0,1)).normalize();
    }
    if(unit.type!=="commander")nearestAcross=Math.min(nearestAcross,targetInfo.distance);
    if(unit.type==="lancer"){
      advanceChargeState(unit,{
        orderAction:(orderFor(unit)||{}).action||"hold",
        targetAlive:!!(unit.target&&!unit.target.dead),
        distanceToTarget:targetInfo.distance,
        speed:unit.speedCurrent
      },dt);
      if(unit.chargePhase==="impact"&&unit.target){
        processChargeImpact(unit,unit.target,spatialHash);
        if(unit.dead)continue;
      }
    }
    if(unit.type==="commander"){
      updateCommander(unit,dt);
    }else{
      var behavior=behaviorFor(unit,targetInfo);
      if(unit.type==="lancer"&&(unit.passThroughT||0)>0){
        /* 冲锋穿阵中：沿当前朝向继续前冲，不回头咬住原目标转圈 */
        unit.passThroughT-=dt;
        behavior={desired:unit.facing.clone(),action:"charge",target:unit.target};
        if(unit.passThroughT<=0)unit.targetTimer=0;
      }else if(unit.group==="cavalry"){
        /* 骑兵分离转向：速度越快个人空间越大，友军骑兵优先避让，
           冲锋时对敌军只轻微避让（靠动量撞开，而非绕行减速） */
        var sepX=0,sepZ=0;
        var charging=unit.chargePhase==="charging"||unit.chargePhase==="accelerating";
        var speedFactor=0.7+clamp((unit.speedCurrent||0)/6.65,0,1)*0.9;
        spatialHash.queryCircle(unit.pos.x,unit.pos.z,3.2).forEach(function(other){
          if(other.id===unit.id||other.dead)return;
          var odx=unit.pos.x-other.pos.x,odz=unit.pos.z-other.pos.z;
          var od=Math.hypot(odx,odz);
          var personal=other.side===unit.side
            ?(other.group==="cavalry"?2.3:1.7)
            :(charging?0.9:1.5);
          personal*=speedFactor;
          if(od>=personal)return;
          if(od<0.0001){odx=(unit.slot%2?1:-1);odz=0.3;od=Math.hypot(odx,odz);}
          var w=(1-od/personal)*(other.side===unit.side?1.5:0.7);
          sepX+=odx/od*w;sepZ+=odz/od*w;
        });
        if(sepX||sepZ){
          behavior.desired.x+=sepX;behavior.desired.z+=sepZ;
          var dLen=behavior.desired.length();
          if(dLen>1)behavior.desired.multiplyScalar(1/dLen);
        }
        /* 被堵检测：想动却动不了（撞团/绕圈）持续约一秒就换个目标并侧绕脱困，
           除非军令明确指定了集火目标 */
        var orderedUnitId=currentOrder&&currentOrder.target?currentOrder.target.unitId:null;
        if(unit.type==="lancer"&&unit.target&&!unit.target.dead
          &&targetInfo.distance>3.5&&(unit.speedCurrent||0)<1.3
          &&behavior.desired.lengthSq()>0.01&&orderedUnitId==null){
          unit.stuckT=(unit.stuckT||0)+dt;
          if(unit.stuckT>1.1){
            unit.stuckT=0;
            var blockedId=unit.target.id;
            var fresh=spatialHash.nearest(unit.pos.x,unit.pos.z,118,function(candidate){
              return !candidate.dead&&candidate.side!==unit.side&&candidate.id!==blockedId;
            }).unit;
            if(fresh){unit.target=fresh;unit.targetTimer=1.6;}
            unit.avoidT=0.8;
            unit.avoidSide=unit.slot%2===0?1:-1;
          }
        }else{
          unit.stuckT=Math.max(0,(unit.stuckT||0)-dt*2);
        }
        if((unit.avoidT||0)>0){
          unit.avoidT-=dt;
          var baseDir=behavior.desired.lengthSq()>0.01
            ?behavior.desired.clone().normalize():unit.facing.clone();
          behavior.desired.x+=-baseDir.z*(unit.avoidSide||1)*0.9;
          behavior.desired.z+=baseDir.x*(unit.avoidSide||1)*0.9;
          var aLen=behavior.desired.length();
          if(aLen>1)behavior.desired.multiplyScalar(1/aLen);
        }
      }
      var pace=unit.chargePhase==="charging"?1.08
        :["charge","flank","advance","attackMove","retreat"].indexOf(behavior.action)>=0
          ||(behavior.action==="skirmish"&&unit.group==="cavalry")?1:0.72;/* 骑兵游斗全速机动 */
      moveUnitByDirection(unit,behavior.desired,dt,pace);
    }
    unit.pos.x=clamp(unit.pos.x,-86,86);
    unit.pos.z=clamp(unit.pos.z,-86,86);
    updateUnitCombat(unit,unit.target,targetInfo.distance,dt);
    applyQuickFacing(unit,dt);
    if(unit.type==="commander"&&targetInfo.unit&&!targetInfo.unit.dead&&unit.speedCurrent<1.2){
      var face=targetInfo.unit.pos.clone().sub(unit.pos).setY(0).normalize();
      unit.facing.lerp(face,clamp(dt*5,0,1)).normalize();
    }
  }
  var collision=computeCollisionCorrections(active);
  applyCollisionCorrections(active,collision,clamp(dt*3.2,0.07,0.18));
  game.formationQuality.player=calculateFormationQuality(
    active.filter(function(u){return u.side==="player"&&u.type!=="commander";}));
  game.formationQuality.enemy=calculateFormationQuality(
    active.filter(function(u){return u.side==="enemy"&&u.type!=="commander";}));
  game.nearestEnemyDistance=nearestAcross;
}
function updateProjectiles(dt){
  for(var i=game.projectiles.length-1;i>=0;i--){
    var projectile=game.projectiles[i];
    projectile.elapsed+=dt;
    var t=clamp(projectile.elapsed/projectile.duration,0,1);
    var position=arrowPointAt(projectile.start,projectile.end,projectile.arc,t);
    var previous=projectile.previous;
    projectile.object.position.set(position.x,position.y,position.z);
    var dir=new THREE.Vector3(position.x-previous.x,position.y-previous.y,position.z-previous.z);
    if(dir.lengthSq()>0.000001){
      projectile.object.lookAt(position.x+dir.x,position.y+dir.y,position.z+dir.z);
    }
    var collision=findArrowCollision(previous,position,game.units,projectile.source.side);
    if(collision){
      var hitStats=game.combatStats[projectile.source.side];
      if(hitStats)hitStats.hits++;
      recordReviewArrowResult(projectile,collision.unit);
      resolveAttack(projectile.source,collision.unit,projectile.damage,"arrow");
      projectileLayer.remove(projectile.object);
      game.projectiles.splice(i,1);
      continue;
    }
    if(t>=1){
      /* 脱靶：箭矢插进雪地，停留数秒后消失 */
      var missStats=game.combatStats[projectile.source.side];
      if(missStats)missStats.misses++;
      recordReviewArrowResult(projectile,null);
      projectile.object.position.set(projectile.end.x,0.1,projectile.end.z);
      game.stuckArrows.push({object:projectile.object,ttl:2.8});
      game.projectiles.splice(i,1);
      continue;
    }
    projectile.previous=position;
  }
  for(var si=game.stuckArrows.length-1;si>=0;si--){
    game.stuckArrows[si].ttl-=dt;
    if(game.stuckArrows[si].ttl<=0){
      projectileLayer.remove(game.stuckArrows[si].object);
      game.stuckArrows.splice(si,1);
    }
  }
}
function checkBattleEnd(){
  if(game.phase!=="battle"||game.resultShown)return;
  var playerCommander=game.commanders.player,enemyCommander=game.commanders.enemy;
  var playerAlive=combatants("player").length,enemyAlive=combatants("enemy").length;
  if(playerCommander.dead&&enemyCommander.dead)endBattle("draw","两军主帅同归于尽，残部各自收兵。");
  else if(playerCommander.dead)endBattle("defeat","谢无咎落马，玄甲军失去中军号令。");
  else if(enemyCommander.dead)endBattle("victory","赤烬主帅落马，敌阵随即溃散。");
  else if(enemyAlive===0)endBattle("victory","赤烬军阵已空，战场只剩风雪与残旗。");
  else if(playerAlive===0)endBattle("defeat","玄甲军士卒尽没，主帅已无力再战。");
  else if(game.elapsed>240){
    var playerStrength=combatants("player").reduce(function(s,u){return s+u.hp;},0);
    var enemyStrength=combatants("enemy").reduce(function(s,u){return s+u.hp;},0);
    if(Math.abs(playerStrength-enemyStrength)<80)endBattle("draw","两军鏖战至暮，均无力再进。");
    else if(playerStrength>enemyStrength)endBattle("victory","赤烬军先退，玄甲军守住战场。");
    else endBattle("defeat","玄甲军伤亡过重，被迫后撤。");
  }
}
function updateBattle(dt){
  game.elapsed+=dt;
  game.tick++;
  game.inSimulationTick=true;
  if(game.replayActive){
    applyReplayInTickEvents();
  }else{
    sampleReviewManualInput();
    updateAI(dt);
    updateAgents(dt);
  }
  updateUnits(dt);
  updateProjectiles(dt);
  sampleReviewHp(false);
  if(game.orderFlashTimer>0){
    game.orderFlashTimer-=dt;
    if(game.orderFlashTimer<=0)$("order-flash").classList.remove("show");
  }
  checkBattleEnd();
  game.inSimulationTick=false;
}
function updateHud(force){
  if(game.phase!=="battle"&&game.phase!=="result")return;
  if(!force&&performance.now()-game.lastUiTick<180)return;
  game.lastUiTick=performance.now();
  $("player-count").textContent=liveUnits("player").length;
  $("enemy-count").textContent=liveUnits("enemy").length;
  $("player-casualties").textContent=game.casualties.player?"折损 "+game.casualties.player:"";
  $("enemy-casualties").textContent=game.casualties.enemy?"折损 "+game.casualties.enemy:"";
  $("battle-clock").textContent=formatTime(game.elapsed);
  var playerHp=combatants("player").reduce(function(s,u){return s+Math.max(0,u.hp);},0);
  var enemyHp=combatants("enemy").reduce(function(s,u){return s+Math.max(0,u.hp);},0);
  $("player-strength").style.width=clamp((playerHp/Math.max(1,game.initialStrength.player))*100,0,100)+"%";
  $("enemy-strength").style.width=clamp((enemyHp/Math.max(1,game.initialStrength.enemy))*100,0,100)+"%";
  var commander=game.commanders.player;
  if(commander){
    $("commander-health").style.width=clamp(commander.hp/commander.maxHp,0,1)*100+"%";
    $("commander-hp-text").textContent=Math.max(0,Math.ceil(commander.hp))+" / "+commander.maxHp;
    var ownGuards=commanderGuards(commander).length;
    $("commander-mode-note").textContent=commander.dead?"主帅已落马"
      :ownGuards?"亲卫 "+ownGuards+" 人 · 分担一半伤害"
      :"无亲卫护主 · 孤军深入";
  }
  var enemy=game.commanders.enemy;
  if(enemy&&!enemy.dead){
    var distance=game.commanders.player&&game.commanders.player.dead?"中军已失"
      :Math.round(isFinite(game.nearestEnemyDistance)?game.nearestEnemyDistance:0)+" 米";
    var enemyGuards=commanderGuards(enemy).length;
    $("enemy-ai-note").textContent=(enemy.hp<enemy.maxHp*0.35
      ?"赤烬主帅负伤；最近接敌 "+distance+"。"
      :"接敌距离 "+distance+"。中军正在观察两翼。")
      +(enemyGuards?"敌主帅有 "+enemyGuards+" 名亲卫护主。":"敌主帅孤军，可猎。");
  }
  if(game.selection.length)updateSelectionUi();
}

/* ============ 角色动画（由模拟状态驱动） ============ */
function easeOut(t){return 1-Math.pow(1-t,3);}
function easeInOut(t){t=clamp(t,0,1);return t*t*(3-2*t);}
function approach(cur,target,maxDelta){
  if(cur<target)return Math.min(target,cur+maxDelta);
  return Math.max(target,cur-maxDelta);
}
/* 双骨 IK：肩/肘四元数直接瞄准目标手位，肘部朝 pole 方向弯曲。
   骨骼局部 -y 为肢体延伸方向，故局部 +y 指向关节来向。 */
function boneWorldQuat(from,to,ref){
  var y=from.clone().sub(to).normalize();
  var z=ref.clone().addScaledVector(y,-ref.dot(y));
  if(z.lengthSq()<0.0001)z.set(0,0,1).addScaledVector(y,-y.z);
  z.normalize();
  var x=new THREE.Vector3().crossVectors(y,z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x,y,z));
}
function setArmIK(arm,handWorld,poleWorld,refWorld,parentWorldQuat){
  var S=arm.shoulder.getWorldPosition(new THREE.Vector3());
  var toHand=handWorld.clone().sub(S);
  var dist=clamp(toHand.length(),0.12,0.655);
  var dir=toHand.normalize();
  var H=S.clone().addScaledVector(dir,dist);
  var L1=0.32,L2=0.35;
  var a=(L1*L1-L2*L2+dist*dist)/(2*dist);
  var h=Math.sqrt(Math.max(L1*L1-a*a,0));
  var pole=poleWorld.clone().addScaledVector(dir,-poleWorld.dot(dir));
  if(pole.lengthSq()<0.0001)pole.set(0,-1,0).addScaledVector(dir,dir.y);
  pole.normalize();
  var E=S.clone().addScaledVector(dir,a).addScaledVector(pole,h);
  var qShoulder=boneWorldQuat(S,E,refWorld);
  arm.shoulder.quaternion.copy(parentWorldQuat).invert().multiply(qShoulder);
  var qElbow=boneWorldQuat(E,H,refWorld);
  arm.elbow.quaternion.copy(qShoulder).invert().multiply(qElbow);
}
/*
 * 弓兵/弓骑兵真实射箭周期，与模拟射击时刻同步：
 * 模拟在 attackTimer 归零时生成箭矢，故提前 1.15 秒开始动作——
 * 取箭搭箭（弓低持）-> 举弓拉弦（弓臂伸直、弦拉至颊侧、躯干侧对目标、
 * 弓片弯曲、弓弦成 V、箭在弦上）-> 满弓瞄准 -> 松弦（弦回弹振动、
 * 箭矢接管飞行、拉弦手后随过耳、弓臂保持一拍再放下）。
 */
function animateArcher(unit,dt,time,moving,speed,swing){
  var visual=unit.visual,human=visual.human;
  unit.releaseT+=dt;
  var def=TYPES[unit.type];
  var target=unit.target&&!unit.target.dead?unit.target:null;
  var dist=target?distance2D(unit.pos,target.pos):Infinity;
  var dot=1,aimYawDesired=visual.aimYaw;
  if(target&&dist>0.001){
    var dx=(target.pos.x-unit.pos.x)/dist,dz=(target.pos.z-unit.pos.z)/dist;
    dot=unit.facing.x*dx+unit.facing.z*dz;
    var rootYaw=Math.atan2(unit.facing.x,unit.facing.z);
    var rel=Math.atan2(dx,dz)-rootYaw;
    while(rel>Math.PI)rel-=Math.PI*2;
    while(rel<-Math.PI)rel+=Math.PI*2;
    aimYawDesired=clamp(rel,visual.mounted?-1.15:-0.7,visual.mounted?1.15:0.7);
  }
  var order=orderFor(unit);
  var fireWhileMoving=!order||["move","advance","retreat","regroup","stopPursuit"].indexOf(order.action)<0;
  var willShoot=game.phase==="battle"&&!!target&&unit.ammo>0&&!unit.pendingAttack
    &&(!order||order.action!=="ceasefire")
    &&(fireWhileMoving||dist<12)
    &&dist<=def.rangedRange+16
    &&dot>=(visual.mounted?-1:-0.12);
  var tts=unit.attackTimer;
  var mode="idle",nockU=0;
  if(game.phase==="battle"&&unit.releaseT<0.55)mode="release";
  else if(willShoot&&tts<=1.15){
    if(tts>0.85){mode="nock";nockU=(1.15-tts)/0.3;}
    else if(tts>0.38)mode="draw";
    else mode="hold";
  }
  var engageTarget=mode==="idle"?0:1;
  var raiseTarget=0,drawTarget=0;
  if(mode==="nock")raiseTarget=0.12;
  else if(mode==="draw"){var du=easeInOut((0.85-tts)/0.47);raiseTarget=0.12+0.88*du;drawTarget=du;}
  else if(mode==="hold"){raiseTarget=1;drawTarget=1;}
  else if(mode==="release"){
    raiseTarget=unit.releaseT<0.18?1:Math.max(0.12,1-(unit.releaseT-0.18)*2.4);
    drawTarget=0;
  }
  visual.engageAmt=approach(visual.engageAmt,engageTarget,dt*4.5);
  visual.raiseAmt=approach(visual.raiseAmt,raiseTarget,dt*(raiseTarget>visual.raiseAmt?3.4:2.6));
  visual.drawAmt=approach(visual.drawAmt,drawTarget,dt*(mode==="release"?16:drawTarget>visual.drawAmt?3.4:5));
  visual.aimYaw=approach(visual.aimYaw,aimYawDesired,dt*5);
  var engage=visual.engageAmt,raise=visual.raiseAmt;
  var drawDisp=visual.drawAmt;
  if(mode==="hold")drawDisp-=0.008*Math.sin(time*29+unit.phase);
  if(mode==="release"&&unit.releaseT>0.05)
    drawDisp+=-0.045*Math.sin((unit.releaseT-0.05)*44)*Math.exp(-(unit.releaseT-0.05)*13);
  var pitch=clamp((dist-18)*0.0022,0,0.13);
  /* 躯干侧对目标、头转回瞄准；步弓兵双脚站成射手站姿 */
  var turnFactor=engage*(0.3+0.7*raise);
  if(visual.mounted){
    human.torso.rotation.y=clamp(visual.aimYaw*engage+0.85*turnFactor,-0.35,1.7);
  }else{
    human.hips.rotation.y=visual.aimYaw*engage+0.45*turnFactor;
    human.torso.rotation.y=0.4*turnFactor;
    var stance=raise*(speed<1.3?1:0.2);
    human.legL.hip.rotation.x=swing*(1-stance)-0.24*stance;
    human.legR.hip.rotation.x=-swing*(1-stance)+0.28*stance;
    human.legL.knee.rotation.x=human.legL.knee.rotation.x*(1-stance)+0.2*stance;
    human.legR.knee.rotation.x=human.legR.knee.rotation.x*(1-stance)+0.3*stance;
    human.root.position.y-=0.05*stance;
  }
  human.torso.rotation.x+=0.05*raise;
  human.head.rotation.y=-0.85*turnFactor+Math.sin(time*0.7+unit.phase)*0.06*(1-engage);
  human.head.rotation.x=-pitch*engage;
  /* 手位（瞄准空间：+z 朝目标，y 为人体局部高度） */
  var idleL=visual.mounted?new THREE.Vector3(-0.44,1.06,0.3):new THREE.Vector3(-0.46,0.98,0.1-swing*0.26);
  var idleR=visual.mounted?new THREE.Vector3(0.46,1.02,0.16):new THREE.Vector3(0.46,0.98,0.06+swing*0.26);
  var bowLow=new THREE.Vector3(-0.34,1.1,0.44);
  var bowUp=new THREE.Vector3(-0.1,1.5+pitch*0.35,0.88);
  var bowCycle=bowLow.clone().lerp(bowUp,easeInOut(raise));
  var bowHand=idleL.clone().lerp(bowCycle,engage);
  var axis=new THREE.Vector3(0,Math.sin(pitch),Math.cos(pitch));
  var nockAim=bowCycle.clone().addScaledVector(axis,BOW_TIP_Z-drawDisp*BOW_DRAW_LEN);
  nockAim.x+=0.02;
  var drawCycle;
  if(mode==="nock"){
    var quiver=new THREE.Vector3(0.3,1.62,-0.3);
    if(nockU<0.45)drawCycle=idleR.clone().lerp(quiver,easeInOut(nockU/0.45));
    else drawCycle=quiver.clone().lerp(nockAim,easeInOut((nockU-0.45)/0.55));
  }else if(mode==="release"){
    var anchor=bowUp.clone().addScaledVector(axis,BOW_TIP_Z-BOW_DRAW_LEN);anchor.x+=0.02;
    var follow=new THREE.Vector3(0.36,1.62,-0.36);
    if(unit.releaseT<0.18)drawCycle=anchor.clone().lerp(follow,easeOut(unit.releaseT/0.18));
    else drawCycle=follow.clone().lerp(idleR,clamp((unit.releaseT-0.18)/0.37,0,1));
  }else if(mode==="draw"||mode==="hold"){
    drawCycle=nockAim;
  }else drawCycle=idleR.clone();
  var drawHand=idleR.clone().lerp(drawCycle,engage);
  var nocked=mode==="draw"||mode==="hold"||(mode==="nock"&&nockU>0.55);
  setBowDraw(visual,drawDisp,nocked);
  /* 瞄准空间 -> 人体局部 -> 世界，IK 驱动双臂，拉弦手始终贴在弦上 */
  var yawApply=visual.aimYaw*engage;
  var cosY=Math.cos(yawApply),sinY=Math.sin(yawApply);
  function toWorld(p){
    var local=new THREE.Vector3(p.x*cosY+p.z*sinY,p.y,-p.x*sinY+p.z*cosY);
    return human.root.localToWorld(local);
  }
  visual.root.updateMatrixWorld(true);
  var rootYawNow=Math.atan2(unit.facing.x,unit.facing.z);
  var aimDirWorld=new THREE.Vector3(Math.sin(rootYawNow+yawApply),0,Math.cos(rootYawNow+yawApply));
  var humanQuat=human.root.getWorldQuaternion(new THREE.Quaternion());
  var poleL=new THREE.Vector3(-0.25,-1,-0.15).applyAxisAngle(_upAxis,yawApply).applyQuaternion(humanQuat);
  var poleR=new THREE.Vector3(0.65,-0.3,-0.8).applyAxisAngle(_upAxis,yawApply).applyQuaternion(humanQuat);
  var torsoQuat=human.torso.getWorldQuaternion(new THREE.Quaternion());
  setArmIK(human.armL,toWorld(bowHand),poleL,aimDirWorld,torsoQuat);
  setArmIK(human.armR,toWorld(drawHand),poleR,aimDirWorld,torsoQuat);
  /* 弓身朝向：待命时竖持，举弓时箭线对准目标（带仰角与微倾） */
  function bowQuat(dirYaw,bowPitch,cant){
    var dir=new THREE.Vector3(Math.sin(dirYaw),0,Math.cos(dirYaw));
    var z=dir.multiplyScalar(Math.cos(bowPitch));z.y=Math.sin(bowPitch);
    var x=new THREE.Vector3().crossVectors(_upAxis,z).normalize();
    var y=new THREE.Vector3().crossVectors(z,x);
    var q=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x,y,z));
    if(cant)q.premultiply(new THREE.Quaternion().setFromAxisAngle(z,cant));
    return q;
  }
  var qBow=bowQuat(rootYawNow,-0.1,0.16).slerp(bowQuat(rootYawNow+yawApply,pitch,-0.05),engage);
  var gripWorldQuat=torsoQuat.clone().multiply(human.armL.shoulder.quaternion).multiply(human.armL.elbow.quaternion);
  visual.bow.position.set(0,0,0);
  visual.bow.quaternion.copy(gripWorldQuat).invert().multiply(qBow);
}
function animateUnit(unit,dt,time){
  var visual=unit.visual,human=visual.human;
  visual.root.position.copy(unit.pos);
  visual.root.rotation.y=Math.atan2(unit.facing.x,unit.facing.z);
  /* 血条 */
  if(!unit.dead){
    var ratio=clamp(unit.hp/unit.maxHp,0,1);
    var showHp=ratio<0.999||game.selection.indexOf(unit.id)>=0;
    visual.hpSprite.visible=showHp;
    if(showHp){
      visual.hpSprite.scale.set(0.95*Math.max(0.12,ratio),0.15,1);
      visual.hpSprite.material.color.setHSL(ratio*0.33,0.75,0.45);
    }
  }
  if(unit.dead){
    unit.deathT+=dt;
    var fall=easeOut(clamp(unit.deathT/0.7,0,1));
    visual.hpSprite.visible=false;
    if(visual.guardRing)visual.guardRing.visible=false;
    if(visual.spark)visual.spark.visible=false;
    if(visual.selectionRing)visual.selectionRing.visible=false;
    if(visual.mounted){
      /* 骑兵阵亡：骑手落马倒在马侧，战马站立低头（设定图） */
      visual.horse.neck.rotation.x=fall*0.4;
      visual.horse.tail.rotation.z=Math.sin(time*1.4+unit.phase)*0.12;
      human.root.rotation.z=fall*1.52;
      human.root.position.y=visual.riderY-fall*(visual.riderY-0.1);
      human.root.position.x=fall*0.95;
      human.legL.hip.rotation.set(-0.5+fall*0.45,0,0.48-fall*0.38);
      human.legR.hip.rotation.set(-0.5+fall*0.5,0,-0.48+fall*0.38);
      human.legL.knee.rotation.x=0.9-fall*0.8;
      human.legR.knee.rotation.x=0.9-fall*0.75;
      human.armL.shoulder.rotation.z=0.35+fall*0.9;
      human.armR.shoulder.rotation.z=-0.3-fall*0.7;
    }else{
      human.root.rotation.x=-fall*1.52;
      human.root.position.y=fall*0.12;
      human.armL.shoulder.rotation.z=0.35+fall*1.0;
      human.armR.shoulder.rotation.z=-0.3-fall*0.9;
      human.legL.hip.rotation.x=fall*0.15;
      human.legR.hip.rotation.x=-fall*0.1;
    }
    if(visual.bowParts)setBowDraw(visual,0,false);/* 阵亡松弦，箭落弦弛，盾随身倒地 */
    visual.shadow.material.opacity=0.20-fall*0.08;
    return;
  }
  unit.attackAnimT+=dt;
  unit.blockT+=dt;
  unit.hitFlashT+=dt;
  var speed=unit.speedCurrent;
  var moving=speed>0.25;
  var runFactor=clamp(speed/3.4,0,1.9);
  unit.phase+=dt*(moving?speed*2.6:2.0);
  var phase=unit.phase;
  var swing=moving?Math.sin(phase)*0.62*Math.min(1,runFactor):0;
  var bob=moving?Math.abs(Math.sin(phase))*0.055*Math.min(1.4,runFactor):Math.sin(time*2+unit.phase)*0.012;
  var attackPhase=unit.attackAnimT<unit.attackAnimDur?unit.attackAnimT/unit.attackAnimDur:-1;
  var blocking=unit.blockT<0.32;

  if(visual.mounted){
    var horse=visual.horse;
    var gallop=moving?clamp(speed/6.5,0.25,1.15):0;
    var gp=phase*1.15;
    horse.body.position.y=1.14+(moving?Math.abs(Math.sin(gp))*0.09*gallop:Math.sin(time*1.6+unit.phase)*0.012);
    horse.body.rotation.x=moving?Math.sin(gp)*0.055*gallop:0;
    horse.legFL.hip.rotation.x=moving?Math.sin(gp)*0.85*gallop:0.03;
    horse.legFR.hip.rotation.x=moving?Math.sin(gp+0.35)*0.85*gallop:-0.03;
    horse.legBL.hip.rotation.x=moving?Math.sin(gp+Math.PI)*0.8*gallop:-0.03;
    horse.legBR.hip.rotation.x=moving?Math.sin(gp+Math.PI+0.35)*0.8*gallop:0.03;
    horse.legFL.knee.rotation.x=moving?Math.max(0,-Math.cos(gp))*0.9*gallop:0.02;
    horse.legFR.knee.rotation.x=moving?Math.max(0,-Math.cos(gp+0.35))*0.9*gallop:0.02;
    horse.legBL.knee.rotation.x=moving?Math.max(0,Math.cos(gp))*0.7*gallop:0.02;
    horse.legBR.knee.rotation.x=moving?Math.max(0,Math.cos(gp+0.35))*0.7*gallop:0.02;
    horse.neck.rotation.x=moving?Math.sin(gp+0.6)*0.09*gallop:Math.sin(time*1.3+unit.phase)*0.03;
    horse.tail.rotation.z=Math.sin(time*2.2+unit.phase)*0.22+(moving?Math.sin(gp)*0.15:0);
    human.root.position.y=visual.riderY+bob*0.8;
    human.torso.rotation.x=moving?(unit.type==="commander"?0.22:0.12)*gallop+Math.sin(gp)*0.03:Math.sin(time*2+unit.phase)*0.015;
    human.torso.rotation.y=0;
  }else{
    human.root.position.y=bob;
    human.legL.hip.rotation.x=swing;
    human.legR.hip.rotation.x=-swing;
    human.legL.knee.rotation.x=moving?Math.max(0,-Math.cos(phase))*0.85*Math.min(1,runFactor):0.03;
    human.legR.knee.rotation.x=moving?Math.max(0,Math.cos(phase))*0.85*Math.min(1,runFactor):0.03;
    human.torso.rotation.x=moving?0.07*Math.min(1,runFactor):Math.sin(time*2+unit.phase)*0.015;
    human.torso.rotation.y=moving?Math.sin(phase)*0.10:0;
    human.hips.rotation.z=moving?Math.sin(phase)*0.045:0;
  }
  human.head.rotation.y=Math.sin(time*0.7+unit.phase)*0.06;
  human.head.rotation.x=0;

  /* 手臂基础姿势（按兵种） */
  var armL=human.armL,armR=human.armR;
  var walkSwingL=visual.mounted?0:-swing*0.75;
  var walkSwingR=visual.mounted?0:swing*0.75;
  if(unit.type==="sword"||unit.type==="commander"){
    if(unit.type==="commander"){
      /* 主帅左手执缰前伸 */
      armL.shoulder.rotation.set(-0.7,0,0.3);
      armL.elbow.rotation.x=-0.5;
    }else{
      armL.shoulder.rotation.set(-0.55+walkSwingL*0.4,0,0.35);
      armL.elbow.rotation.x=-0.75;
    }
    armR.shoulder.rotation.set(-0.25+walkSwingR,0,-0.28);
    armR.elbow.rotation.x=-0.55;
    var swordPitch=1.25;
    if(unit.type==="commander"&&attackPhase<0){
      if(unit.side==="player"&&game.orderFlashTimer>0.2){
        /* 举剑发令（设定图，骑马版） */
        armR.shoulder.rotation.set(-2.85,0,-0.35);
        armR.elbow.rotation.x=-0.15;
        swordPitch=2.95;
        human.torso.rotation.x-=0.06;
      }else if(moving&&speed>3.6){
        /* 主帅冲锋：剑锋前指 */
        armR.shoulder.rotation.set(-1.3,0,-0.2);
        armR.elbow.rotation.x=-0.12;
        swordPitch=2.72;
      }
    }
    if(visual.weapon)visual.weapon.rotation.x+=(swordPitch-visual.weapon.rotation.x)*Math.min(1,dt*7);
    if(attackPhase>=0){
      var slash=attackPhase<0.45?attackPhase/0.45:(attackPhase-0.45)/0.55;
      var raise=attackPhase<0.45?easeOut(slash):1-easeOut(slash);
      var chop=attackPhase<0.45?0:easeOut(slash);
      armR.shoulder.rotation.x=-0.25-raise*2.0+chop*2.5;
      armR.shoulder.rotation.z=-0.28-raise*0.35+chop*0.5;
      armR.elbow.rotation.x=-0.55-raise*0.5+chop*0.35;
      human.torso.rotation.y+=(-raise*0.4+chop*0.55);
      human.torso.rotation.x+=chop*0.22;
    }
  }else if(unit.type==="spear"){
    var bracing=!moving&&(unit.stillTime||0)>0.6&&unit.target&&!unit.target.dead&&
      (unit.target.type==="lancer"||unit.target.type==="horsearcher"||unit.target.type==="commander")&&
      unit.pos.distanceTo(unit.target.pos)<16;
    if(attackPhase>=0){
      /* 突刺：左盾护住身前，右臂驱枪越过盾缘刺出 */
      var thrust=attackPhase<0.45?easeOut(attackPhase/0.45):1-easeOut((attackPhase-0.45)/0.55);
      armR.shoulder.rotation.set(-1.12-thrust*0.25,0,-0.12);
      armR.elbow.rotation.set(-0.3+thrust*0.22,0,0);
      armL.shoulder.rotation.set(-0.78,0,0.2);
      armL.elbow.rotation.set(-0.72,0,0);
      if(visual.weapon){
        visual.weapon.rotation.x+=(2.85-visual.weapon.rotation.x)*Math.min(1,dt*14);
        visual.weapon.position.set(-0.06,0,0.05+thrust*0.8);
      }
      human.torso.rotation.x+=thrust*0.3;
      human.torso.rotation.y+=-thrust*0.22;
    }else if(bracing){
      /* 拒马：盾顶在身前，枪尾撑地、枪身越盾斜指来骑，沉身备击 */
      armR.shoulder.rotation.set(-0.55,0,-0.15);
      armR.elbow.rotation.set(-0.5,0,0);
      armL.shoulder.rotation.set(-0.88,0,0.16);
      armL.elbow.rotation.set(-0.58,0,0);
      if(visual.weapon){
        visual.weapon.rotation.x+=(1.9-visual.weapon.rotation.x)*Math.min(1,dt*6);
        visual.weapon.position.set(-0.04,0,0.05);
      }
      human.torso.rotation.x+=0.18;
      human.root.position.y-=0.09;
    }else if(moving){
      /* 行进：盾举在身前，枪身斜向前 */
      armR.shoulder.rotation.set(-0.7,0,-0.18);
      armR.elbow.rotation.set(-0.5,0,0);
      armL.shoulder.rotation.set(-0.66,0,0.26);
      armL.elbow.rotation.set(-0.68,0,0);
      if(visual.weapon){
        visual.weapon.rotation.x+=(2.1-visual.weapon.rotation.x)*Math.min(1,dt*6);
        visual.weapon.position.set(0,0,0.05);
      }
    }else{
      /* 待命竖枪，盾垂在身侧 */
      armR.shoulder.rotation.set(-0.18,0,-0.1);
      armR.elbow.rotation.set(-0.28,0,0);
      armL.shoulder.rotation.set(-0.12,0,0.4);
      armL.elbow.rotation.set(-0.38,0,0);
      if(visual.weapon){
        visual.weapon.rotation.x+=(0.35-visual.weapon.rotation.x)*Math.min(1,dt*6);
        visual.weapon.position.set(0,0,0.05);
      }
    }
  }else if(unit.type==="archer"||unit.type==="horsearcher"){
    animateArcher(unit,dt,time,moving,speed,swing);
  }else if(unit.type==="lancer"){
    armL.shoulder.rotation.set(-0.55,0,0.38);
    armL.elbow.rotation.x=-0.8;
    var couching=unit.chargePhase==="charging"||unit.chargePhase==="accelerating"||unit.chargePhase==="impact";
    /* 待命竖枪 -> 冲锋端平，整臂插值 */
    visual.couchAmt+=((couching?1:0)-visual.couchAmt)*Math.min(1,dt*4.5);
    var ca=visual.couchAmt;
    armR.shoulder.rotation.set(-0.35-ca*0.8,0,-0.2);
    armR.elbow.rotation.x=-0.5+ca*0.35;
    if(visual.weapon)visual.weapon.rotation.x=0.85+ca*1.9;
    human.torso.rotation.x+=ca*0.14;
    if(attackPhase>=0){
      var lthrust=attackPhase<0.45?easeOut(attackPhase/0.45):1-easeOut((attackPhase-0.45)/0.55);
      if(visual.weapon)visual.weapon.position.z=0.12+lthrust*0.7;
      human.torso.rotation.x+=lthrust*0.2;
    }else if(visual.weapon)visual.weapon.position.z=0.12;
  }
  /* 举盾格挡：盾牌前顶、沉身 */
  if(visual.shield){
    var shieldBase=unit.type==="lancer"?0.82:unit.type==="spear"?0.85:1;
    var blockScale=blocking?1+Math.sin((unit.blockT/0.32)*Math.PI)*0.13:1;
    visual.shield.scale.setScalar(blockScale*shieldBase);
    if(blocking){
      armL.shoulder.rotation.x-=0.4;
      armL.elbow.rotation.x+=0.25;
      human.torso.rotation.x+=0.14;
      human.head.rotation.x=0.18;
    }
  }
  /* 破防环 / 格挡火花 / 破防垂盾 / 踉跄 */
  if(visual.guardRing){
    var guardBroken=(unit.guardBrokenT||0)>0;
    visual.guardRing.visible=guardBroken;
    if(guardBroken)visual.guardRing.scale.setScalar(
      (visual.mounted?1.55:1.15)*(1+Math.sin(time*10)*0.07));
  }
  if(visual.spark){
    unit.sparkT+=dt;
    var sparkOn=unit.sparkT<0.22;
    visual.spark.visible=sparkOn;
    if(sparkOn){
      var sparkU=unit.sparkT/0.22;
      visual.spark.scale.setScalar(0.45+sparkU*0.75);
      visual.spark.material.opacity=0.95*(1-sparkU);
    }
  }
  if((unit.guardBrokenT||0)>0&&visual.shield){
    armL.shoulder.rotation.x+=0.55;
    human.torso.rotation.x-=0.1;
  }
  /* 亲卫圈：无亲卫时淡显范围，有亲卫时亮起，刚分担过伤害则脉冲一圈 */
  if(visual.commanderAura){
    var guardCount=unit.dead?0:commanderGuards(unit).length;
    var pulse=unit.guardPulseT<0.45?Math.sin((unit.guardPulseT/0.45)*Math.PI):0;
    visual.commanderAura.visible=!unit.dead;
    visual.commanderAura.material.opacity=guardCount?0.3+pulse*0.45:0.08;
    visual.commanderAura.scale.setScalar(1+pulse*0.035);
  }
  if((unit.staggerT||0)>0){
    human.torso.rotation.x-=Math.min(0.3,unit.staggerT*0.35);
    human.head.rotation.x=-0.15;
  }
  /* 受击后仰 */
  if(unit.hitFlashT<0.18){
    var flinch=Math.sin((unit.hitFlashT/0.18)*Math.PI);
    human.torso.rotation.x-=flinch*0.16;
    human.head.rotation.x=-flinch*0.22;
  }
  /* 披风随速度飘扬 */
  if(visual.cape){
    var capeFlow=clamp(speed/7,0,1);
    visual.cape.rotation.x=0.22+capeFlow*0.85+Math.sin(time*6+unit.phase)*0.07*(0.3+capeFlow);
    visual.cape.rotation.z=Math.sin(time*3.4+unit.phase)*0.06*(0.4+capeFlow);
  }
  if(visual.banner){
    visual.banner.rotation.z=Math.sin(time*2.4+unit.phase)*0.07;
    if(visual.flag)visual.flag.rotation.y=0.45+Math.sin(time*5+unit.phase)*0.2*(0.4+clamp(speed/6,0,1));
  }
}
function updateVisuals(dt,time){
  for(var i=0;i<game.units.length;i++)animateUnit(game.units[i],dt,time);
}
function updateCamera(dt){
  var target;
  if(game.phase==="deploy"||game.phase==="result"){
    target=new THREE.Vector3(0,0,0);
  }else if(game.cameraMode==="free"){
    target=game.cameraFocus;
  }else if(game.cameraMode==="selection"){
    var center=selectionCenter();
    target=center?new THREE.Vector3(center.x,0,center.z):game.cameraFocus;
  }else{
    target=game.commanders.player&&!game.commanders.player.dead
      ?game.commanders.player.pos:new THREE.Vector3(0,0,0);
  }
  if(game.phase==="battle"&&game.cameraMode==="free"){
    cameraTarget.copy(game.cameraFocus);
  }else{
    cameraTarget.lerp(target,clamp(dt*(game.phase==="battle"?5.2:2.1),0,1));
  }
  var pose=cameraPose(cameraTarget,input.yaw,input.pitch,input.distance);
  camera.position.lerp(new THREE.Vector3(pose.position.x,pose.position.y,pose.position.z),clamp(dt*7,0,1));
  camera.lookAt(pose.target.x,pose.target.y,pose.target.z);
}
function resize(){
  var w=window.innerWidth,h=window.innerHeight;
  renderer.setSize(w,h,false);
  camera.aspect=w/h;
  camera.updateProjectionMatrix();
}

/* ============ 输入 ============ */
function bindEvents(){
  $("budget-input").addEventListener("change",function(event){
    game.budget=clamp(Math.round(Number(event.target.value)/100)*100||2000,800,5000);
    var remaining=game.budget-rosterCost(game.roster);
    if(remaining<0){
      TYPE_ORDER.slice().reverse().forEach(function(type){
        while(remaining<0&&game.roster[type]>0){
          game.roster[type]--;remaining+=TYPES[type].price;
        }
      });
    }
    generateEnemyArmy();
  });
  $("seed-input").addEventListener("change",function(event){
    var raw=String(event.target.value).trim();
    var value=Math.floor(Number(raw));
    if(raw===""||!isFinite(value)){
      event.target.value=game.seed;
      showToast("种子需为整数，已恢复为 "+game.seed);
      return;
    }
    var fair=isFairDuelSetup();
    setSeed(value,{regenerateEnemy:true});
    event.target.value=game.seed;
    showToast(fair
      ?"种子已设为 "+game.seed+"（公平阵容保持不变，只换骰子）"
      :"种子已设为 "+game.seed+"（敌阵已按该种子重排）");
  });
  $("seed-input").addEventListener("keydown",function(event){
    if(event.key==="Enter")event.target.blur();
  });
  $("seed-random").addEventListener("click",function(){
    var fair=isFairDuelSetup();
    setSeed(randomSeed(game.seed),{regenerateEnemy:true});
    showToast(fair
      ?"新种子 "+game.seed+"（公平阵容保持不变，只换骰子）"
      :"新种子 "+game.seed+"（敌阵已随种子重排）");
  });
  $("balanced-army").addEventListener("click",function(){setBalancedRoster();updateDeployment();});
  $("reroll-enemy").addEventListener("click",function(){
    game.seed=(game.seed+1)>>>0;
    generateEnemyArmy();
  });
  $("start-battle").addEventListener("click",startBattle);
  $("rematch").addEventListener("click",startBattle);
  $("rematch-new-seed").addEventListener("click",rematchWithNewSeed);
  $("return-deploy").addEventListener("click",returnToDeployment);
  $("brand-button").addEventListener("click",function(){
    if(game.phase==="result")returnToDeployment();
    else if(game.phase==="battle")showToast("先结束本场战斗");
  });
  $("help-button").addEventListener("click",function(){
    $("help-modal").hidden=false;
    if(game.phase==="battle")setPaused(true);
  });
  function closeHelp(){$("help-modal").hidden=true;}
  $("close-help").addEventListener("click",closeHelp);
  $("help-confirm").addEventListener("click",closeHelp);
  $("help-modal").addEventListener("click",function(event){
    if(event.target===$("help-modal"))closeHelp();
  });
  $("pause-button").addEventListener("click",function(){setPaused(!game.paused);});
  $("resume-button").addEventListener("click",function(){setPaused(false);});
  $("speed-switch").addEventListener("click",function(event){
    var button=event.target.closest("button[data-speed]");
    if(!button)return;
    game.speed=Number(button.dataset.speed)||1;
    $("speed-switch").querySelectorAll("button").forEach(function(b){
      b.classList.toggle("active",b===button);
    });
    $("replay-speed").value=String(game.speed);
  });
  ["agent-center-button","open-agent-center-deploy","open-agent-center-hud"].forEach(function(id){
    $(id).addEventListener("click",openAgentCenter);
  });
  $("close-agent-center").addEventListener("click",closeAgentCenter);
  $("agent-center").addEventListener("click",function(event){
    if(event.target===$("agent-center"))closeAgentCenter();
  });
  document.querySelectorAll("[data-controller-select]").forEach(function(select){
    select.addEventListener("change",function(){
      if(!setController(select.dataset.controllerSelect,select.value)){
        select.value=controllerValue(select.dataset.controllerSelect);
      }
    });
  });
  $("strategy-list").addEventListener("click",function(event){
    var removeButton=event.target.closest("button[data-remove-key]");
    if(removeButton){removeCustomStrategy(removeButton.dataset.removeKey);return;}
    var button=event.target.closest("button[data-assign-side]");
    if(!button)return;
    setController(button.dataset.assignSide,"strategy:"+button.dataset.assignKey);
  });
  $("strategy-upload").addEventListener("change",function(event){
    var files=Array.prototype.slice.call(event.target.files||[]);
    var status=$("upload-status");
    event.target.value="";
    if(!files.length)return;
    status.className="upload-status";
    status.textContent="正在加载 "+files.length+" 个策略文件 …";
    var lines=[],loaded=0;
    var chain=Promise.resolve();
    files.forEach(function(file){
      chain=chain.then(function(){
        return file.text().then(function(text){
          return loadCustomStrategyText(text,file.name);
        }).then(function(strategy){
          loaded++;
          lines.push("✓ "+file.name+" → "+strategy.displayName
            +"（id "+strategy.meta.id+" · v"+strategy.meta.version
            +" · 协议 V"+strategyProtocol(strategy)+"）"
            +(strategy.replacedExisting?"，已替换库中同 id+name 的旧条目":"，已加入策略库")
            +(strategy.persisted?"":"；本机保存失败，刷新后会丢失"));
        }).catch(function(error){
          lines.push("✗ "+file.name+" 加载失败："+String(error&&error.message||error));
        });
      });
    });
    chain.then(function(){
      status.className="upload-status"+(loaded?"":" error");
      status.textContent=lines.join("\n")
        +(loaded?"\n在上方下拉或策略库中派给蓝方/红方即可；两个自定义策略也可互相对打。":"\n页面与现有策略不受影响。");
      if(loaded)showToast("已加载 "+loaded+" 个自定义策略");
    });
  });
  $("camera-mode-switch").addEventListener("click",function(event){
    var button=event.target.closest("button[data-camera-mode]");
    if(button)setCameraMode(button.dataset.cameraMode);
  });
  document.querySelectorAll("[data-unit-command]").forEach(function(button){
    button.addEventListener("click",function(){startTargetCommand(button.dataset.unitCommand);});
  });
  document.querySelectorAll("[data-unit-formation]").forEach(function(button){
    button.addEventListener("click",function(){applySelectedFormation(button.dataset.unitFormation);});
  });
  $("priority-target-type").addEventListener("change",function(event){
    game.preferredTargetType=event.target.value;
  });
  $("intervention-toggle").addEventListener("click",function(){
    setIntervention(!game.playerIntervention);
  });
  $("save-selection-formation").addEventListener("click",function(){
    var slot=[1,2,3,4].find(function(c){return !(game.tempFormations[c]&&game.tempFormations[c].length);})||1;
    saveSelectedFormation(slot);
  });
  $("dissolve-selection-formation").addEventListener("click",dissolveSelectedFormation);
  document.querySelectorAll("[data-formation-slot]").forEach(function(button){
    button.addEventListener("click",function(event){
      var slot=Number(button.dataset.formationSlot);
      if(event.shiftKey)saveSelectedFormation(slot);
      else if(game.tempFormations[slot]&&game.tempFormations[slot].length)recallFormation(slot);
      else saveSelectedFormation(slot);
    });
  });
  document.querySelectorAll(".command-dock button").forEach(function(button){
    button.addEventListener("click",function(){handleCommand(button.dataset.intent);});
  });
  $("log-toggle").addEventListener("click",function(){
    var log=$("battle-log");
    log.classList.toggle("collapsed");
    $("log-toggle").textContent=log.classList.contains("collapsed")?"+":"—";
  });
  $("fair-duel-preset").addEventListener("click",applyFairDuelPreset);
  $("review-center-button").addEventListener("click",function(){openReviewCenter();});
  $("open-review-result").addEventListener("click",function(){
    openReviewCenter(game.reviewRecord?game.reviewRecord.id:null);
  });
  $("close-review-center").addEventListener("click",closeReviewCenter);
  $("review-center").addEventListener("click",function(event){
    if(event.target===$("review-center")){closeReviewCenter();return;}
    var seekButton=event.target.closest("[data-review-seek]");
    if(seekButton){
      var record=selectedReviewRecord();
      if(record)startReplay(record,Number(seekButton.dataset.reviewSeek)||0,false);
      return;
    }
    var filterButton=event.target.closest("[data-timeline-filter]");
    if(filterButton){
      reviewTimelineFilter=filterButton.dataset.timelineFilter;
      renderReview();
      return;
    }
    var actionButton=event.target.closest("[data-review-action]");
    if(!actionButton)return;
    var action=actionButton.dataset.reviewAction;
    var actionRecord=actionButton.dataset.reviewId
      ?game.reviewHistory.find(function(item){return item.id===actionButton.dataset.reviewId;})
      :selectedReviewRecord();
    if(action==="view"&&actionRecord){
      game.selectedReviewId=actionRecord.id;renderReview();
    }else if((action==="export"||action==="export-current")&&actionRecord){
      downloadReviewJson(actionRecord);
    }else if(action==="copy-current"&&actionRecord){
      copyReviewSummary(actionRecord);
    }else if(action==="replay"&&actionRecord){
      startReplay(actionRecord,0,true);
    }else if(action==="delete"&&actionRecord){
      game.reviewHistory=game.reviewHistory.filter(function(item){
        return item.id!==actionRecord.id;
      });
      if(game.reviewRecord&&game.reviewRecord.id===actionRecord.id){
        game.reviewRecord=null;
      }
      if(game.selectedReviewId===actionRecord.id){
        game.selectedReviewId=game.reviewHistory.length?game.reviewHistory[0].id:null;
      }
      persistReviewHistory();
      renderReview();
      showToast("战录已删除");
    }
  });
  $("replay-play").addEventListener("click",function(){
    if(!game.replayActive)return;
    if(game.replayEnded){
      restartReplaySimulation(game.replayRecord);
      game.paused=false;
    }else{
      game.paused=!game.paused;
    }
    $("pause-veil").hidden=true;
    updateReplayBar();
  });
  $("replay-speed").addEventListener("change",function(event){
    game.speed=Number(event.target.value)||1;
    $("speed-switch").querySelectorAll("button").forEach(function(button){
      button.classList.toggle("active",Number(button.dataset.speed)===game.speed);
    });
  });
  $("replay-scrub").addEventListener("input",function(event){
    var record=game.replayRecord;
    if(record)$("replay-time").textContent=formatTime(Number(event.target.value)||0)
      +" / "+formatTime(record.duration);
  });
  $("replay-scrub").addEventListener("change",function(event){
    seekReplay(Number(event.target.value)||0);
  });
  $("replay-exit").addEventListener("click",exitReplay);

  window.addEventListener("keydown",function(event){
    if(event.code==="Escape"&&!$("review-center").hidden){
      closeReviewCenter();return;
    }
    if(event.target instanceof HTMLInputElement||event.target instanceof HTMLSelectElement)return;
    input.keys.add(event.code);
    if(game.phase==="battle"&&!event.repeat){
      if(event.code==="KeyF")focusSelectedOrCommander();
      if(event.code==="Home")resetCameraView();
      if(/^Digit[1-4]$/.test(event.code)){
        var slot=Number(event.code.slice(-1));
        if(event.ctrlKey||event.metaKey){event.preventDefault();saveSelectedFormation(slot);}
        else if(recallFormation(slot))event.preventDefault();
        else handleCommand(String(slot));
      }else if(/^Digit[56]$/.test(event.code)){
        handleCommand(event.code.slice(-1));
      }
      if(event.code==="KeyP")setPaused(!game.paused);
      if(event.code==="Escape"){
        if(!$("agent-center").hidden)closeAgentCenter();
        else if(cancelTargetCommand()){}
        else if(game.selection.length)setSelection([],"replace");
        else if(!$("help-modal").hidden)closeHelp();
        else setPaused(!game.paused);
      }
    }
    if(game.phase==="deploy"&&event.code==="Enter"&&$("agent-center").hidden)startBattle();
    if(event.code==="Escape"&&!$("agent-center").hidden&&game.phase!=="battle")closeAgentCenter();
  });
  window.addEventListener("keyup",function(event){input.keys.delete(event.code);});
  window.addEventListener("blur",function(){input.keys.clear();});

  canvas.addEventListener("contextmenu",function(event){event.preventDefault();});
  canvas.addEventListener("pointerdown",function(event){
    if(event.pointerType==="touch"){
      document.body.classList.add("touch");
      input.touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if(input.touches.size===1){
        input.touchStart={x:event.clientX,y:event.clientY,time:performance.now()};
        input.touchMoved=false;
        input.lastX=event.clientX;input.lastY=event.clientY;
      }else if(input.touches.size===2){
        var pts=Array.from(input.touches.values());
        input.pinchDistance=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
      }
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    if(game.phase!=="battle")return;
    if(event.button===2){
      input.dragging=true;input.lastX=event.clientX;input.lastY=event.clientY;
      canvas.setPointerCapture(event.pointerId);
    }else if(event.button===1){
      input.middleDragging=true;input.lastX=event.clientX;input.lastY=event.clientY;
      game.cameraMode="free";
      game.cameraFocus.copy(cameraTarget);
      updateCameraModeUi();
      canvas.setPointerCapture(event.pointerId);
    }else if(event.button===0){
      input.selecting=true;
      input.selectionStart={x:event.clientX,y:event.clientY};
      input.selectionCurrent={x:event.clientX,y:event.clientY};
      canvas.setPointerCapture(event.pointerId);
    }
  });
  canvas.addEventListener("pointermove",function(event){
    if(event.pointerType==="touch"){
      if(!input.touches.has(event.pointerId))return;
      input.touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if(input.touches.size===2){
        var pts=Array.from(input.touches.values());
        var dist=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
        if(input.pinchDistance>0){
          input.distance=clamp(input.distance*(input.pinchDistance/dist),6,130);
        }
        input.pinchDistance=dist;
        input.touchMoved=true;
        return;
      }
      if(input.touches.size===1&&input.touchStart){
        var dx=event.clientX-input.lastX,dy=event.clientY-input.lastY;
        if(Math.hypot(event.clientX-input.touchStart.x,event.clientY-input.touchStart.y)>9){
          input.touchMoved=true;
          input.yaw-=dx*0.006;
          input.pitch=clamp(input.pitch+dy*0.005,0.1,1.08);
        }
        input.lastX=event.clientX;input.lastY=event.clientY;
      }
      return;
    }
    /* 记录鼠标指向的地面位置，骑兵包抄按所指一侧绕行 */
    input.pointerGround=groundPointAtScreen({x:event.clientX,y:event.clientY});
    if(input.dragging){
      var ddx=event.clientX-input.lastX,ddy=event.clientY-input.lastY;
      input.lastX=event.clientX;input.lastY=event.clientY;
      input.yaw-=ddx*0.005;
      input.pitch=clamp(input.pitch+ddy*0.004,0.1,1.08);
      return;
    }
    if(input.middleDragging){
      var mdx=event.clientX-input.lastX,mdy=event.clientY-input.lastY;
      input.lastX=event.clientX;input.lastY=event.clientY;
      var focus=panCameraFocus(cameraTarget,mdx,mdy,input.yaw,Math.max(0.025,input.distance/900));
      game.cameraFocus.set(clamp(focus.x,-90,90),0,clamp(focus.z,-90,90));
      cameraTarget.copy(game.cameraFocus);
      return;
    }
    if(input.selecting){
      input.selectionCurrent={x:event.clientX,y:event.clientY};
      var rect={
        left:Math.min(input.selectionStart.x,event.clientX),
        right:Math.max(input.selectionStart.x,event.clientX),
        top:Math.min(input.selectionStart.y,event.clientY),
        bottom:Math.max(input.selectionStart.y,event.clientY)
      };
      if(rect.right-rect.left>5||rect.bottom-rect.top>5){
        var box=$("selection-box");
        box.hidden=false;
        box.style.left=rect.left+"px";
        box.style.top=rect.top+"px";
        box.style.width=(rect.right-rect.left)+"px";
        box.style.height=(rect.bottom-rect.top)+"px";
      }
    }
  });
  function finishPointer(event){
    if(event.pointerType==="touch"){
      var wasTap=input.touches.size===1&&!input.touchMoved&&input.touchStart
        &&performance.now()-input.touchStart.time<450;
      input.touches.delete(event.pointerId);
      if(wasTap&&game.phase==="battle"){
        var rect=canvas.getBoundingClientRect();
        var localPoint={x:event.clientX-rect.left,y:event.clientY-rect.top};
        if(game.pendingCommand){
          resolveTargetCommand(localPoint);
        }else{
          var hit=pickUnitAtScreen(localPoint,"player",false);
          if(hit)setSelection([hit.id],"replace");
          else setSelection([],"replace");
        }
      }
      if(input.touches.size===0){input.touchStart=null;input.pinchDistance=0;}
      return;
    }
    if(event.button===0&&input.selecting&&input.selectionStart){
      var canvasRect=canvas.getBoundingClientRect();
      var start=input.selectionStart;
      var end={x:event.clientX,y:event.clientY};
      var width=Math.abs(end.x-start.x),height=Math.abs(end.y-start.y);
      var local={x:event.clientX-canvasRect.left,y:event.clientY-canvasRect.top};
      $("selection-box").hidden=true;
      if(game.pendingCommand&&width<6&&height<6){
        resolveTargetCommand(local);
      }else if(width>5||height>5){
        var left=Math.min(start.x,end.x)-canvasRect.left;
        var right=Math.max(start.x,end.x)-canvasRect.left;
        var top=Math.min(start.y,end.y)-canvasRect.top;
        var bottom=Math.max(start.y,end.y)-canvasRect.top;
        var ids=projectedUnits("player",false)
          .filter(function(p){return p.visible&&p.x>=left&&p.x<=right&&p.y>=top&&p.y<=bottom;})
          .map(function(p){return p.id;});
        setSelection(ids,event.shiftKey?"add":"replace");
      }else{
        var hitUnit=pickUnitAtScreen(local,"player",false);
        if(hitUnit)setSelection([hitUnit.id],event.shiftKey?"toggle":"replace");
        else if(!event.shiftKey&&!game.pendingCommand)setSelection([],"replace");
      }
    }
    input.selecting=false;input.selectionStart=null;input.selectionCurrent=null;
    input.dragging=false;input.middleDragging=false;
  }
  canvas.addEventListener("pointerup",finishPointer);
  canvas.addEventListener("pointercancel",function(event){
    input.touches.delete(event.pointerId);
    input.selecting=false;input.dragging=false;input.middleDragging=false;
    $("selection-box").hidden=true;
  });
  canvas.addEventListener("wheel",function(event){
    if(game.phase!=="battle")return;
    event.preventDefault();
    input.distance=clamp(input.distance+event.deltaY*0.012,6,130);
  },{passive:false});

  /* 触屏摇杆 */
  var joystick=$("joystick"),knob=$("joystick-knob");
  var joyActive=null;
  function joyMove(event){
    var rect=joystick.getBoundingClientRect();
    var cx=rect.left+rect.width/2,cy=rect.top+rect.height/2;
    var dx=event.clientX-cx,dy=event.clientY-cy;
    var len=Math.hypot(dx,dy),max=rect.width/2-8;
    if(len>max){dx=dx/len*max;dy=dy/len*max;}
    knob.style.transform="translate(calc(-50% + "+dx+"px),calc(-50% + "+dy+"px))";
    input.joyX=dx/max;input.joyY=dy/max;
  }
  joystick.addEventListener("pointerdown",function(event){
    joyActive=event.pointerId;
    joystick.setPointerCapture(event.pointerId);
    joyMove(event);
    event.preventDefault();
  });
  joystick.addEventListener("pointermove",function(event){
    if(joyActive===event.pointerId)joyMove(event);
  });
  function joyEnd(event){
    if(joyActive!==event.pointerId)return;
    joyActive=null;input.joyX=0;input.joyY=0;
    knob.style.transform="translate(-50%,-50%)";
  }
  joystick.addEventListener("pointerup",joyEnd);
  joystick.addEventListener("pointercancel",joyEnd);

  window.addEventListener("resize",resize);
}

/* ============ 主循环：固定 30Hz 模拟，渲染解耦 ============ */
var lastTimestamp=performance.now();
var presentationTime=0;
function animate(timestamp){
  requestAnimationFrame(animate);
  var dt=Math.min(0.1,(timestamp-lastTimestamp)/1000);
  lastTimestamp=timestamp;
  presentationTime+=dt;
  if(game.phase==="battle"&&!game.paused){
    var fixedStep=1/30;
    game.simulationAccumulator+=dt*game.speed;
    var steps=0;
    while(game.simulationAccumulator>=fixedStep&&steps<14){
      if(game.replayActive)applyReplayBetweenEvents();
      updateBattle(fixedStep);
      game.simulationAccumulator-=fixedStep;
      steps++;
      if(game.phase!=="battle"||game.replayEnded){
        game.simulationAccumulator=0;break;
      }
    }
    if(steps>=14)game.simulationAccumulator=0;
    updateHud(false);
    if(game.replayActive)updateReplayBar();
  }else{
    game.simulationAccumulator=0;
  }
  /* 飘雪 */
  var posAttr=snowPoints.geometry.attributes.position;
  var arr=posAttr.array;
  for(var i=0;i<snowVel.length;i++){
    arr[i*3+1]-=snowVel[i]*dt;
    arr[i*3]+=Math.sin(presentationTime*0.8+i)*dt*0.6;
    if(arr[i*3+1]<0)arr[i*3+1]=42;
  }
  posAttr.needsUpdate=true;
  if(game.phase==="deploy"){
    input.yaw+=dt*0.02;
  }
  updateVisuals(game.paused?0:dt*(game.phase==="battle"?game.speed:1),presentationTime);
  updateCamera(dt);
  renderer.render(scene,camera);
}

/* ============ 初始化 ============ */
loadReviewHistory();
validateControllers();
createArmyPanel();
generateEnemyArmy();
bindEvents();
resize();
camera.position.set(0,42,66);
refreshControllerSelects();
updateDeployment();
updateControlUi();
restoreCustomStrategies();
window.__snowfield={
  game:game,types:TYPES,commanderStats:COMMANDER_STATS,commanderGuard:COMMANDER_GUARD,
  startBattle:startBattle,issueOrder:issueOrder,handleCommand:handleCommand,setSelection:setSelection,
  setController:setController,controllerName:controllerName,
  strategies:allStrategies,loadCustomStrategyText:loadCustomStrategyText,
  customStrategies:function(){return customStrategies.slice();},
  removeCustomStrategy:removeCustomStrategy,validateControllers:validateControllers,
  openAgentCenter:openAgentCenter,closeAgentCenter:closeAgentCenter,
  applyFairDuelPreset:applyFairDuelPreset,isFairDuelSetup:isFairDuelSetup,
  randomSeed:randomSeed,setSeed:setSeed,rematchWithNewSeed:rematchWithNewSeed,
  openReviewCenter:openReviewCenter,closeReviewCenter:closeReviewCenter,
  selectedReviewRecord:selectedReviewRecord,reviewExportData:reviewExportData,
  reviewSummaryText:reviewSummaryText,startReplay:startReplay,
  seekReplay:seekReplay,exitReplay:exitReplay,verifyReplay:verifyReplay
};
veil.hidden=true;
requestAnimationFrame(animate);
