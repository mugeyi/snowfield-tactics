/* D-01.1 diagnostic in-memory instrumentation. This file is injected only
   into a temporary copy of game.js by scripts/run_experiments.mjs. It is
   read-only: it records values and calls no RNG or state-mutating game API. */
var __d01Trace={schemaVersion:"d01-diagnostics/1",decisions:[],commands:[],effective:[],commanderDamage:[],commanderIncoming:[],commanderDeaths:[],unitDeaths:[],movement:{player:{distance:0,aliveTicks:0},enemy:{distance:0,aliveTicks:0}},lastEffective:{},dirty:true};
var __d01MoveStart=null;
function __d01Out(){
  if(typeof game!=="undefined"&&game&&!game.__d01)game.__d01=__d01Trace;
  return __d01Trace;
}
function __d01Clone(value){
  if(value===undefined)return null;
  try{return JSON.parse(JSON.stringify(value));}catch(error){return null;}
}
function __d01Round(value){return Math.round(Number(value)*1000000)/1000000;}
function __d01Order(order){
  if(!order)return null;
  return{
    action:order.action||null,
    target:__d01Clone(order.target||null),
    version:order.version!=null?order.version:null,
    key:order.key||null,
    issuedAt:order.issuedAt!=null?order.issuedAt:null,
    source:order.source||null,
    agentId:order.agentId||null,
    formation:order.formation||null,
    direction:__d01Clone(order.direction||null),
    unitIds:Array.isArray(order.unitIds)?order.unitIds.slice():null,
    locked:!!order.locked,
    targetUnitId:order.targetUnitId!=null?order.targetUnitId:null
  };
}
function __d01FormationState(unit){
  return{
    formation:unit.formation||null,
    home:unit.home?{x:__d01Round(unit.home.x),z:__d01Round(unit.home.z)}:null,
    formationTarget:unit.formationTarget?{x:__d01Round(unit.formationTarget.x),z:__d01Round(unit.formationTarget.z)}:null,
    formationOffset:unit.formationOffset?{x:__d01Round(unit.formationOffset.x),z:__d01Round(unit.formationOffset.z)}:null
  };
}
function __d01UnitSnap(unit){
  return{
    id:unit.id,side:unit.side,type:unit.type,
    x:__d01Round(unit.pos.x),z:__d01Round(unit.pos.z),hp:__d01Round(unit.hp),dead:!!unit.dead,
    effectiveOrder:__d01Order(orderFor(unit)),
    formationState:__d01FormationState(unit)
  };
}
function __d01Same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
function __d01OnDecision(side,runtime,strategy,decisionNumber,rawCommands,validation){
  var tr=__d01Out();
  var rejected={};
  validation.rejected.forEach(function(item){
    var code=item&&item.code||"UNKNOWN";
    rejected[code]=(rejected[code]||0)+1;
  });
  tr.decisions.push({
    tick:game.tick,time:game.elapsed,side:side,agentId:runtime.agentId,decisionNumber:decisionNumber,
    strategyId:strategy&&strategy.meta?strategy.meta.id||strategy.key:null,
    rawCount:rawCommands.length,accepted:validation.accepted.length,rejectedTotal:validation.rejected.length,
    validationOk:!!validation.ok,validationCode:validation.code||null,rejectedCodes:rejected
  });
}
function __d01ApplyObserved(side,command,runtime,rawCommands,decisionNumber){
  var tr=__d01Out();
  var raw=null;
  for(var ri=0;ri<rawCommands.length;ri++){
    if(rawCommands[ri].clientOrderId===command.clientOrderId){raw=rawCommands[ri];break;}
  }
  var commander=game.commanders[side];
  var isCommanderOrder=command.type==="commander_order"||(command.type==="order"&&command.group==="commander");
  var isSquadMgmt=["squad_create","squad_update","squad_delete"].indexOf(command.type)>=0;
  var possible=[];
  if(isCommanderOrder){
    if(commander&&!commander.dead)possible=[commander];
  }else if(isSquadMgmt){
    possible=[];
  }else if(command.type==="formation"||command.type==="order"||command.type==="unit_formation"){
    if(command.type==="formation"||command.type==="order"){
      possible=game.units.filter(function(u){return u.side===side&&!u.dead&&u.type!=="commander"&&groupContains(command.group,u.type);});
    }else{
      var ufIds={};(command.unitIds||[]).forEach(function(id){ufIds[id]=true;});
      possible=game.units.filter(function(u){return u.side===side&&!u.dead&&u.type!=="commander"&&ufIds[u.id];});
    }
  }else if(command.type==="unit_order"||command.type==="squad_order"){
    var uiIds={};(command.unitIds||[]).forEach(function(id){uiIds[id]=true;});
    possible=game.units.filter(function(u){return u.side===side&&!u.dead&&u.type!=="commander"&&uiIds[u.id];});
  }
  var before={};
  possible.forEach(function(u){before[u.id]=__d01UnitSnap(u);});
  var commanderBefore=commander?__d01Order(game.commanderOrders[side]):null;
  var nextBefore=game.nextOrderVersion;
  var tick=game.tick,time=game.elapsed;
  var commanderPos=commander?{x:__d01Round(commander.pos.x),z:__d01Round(commander.pos.z)}:null;

  applyAgentCommand(side,command,runtime);

  var actual=[],applied=false,orderVersion=null,scope="none";
  if(isCommanderOrder){
    scope="commander-order";
    var co=game.commanderOrders[side]||null;
    applied=!!(commander&&co&&co.version>nextBefore);
    if(applied)actual=[commander.id];
    orderVersion=applied?co.version:null;
  }else if(isSquadMgmt){
    scope="squad-management";applied=true;
  }else if(command.type==="formation"){
    scope="formation-state";
    actual=possible.filter(function(u){return !u.dead;}).map(function(u){return u.id;});
    applied=actual.length>0;
  }else if(command.type==="unit_formation"){
    scope="formation-state";
    actual=possible.filter(function(u){return !u.dead;}).map(function(u){return u.id;});
    applied=actual.length>0;
  }else if(command.type==="order"){
    scope="group-slot";
    var slot=game.orders[side]&&game.orders[side][command.group];
    applied=!!(slot&&slot.version>nextBefore);
    actual=possible.filter(function(u){return !u.dead;}).map(function(u){return u.id;});
    orderVersion=applied&&slot?slot.version:null;
  }else if(command.type==="unit_order"||command.type==="squad_order"){
    scope="unit-order-map";
    var newVersion=game.nextOrderVersion;
    actual=possible.filter(function(u){
      var current=game.unitOrders[side].get(u.id);
      return !!(current&&current.version===newVersion&&newVersion>nextBefore);
    }).map(function(u){return u.id;});
    applied=actual.length>0;
    orderVersion=applied?newVersion:null;
  }
  var previousEffectiveOrder={},newEffectiveOrder={},recipientPositions={},recipientTypes={};
  var commanderToRecipientDistance={},stateChangeFlags={},afterSnapshots={};
  actual.forEach(function(id){
    var unit=game.units.find(function(u){return u.id===id;})||null;
    var pre=before[id]||null;
    var post=unit?__d01UnitSnap(unit):null;
    afterSnapshots[id]=post;
    var prev=isCommanderOrder?(commanderBefore?commanderBefore:null):(pre?pre.effectiveOrder:null);
    var next=isCommanderOrder?__d01Order(game.commanderOrders[side]||null):(post?post.effectiveOrder:null);
    previousEffectiveOrder[id]=prev;
    newEffectiveOrder[id]=next;
    var pos=pre?{x:pre.x,z:pre.z}:(post?{x:post.x,z:post.z}:null);
    recipientPositions[id]=pos;
    recipientTypes[id]=pre?pre.type:(post?post.type:null);
    commanderToRecipientDistance[id]=(!isCommanderOrder&&commanderPos&&pos)?__d01Round(Math.hypot(commanderPos.x-pos.x,commanderPos.z-pos.z)):null;
    var preForm=pre?pre.formationState:null,postForm=post?post.formationState:null;
    stateChangeFlags[id]={
      effectiveOrderChanged:!__d01Same(prev,next),
      formationChanged:!!(preForm&&postForm&&preForm.formation!==postForm.formation),
      homeChanged:!!(preForm&&postForm&&!__d01Same(preForm.home,postForm.home)),
      formationTargetChanged:!!(preForm&&postForm&&!__d01Same(preForm.formationTarget,postForm.formationTarget)),
      formationOffsetChanged:!!(preForm&&postForm&&!__d01Same(preForm.formationOffset,postForm.formationOffset))
    };
  });
  var requestedUnitIds=[];
  if(raw&&Array.isArray(raw.unitIds))requestedUnitIds=raw.unitIds.slice();
  else if(command.type==="squad_order"&&Array.isArray(command.unitIds))requestedUnitIds=command.unitIds.slice();
  var latencyEligible=!isCommanderOrder&&!isSquadMgmt&&actual.length>0;
  tr.commands.push({
    seq:tr.commands.length+1,tick:tick,time:time,side:side,agentId:runtime.agentId,
    decisionNumber:decisionNumber,clientOrderId:command.clientOrderId||null,
    rawCommand:__d01Clone(raw),
    commandType:command.type||null,action:command.action||null,formation:command.formation||null,
    group:command.group||null,squadId:command.squadId||null,
    requestedUnitIds:requestedUnitIds,validatorUnitIds:Array.isArray(command.unitIds)?command.unitIds.slice():null,
    actualRecipientIds:actual,recipientPositions:recipientPositions,recipientTypes:recipientTypes,
    commanderPosition:commanderPos,commanderToRecipientDistance:commanderToRecipientDistance,
    target:__d01Clone(command.target||null),rawTarget:raw?__d01Clone(raw.target||null):null,
    orderVersion:orderVersion,writtenScope:scope,applied:applied,latencyEligible:latencyEligible,
    previousEffectiveOrder:previousEffectiveOrder,newEffectiveOrder:newEffectiveOrder,
    recipientStateChangeFlags:stateChangeFlags,
    previousCommanderOrder:isCommanderOrder?commanderBefore:null,
    newCommanderOrder:isCommanderOrder?__d01Order(game.commanderOrders[side]||null):null
  });
  tr.dirty=true;
  return afterSnapshots;
}
function __d01ObserveEffectivePhase(){
  var tr=__d01Out();
  if(!tr.dirty)return;
  tr.dirty=false;
  game.units.forEach(function(unit){
    if(unit.type==="commander"||unit.dead)return;
    var state=__d01Order(orderFor(unit));
    var key=JSON.stringify(state);
    var old=Object.prototype.hasOwnProperty.call(tr.lastEffective,unit.id)?tr.lastEffective[unit.id]:null;
    if(old!==key){
      tr.effective.push({
        seq:tr.effective.length+1,tick:game.tick,time:game.elapsed,side:unit.side,unitId:unit.id,type:unit.type,
        before:old===null?null:JSON.parse(old),after:state
      });
      tr.lastEffective[unit.id]=key;
    }
  });
}
function __d01MovementStart(){
  var tr=__d01Out();
  __d01MoveStart={player:null,enemy:null};
  ["player","enemy"].forEach(function(side){
    var c=game.commanders[side];
    if(c&&!c.dead){
      __d01MoveStart[side]={x:c.pos.x,z:c.pos.z};
      tr.movement[side].aliveTicks++;
    }
  });
}
function __d01MovementEnd(){
  var tr=__d01Out();
  if(!__d01MoveStart)return;
  ["player","enemy"].forEach(function(side){
    var start=__d01MoveStart[side],c=game.commanders[side];
    if(start&&c)tr.movement[side].distance+=Math.hypot(c.pos.x-start.x,c.pos.z-start.z);
  });
  __d01MoveStart=null;
}
function __d01UnitDeath(unit,killer){
  var tr=__d01Out();
  var event={
    tick:game.tick,time:game.elapsed,side:unit.side,unitId:unit.id,
    killerId:killer?killer.id:null,killerType:killer?killer.type:null,killerSide:killer?killer.side:null
  };
  tr.unitDeaths.push(event);
  if(unit.type==="commander")tr.commanderDeaths.push(event);
}
function resolveAttack(attacker,defender,damage,kind){
  var attackerCommander=!!(attacker&&attacker.type==="commander");
  var defenderCommander=!!(defender&&defender.type==="commander");
  if(!attackerCommander&&!defenderCommander)return __d01ResolveAttackCore(attacker,defender,damage,kind);
  if(!defender||defender.dead)return __d01ResolveAttackCore(attacker,defender,damage,kind);
  var tr=__d01Out();
  var beforeDefender=Math.max(0,Number(defender.hp)||0);
  var guardSnapshot=[];
  if(defenderCommander){
    commanderGuards(defender).forEach(function(guard){guardSnapshot.push({id:guard.id,type:guard.type,hp:Math.max(0,Number(guard.hp)||0)});});
  }
  var result=__d01ResolveAttackCore(attacker,defender,damage,kind);
  if(!result)return result;
  var afterDefender=Math.max(0,Number(defender.hp)||0);
  var directHpLoss=Math.max(0,beforeDefender-afterDefender);
  var guardHpLoss=0,killedGuards=[];
  guardSnapshot.forEach(function(g){
    var unit=game.units.find(function(u){return u.id===g.id;})||null;
    if(!unit)return;
    var after=Math.max(0,Number(unit.hp)||0);
    guardHpLoss+=Math.max(0,g.hp-after);
    if(unit.dead)killedGuards.push(g.id);
  });
  var event={tick:game.tick,time:game.elapsed,attackerId:attacker?attacker.id:null,attackerType:attacker?attacker.type:null,
    attackerSide:attacker?attacker.side:null,targetId:defender.id,targetType:defender.type,targetSide:defender.side,
    kind:kind||"melee",blocked:!!result.blocked,rawRolledDamage:result.damage||0,directHpLoss:__d01Round(directHpLoss),
    guardHpLoss:__d01Round(guardHpLoss),totalHpLoss:__d01Round(directHpLoss+guardHpLoss),
    guardCount:result.guardCount||0,guardRedirectedRaw:result.guardRedirected||0,
    defenderKilled:directHpLoss>0&&defender.dead,killedGuardIds:killedGuards};
  if(attackerCommander&&(directHpLoss+guardHpLoss>0||result.blocked))tr.commanderDamage.push(event);
  if(defenderCommander)tr.commanderIncoming.push(event);
  return result;
}
