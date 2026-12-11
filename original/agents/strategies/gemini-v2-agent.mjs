/**
 * Gemini V2 Agent (M8 Commander-Aware Tactical Strategy)
 * Protocol: Snowfield Agent V2 (protocolVersion: 2)
 * Standalone ES Module — zero external file dependencies.
 */

export const meta = {
  id: "gemini-v2-agent",
  name: "Gemini V2 Agent",
  version: "0.2.0",
  protocolVersion: 2,
  description:
    "M8 commander-aware combined-arms V2 strategy with battlefield analysis, " +
    "hysteresis tactical planning, persistent squads, and order persistence."
};

const MAX_BATCH_COMMANDS = 40;
const MAX_UNIT_IDS = 500;
const MAX_SQUADS = 16;

// ---------------------------------------------------------------------------
// Utility & Defensive Math Helpers
// ---------------------------------------------------------------------------

function finiteOr(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function dist(a, b) {
  return Math.hypot(finiteOr(a?.x) - finiteOr(b?.x), finiteOr(a?.z) - finiteOr(b?.z));
}

function centroid(units) {
  if (!units || units.length === 0) return { x: 0, z: 0 };
  let sx = 0;
  let sz = 0;
  for (const u of units) {
    sx += finiteOr(u.x);
    sz += finiteOr(u.z);
  }
  return { x: sx / units.length, z: sz / units.length };
}

function nearestUnit(point, candidates) {
  let best = null;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = dist(point, c);
    if (d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return { unit: best, distance: bestD };
}

function clampToBattlefield(snapshot, point, margin = 3) {
  const halfW = Math.max(10, finiteOr(snapshot?.battlefieldSize?.width, 180) / 2 - margin);
  const halfD = Math.max(10, finiteOr(snapshot?.battlefieldSize?.depth, 180) / 2 - margin);
  return {
    x: Number(clamp(finiteOr(point?.x), -halfW, halfW).toFixed(2)),
    z: Number(clamp(finiteOr(point?.z), -halfD, halfD).toFixed(2))
  };
}

function byType(units, type) {
  return units.filter((u) => u.type === type);
}

function countByType(units) {
  const counts = { spear: 0, sword: 0, archer: 0, lancer: 0, horsearcher: 0 };
  for (const u of units) {
    if (counts[u.type] !== undefined) counts[u.type] += 1;
  }
  return counts;
}

function sumHp(units) {
  let hp = 0;
  let maxHp = 0;
  for (const u of units) {
    hp += Math.max(0, finiteOr(u.hp));
    maxHp += Math.max(1, finiteOr(u.maxHp, 100));
  }
  return { hp, maxHp, ratio: maxHp > 0 ? hp / maxHp : 0 };
}

function sumAmmo(units, types = ["archer", "horsearcher"]) {
  let total = 0;
  for (const u of units) {
    if (types.includes(u.type)) {
      total += Math.max(0, finiteOr(u.ammo));
    }
  }
  return total;
}

function avgFormationQuality(units) {
  if (!units.length) return 1;
  let sum = 0;
  for (const u of units) sum += finiteOr(u.formationQuality, 1);
  return sum / units.length;
}

function splitEven(units, parts = 2) {
  if (!units.length) return [];
  const groups = Array.from({ length: parts }, () => []);
  units.forEach((u, idx) => groups[idx % parts].push(u));
  return groups.filter((g) => g.length > 0);
}

// ---------------------------------------------------------------------------
// Memory Lifecycle
// ---------------------------------------------------------------------------

function initMemory(snapshot, context) {
  const prev = context?.memory;
  if (prev && prev.battleId === snapshot.battleId) {
    return {
      ...prev,
      tacticalHistory: Array.isArray(prev.tacticalHistory) ? [...prev.tacticalHistory] : [],
      persistentTargets: prev.persistentTargets ? { ...prev.persistentTargets } : {},
      commanderState: prev.commanderState
        ? { ...prev.commanderState }
        : {
            safety: "safe",
            lastAction: null,
            lastTarget: null,
            lastOrderDecision: 0,
            overwriteCount: 0
          }
    };
  }
  return {
    battleId: snapshot.battleId,
    tacticalState: "balanced",
    stateChangedAt: 0,
    tacticalHistory: [],
    lastEnemyCenter: null,
    lastOwnCenter: null,
    lastEnemyHp: null,
    noProgressTicks: 0,
    forceEngagement: false,
    engagementTargetHp: Infinity,
    persistentTargets: {},
    commanderState: {
      safety: "safe",
      lastAction: null,
      lastTarget: null,
      lastOrderDecision: 0,
      overwriteCount: 0
    },
    lastDecisionTrace: null
  };
}

// ---------------------------------------------------------------------------
// 1. BattlefieldAnalyzer
// ---------------------------------------------------------------------------

function analyzeBattlefield(snapshot, memory) {
  const side = snapshot.controlledSide === "enemy" ? "enemy" : "player";
  const enemySide = side === "player" ? "enemy" : "player";
  const rearSign = side === "player" ? 1 : -1;
  const forwardSign = -rearSign;

  const allUnits = Array.isArray(snapshot.units) ? snapshot.units : [];
  const ownAll = allUnits.filter((u) => u.side === side && !u.dead && u.type !== "commander");
  const ownControllable = ownAll.filter((u) => !u.manualControlLocked);
  const enemyAll = allUnits.filter((u) => u.side === enemySide && !u.dead && u.type !== "commander");

  const ownCommander = snapshot.commanders?.[side] || null;
  const enemyCommander = snapshot.commanders?.[enemySide] || null;

  const ownCounts = countByType(ownAll);
  const enemyCounts = countByType(enemyAll);
  const ownHp = sumHp(ownAll);
  const enemyHp = sumHp(enemyAll);

  const ownCenter = centroid(ownAll);
  const enemyCenter = centroid(enemyAll);

  const ownSpreadX = ownAll.length
    ? ownAll.reduce((s, u) => s + Math.abs(finiteOr(u.x) - ownCenter.x), 0) / ownAll.length
    : 0;
  const enemySpreadX = enemyAll.length
    ? enemyAll.reduce((s, u) => s + Math.abs(finiteOr(u.x) - enemyCenter.x), 0) / enemyAll.length
    : 0;
  const enemyDispersion = enemyAll.length
    ? enemyAll.reduce((s, u) => s + dist(u, enemyCenter), 0) / enemyAll.length
    : 0;

  const ownArchers = byType(ownControllable, "archer");
  const ownHorseArchers = byType(ownControllable, "horsearcher");
  const ownSpears = byType(ownControllable, "spear");
  const ownSwords = byType(ownControllable, "sword");
  const ownLancers = byType(ownControllable, "lancer");
  const ownInfantry = [...ownSpears, ...ownSwords];

  const archerCenter = ownArchers.length ? centroid(ownArchers) : ownCenter;
  const infantryCenter = ownInfantry.length ? centroid(ownInfantry) : ownCenter;

  const enemyCavalry = enemyAll.filter((u) => u.type === "lancer" || u.type === "horsearcher");
  const enemyLancers = byType(enemyAll, "lancer");
  const enemySpears = byType(enemyAll, "spear");
  const enemyArchers = byType(enemyAll, "archer");

  const enemyCavCharging = enemyCavalry.some((u) => Boolean(u.chargePhase));
  const cavNearArchers = ownArchers.length
    ? enemyCavalry.filter((u) => dist(u, archerCenter) < 42)
    : [];
  const enemyCloseToArchers = ownArchers.length
    ? enemyAll.filter((u) => dist(u, archerCenter) < 20)
    : [];

  let enemyLeftCount = 0;
  let enemyRightCount = 0;
  let enemyLeftSpears = 0;
  let enemyRightSpears = 0;
  for (const u of enemyAll) {
    if (finiteOr(u.x) < enemyCenter.x) {
      enemyLeftCount += 1;
      if (u.type === "spear") enemyLeftSpears += 1;
    } else {
      enemyRightCount += 1;
      if (u.type === "spear") enemyRightSpears += 1;
    }
  }
  const wingImbalance = Math.abs(enemyLeftCount - enemyRightCount);
  const weakWingSide =
    enemyLeftSpears !== enemyRightSpears
      ? enemyLeftSpears < enemyRightSpears
        ? "left"
        : "right"
      : enemyLeftCount <= enemyRightCount
        ? "left"
        : "right";
  const weakFlankRaw = {
    x: enemyCenter.x + (weakWingSide === "left" ? -24 : 24),
    z: enemyCenter.z
  };

  const infantryFrontZ = ownInfantry.length ? infantryCenter.z : ownCenter.z;
  const breachedEnemies = enemyAll.filter((u) => {
    const zDiff = (finiteOr(u.z) - infantryFrontZ) * rearSign;
    return zDiff > 4;
  });

  const ownFormationQuality = finiteOr(
    snapshot.sides?.[side]?.formationQuality,
    avgFormationQuality(ownAll)
  );
  const enemyFormationQuality = finiteOr(
    snapshot.sides?.[enemySide]?.formationQuality,
    avgFormationQuality(enemyAll)
  );

  const enemyMotion = memory.lastEnemyCenter ? dist(enemyCenter, memory.lastEnemyCenter) : 0;
  const archerAmmo = sumAmmo(ownArchers, ["archer"]);
  const horseArcherAmmo = sumAmmo(ownHorseArchers, ["horsearcher"]);

  return {
    side,
    enemySide,
    rearSign,
    forwardSign,
    ownAll,
    ownControllable,
    enemyAll,
    ownCommander,
    enemyCommander,
    ownCounts,
    enemyCounts,
    ownHp,
    enemyHp,
    ownCenter,
    enemyCenter,
    ownSpreadX,
    enemySpreadX,
    enemyDispersion,
    ownArchers,
    ownHorseArchers,
    ownSpears,
    ownSwords,
    ownLancers,
    ownInfantry,
    archerCenter,
    infantryCenter,
    enemyCavalry,
    enemyLancers,
    enemySpears,
    enemyArchers,
    enemyCavCharging,
    cavNearArchers,
    enemyCloseToArchers,
    weakWingSide,
    weakFlank: clampToBattlefield(snapshot, weakFlankRaw),
    wingImbalance,
    breachedEnemies,
    ownFormationQuality,
    enemyFormationQuality,
    enemyMotion,
    archerAmmo,
    horseArcherAmmo,
    armyDistance: dist(ownCenter, enemyCenter)
  };
}

// ---------------------------------------------------------------------------
// 2. Persistent Target Helper
// ---------------------------------------------------------------------------

function persistentTarget(memory, key, desired, context, {
  holdDecisions = 3,
  refreshDistance = 8
} = {}) {
  if (!desired || typeof desired !== "object") return desired;
  const prev = memory.persistentTargets[key];
  const hasPos = Number.isFinite(desired.x) && Number.isFinite(desired.z);
  const moved = prev && hasPos ? dist(prev.target, desired) : Infinity;
  const age = prev ? Math.max(0, Number(context?.decisionNumber || 0) - prev.decision) : Infinity;

  const changed =
    !prev ||
    (desired.unitId !== undefined && prev.target.unitId !== desired.unitId) ||
    (desired.priority !== undefined && prev.target.priority !== desired.priority) ||
    (hasPos && age >= holdDecisions && moved > refreshDistance);

  if (changed) {
    memory.persistentTargets[key] = {
      decision: Number(context?.decisionNumber || 0),
      target: { ...desired }
    };
    return { ...desired };
  }
  return { ...prev.target };
}

// ---------------------------------------------------------------------------
// 3. ArmyPlanner (Global Tactical State Machine)
// ---------------------------------------------------------------------------

function inferObservedTacticalState(analysis, memory) {
  const {
    ownAll,
    enemyAll,
    ownHp,
    enemyHp,
    enemyCavalry,
    cavNearArchers,
    enemyCavCharging,
    enemyFormationQuality,
    enemyDispersion,
    ownFormationQuality,
    breachedEnemies,
    enemyArchers,
    enemySpears
  } = analysis;

  if (!ownAll.length || !enemyAll.length) return "balanced";

  const cavRatio = enemyCavalry.length / Math.max(1, enemyAll.length);
  const archerRatio = enemyArchers.length / Math.max(1, enemyAll.length);
  const spearRatio = enemySpears.length / Math.max(1, enemyAll.length);
  const hpAdvantage = ownHp.ratio - enemyHp.ratio;
  const countAdvantage = ownAll.length / Math.max(1, enemyAll.length);

  if (Number.isFinite(memory.lastEnemyHp)) {
    if (enemyHp.hp >= memory.lastEnemyHp - 1) {
      memory.noProgressTicks = (memory.noProgressTicks || 0) + 1;
    } else {
      memory.noProgressTicks = 0;
    }
  }
  memory.lastEnemyHp = enemyHp.hp;
  if ((memory.noProgressTicks || 0) >= 5) {
    memory.forceEngagement = true;
    memory.noProgressTicks = 0;
  }
  if (enemyHp.hp < (memory.engagementTargetHp || Infinity) * 0.84) {
    memory.forceEngagement = false;
  }
  memory.engagementTargetHp = enemyHp.hp;

  if (cavNearArchers.length >= 2 || (breachedEnemies.length >= 3 && analysis.ownArchers.length > 0)) {
    return "archer_protection";
  }
  if (ownFormationQuality < 0.44 || (ownHp.ratio < 0.42 && countAdvantage < 0.72)) {
    return "retreat_or_regroup";
  }
  if (enemyCavCharging || (cavRatio >= 0.30 && analysis.armyDistance < 65)) {
    return "cavalry_threat";
  }
  if (enemyDispersion > 28 || enemyFormationQuality < 0.50) {
    return "enemy_disorganized";
  }
  if (
    memory.forceEngagement ||
    (hpAdvantage > 0.12 && countAdvantage >= 1.05) ||
    (archerRatio >= 0.30 && spearRatio < 0.28)
  ) {
    return archerRatio >= 0.25 && analysis.ownLancers.length > 0
      ? "flank_opportunity"
      : "offensive";
  }
  if (enemyFormationQuality > 0.78 && spearRatio >= 0.32 && analysis.armyDistance > 38) {
    return "defensive";
  }
  if (analysis.ownLancers.length >= 2 && (analysis.wingImbalance >= 3 || spearRatio < 0.25)) {
    return "flank_opportunity";
  }
  return "balanced";
}

function planArmyTactics(snapshot, analysis, memory, context) {
  const observed = inferObservedTacticalState(analysis, memory);
  memory.tacticalHistory = [...memory.tacticalHistory, observed].slice(-6);
  const recent = memory.tacticalHistory.slice(-2);

  const urgentStates = new Set(["archer_protection", "cavalry_threat", "retreat_or_regroup"]);
  let nextState = memory.tacticalState || "balanced";
  if (urgentStates.has(observed)) {
    nextState = observed;
  } else if (recent.length >= 2 && recent.every((s) => s === recent[0])) {
    nextState = recent[0];
  } else if (!memory.tacticalState) {
    nextState = observed;
  }

  if (nextState !== memory.tacticalState) {
    memory.tacticalState = nextState;
    memory.stateChangedAt = Number(context?.decisionNumber || 0);
  }

  const weakFlank = persistentTarget(memory, "weak-flank", analysis.weakFlank, context, {
    holdDecisions: 3,
    refreshDistance: 8
  });

  const frontlineRaw = {
    x: analysis.infantryCenter.x * 0.65 + analysis.enemyCenter.x * 0.35,
    z: analysis.infantryCenter.z + analysis.forwardSign * (nextState === "offensive" ? 8 : 3)
  };
  const frontlineAnchor = clampToBattlefield(snapshot, frontlineRaw);

  let archerPriority = "archer";
  if (analysis.cavNearArchers.length > 0 || nextState === "cavalry_threat" || nextState === "archer_protection") {
    archerPriority = "cavalry";
  } else if (analysis.enemyArchers.length > 0) {
    archerPriority = "archer";
  } else if (analysis.enemyCavalry.length > 0) {
    archerPriority = analysis.enemyLancers.length >= analysis.enemyCounts.horsearcher
      ? "lancer"
      : "horsearcher";
  } else {
    archerPriority = "sword";
  }

  return {
    tacticalState: nextState,
    observedState: observed,
    weakFlank,
    frontlineAnchor,
    archerPriority
  };
}

// ---------------------------------------------------------------------------
// 4. CommanderController (M8 Commander Tactical Controller)
// ---------------------------------------------------------------------------

function evaluateCommanderSafety(snapshot, analysis, memory) {
  const cmd = analysis.ownCommander;
  if (!cmd || cmd.dead) {
    return { available: false, safety: "dead" };
  }
  const hpRatio = finiteOr(cmd.hp, 210) / Math.max(1, finiteOr(cmd.maxHp, 210));
  const { unit: nearestEnemy, distance: nearestEnemyDist } = nearestUnit(cmd, analysis.enemyAll);
  const { unit: nearestCav, distance: nearestCavDist } = nearestUnit(cmd, analysis.enemyCavalry);

  const enemiesInDanger = analysis.enemyAll.filter((u) => dist(cmd, u) <= 18).length;
  const enemiesInAlert = analysis.enemyAll.filter((u) => dist(cmd, u) <= 32).length;
  const cavChargingNear = analysis.enemyCavalry.some(
    (u) => u.chargePhase && dist(cmd, u) <= 34
  );

  const friendlyGuards = analysis.ownInfantry.filter((u) => dist(cmd, u) <= 18).length;
  const distToArmy = dist(cmd, analysis.ownCenter);
  const distToInfantry = dist(cmd, analysis.infantryCenter);

  const prevSafety = memory.commanderState?.safety || "safe";
  const enterDangerDist = prevSafety === "danger" ? 21 : 17;
  const enterAlertDist = prevSafety === "alert" ? 35 : 30;

  let safety = "safe";
  if (
    hpRatio < 0.55 ||
    nearestEnemyDist <= enterDangerDist ||
    enemiesInDanger >= 2 ||
    (cavChargingNear && friendlyGuards < 3)
  ) {
    safety = "danger";
  } else if (
    hpRatio < 0.80 ||
    nearestEnemyDist <= enterAlertDist ||
    nearestCavDist <= 28 ||
    enemiesInAlert >= 3 ||
    analysis.breachedEnemies.length >= 2
  ) {
    safety = "alert";
  }

  return {
    available: true,
    safety,
    hpRatio,
    nearestEnemy,
    nearestEnemyDist,
    nearestCav,
    nearestCavDist,
    enemiesInDanger,
    enemiesInAlert,
    cavChargingNear,
    friendlyGuards,
    distToArmy,
    distToInfantry
  };
}

function computeSafeCommanderPosition(snapshot, analysis, evalInfo) {
  const cmd = analysis.ownCommander;
  const { rearSign, infantryCenter, archerCenter, ownInfantry, ownArchers } = analysis;

  const anchor = ownInfantry.length > 0
    ? infantryCenter
    : ownArchers.length > 0
      ? archerCenter
      : analysis.ownCenter;

  const rearOffset = evalInfo.safety === "danger" ? 19 : 14;
  let targetX = anchor.x;
  let targetZ = anchor.z + rearSign * rearOffset;

  if (evalInfo.nearestEnemy && evalInfo.nearestEnemyDist < 36) {
    const dx = finiteOr(cmd.x) - finiteOr(evalInfo.nearestEnemy.x);
    const dz = finiteOr(cmd.z) - finiteOr(evalInfo.nearestEnemy.z);
    const mag = Math.hypot(dx, dz) || 1;
    const push = evalInfo.safety === "danger" ? 12 : 7;
    targetX += (dx / mag) * push;
    targetZ += Math.max(0, (dz / mag) * rearSign) * rearSign * (push * 0.5);
  }

  targetX = targetX * 0.65 + anchor.x * 0.35;
  return clampToBattlefield(snapshot, { x: targetX, z: targetZ }, 6);
}

function planCommanderOrder(snapshot, analysis, plan, memory, context) {
  if (snapshot.capabilities?.commanderOrders !== true) return null;
  const cmd = analysis.ownCommander;
  if (!cmd || cmd.dead) return null;

  const evalInfo = evaluateCommanderSafety(snapshot, analysis, memory);
  const prevState = memory.commanderState || {};
  const prevSafety = prevState.safety || "safe";
  memory.commanderState.safety = evalInfo.safety;

  const { distance: enemyToArmyDist } = nearestUnit(analysis.ownCenter, analysis.enemyAll);
  const armyCenterSafe = enemyToArmyDist > 26 && analysis.breachedEnemies.length === 0;

  let desiredAction = "hold";
  let desiredTarget = null;

  if (evalInfo.safety === "danger") {
    desiredAction = "move";
    desiredTarget = computeSafeCommanderPosition(snapshot, analysis, evalInfo);
  } else if (evalInfo.safety === "alert") {
    const safePos = computeSafeCommanderPosition(snapshot, analysis, evalInfo);
    const distToSafePos = dist(cmd, safePos);
    const inFrontOfInfantry =
      analysis.ownInfantry.length > 0 &&
      (finiteOr(cmd.z) - analysis.infantryCenter.z) * analysis.rearSign < 4;

    if (inFrontOfInfantry || evalInfo.friendlyGuards < 2 || distToSafePos > 11) {
      desiredAction = "move";
      desiredTarget = safePos;
    } else {
      desiredAction = "hold";
      desiredTarget = null;
    }
  } else {
    if (evalInfo.distToArmy > 36 && armyCenterSafe) {
      desiredAction = "regroup";
      desiredTarget = null;
    } else if (
      evalInfo.distToArmy > 24 &&
      armyCenterSafe &&
      ["offensive", "flank_opportunity", "enemy_disorganized"].includes(plan.tacticalState)
    ) {
      desiredAction = "follow";
      desiredTarget = null;
    } else {
      const safePos = computeSafeCommanderPosition(snapshot, analysis, evalInfo);
      const distToSafePos = dist(cmd, safePos);
      if (distToSafePos > 13) {
        desiredAction = "move";
        desiredTarget = safePos;
      } else {
        desiredAction = "hold";
        desiredTarget = null;
      }
    }
  }

  const cur = cmd.currentOrder;
  const curAction = cur?.action || null;
  const curTarget = cur?.target || null;
  const safetyEscalated =
    (prevSafety !== "danger" && evalInfo.safety === "danger") ||
    (prevSafety === "safe" && evalInfo.safety === "alert");

  let shouldSend = false;
  if (!cur || cur.source !== "agent") {
    shouldSend = true;
  } else if (curAction !== desiredAction) {
    shouldSend = true;
  } else if (desiredAction === "move") {
    const targetShift = curTarget ? dist(curTarget, desiredTarget) : Infinity;
    const minShift = evalInfo.safety === "danger" ? 7 : 11;
    if (safetyEscalated || targetShift > minShift) {
      shouldSend = true;
    }
  }

  if (!shouldSend) return null;

  if (cur && cur.source === "agent") {
    memory.commanderState.overwriteCount = (memory.commanderState.overwriteCount || 0) + 1;
  }
  memory.commanderState.lastAction = desiredAction;
  memory.commanderState.lastTarget = desiredTarget;
  memory.commanderState.lastOrderDecision = Number(context?.decisionNumber || 0);

  return {
    type: "commander_order",
    commanderId: cmd.id,
    action: desiredAction,
    ...(desiredAction === "move" ? { target: desiredTarget } : {}),
    _tag: `cmd-${desiredAction}-${evalInfo.safety}`
  };
}

// ---------------------------------------------------------------------------
// 5. SquadManager (Persistent Squads — stable structure to avoid churn)
// ---------------------------------------------------------------------------

function buildDesiredSquads(snapshot, analysis, plan) {
  const existing = snapshot.agentSquads || {};
  const desired = {};
  const spears = analysis.ownSpears;
  const swords = analysis.ownSwords;
  const archers = analysis.ownArchers;
  const lancers = analysis.ownLancers;
  const horseArchers = analysis.ownHorseArchers;

  // Preserve anti-cav split if already created or if cavalry_threat at squad init
  const hasAntiCav = Boolean(existing["gem-anti-cav"]);
  if ((hasAntiCav || (Object.keys(existing).length === 0 && plan.tacticalState === "cavalry_threat")) && spears.length >= 6) {
    const groups = splitEven(spears, 4);
    const screen = [...(groups[0] || []), ...(groups[1] || []), ...(groups[2] || [])];
    const antiCav = groups[3] || [];
    if (screen.length) desired["gem-spear-screen"] = { name: "Gemini Spear Screen", units: screen };
    if (antiCav.length) desired["gem-anti-cav"] = { name: "Gemini Anti-Cavalry", units: antiCav };
  } else if (spears.length) {
    desired["gem-spear-screen"] = { name: "Gemini Spear Screen", units: spears };
  }

  if (swords.length) {
    desired["gem-sword-guard"] = { name: "Gemini Sword Guard", units: swords };
  }

  if (archers.length) {
    desired["gem-archer-core"] = { name: "Gemini Archer Core", units: archers };
  }

  if (lancers.length) {
    if (lancers.length >= 6) {
      const halves = splitEven(lancers, 2);
      if (halves[0]?.length) desired["gem-lancer-left"] = { name: "Gemini Lancer Left", units: halves[0] };
      if (halves[1]?.length) desired["gem-lancer-right"] = { name: "Gemini Lancer Right", units: halves[1] };
    } else {
      desired["gem-lancer-reserve"] = { name: "Gemini Lancer Reserve", units: lancers };
    }
  }

  if (horseArchers.length) {
    desired["gem-horse-mobile"] = { name: "Gemini Horse Mobile", units: horseArchers };
  }

  return desired;
}

function squadSig(unitIds) {
  return [...new Set(unitIds)].sort((a, b) => a - b).join(",");
}

function syncPersistentSquads(snapshot, analysis, plan, commands) {
  const existing = snapshot.agentSquads || {};
  const desired = buildDesiredSquads(snapshot, analysis, plan);
  const controllableIds = new Set(analysis.ownControllable.map((u) => u.id));

  // If squads already exist, preserve living controllable members in their existing squads
  const next = {};
  for (const [squadId, spec] of Object.entries(desired)) {
    const existingSquad = existing[squadId];
    const ids = existingSquad
      ? existingSquad.unitIds.filter((id) => controllableIds.has(id))
      : spec.units.map((u) => u.id).filter((id) => controllableIds.has(id));
    if (ids.length > 0) {
      next[squadId] = { squadId, name: spec.name, unitIds: [...new Set(ids)] };
    }
  }

  const assignedUnits = new Set();
  const cappedEntries = Object.entries(next).slice(0, MAX_SQUADS);
  const finalNext = {};
  for (const [squadId, spec] of cappedEntries) {
    const cleanIds = spec.unitIds.filter((id) => {
      if (assignedUnits.has(id)) return false;
      assignedUnits.add(id);
      return true;
    });
    if (cleanIds.length > 0) {
      finalNext[squadId] = { ...spec, unitIds: cleanIds };
    }
  }

  const toDelete = [];
  for (const [squadId, squad] of Object.entries(existing)) {
    const wanted = finalNext[squadId];
    if (!wanted || squadSig(squad.unitIds) !== squadSig(wanted.unitIds)) {
      toDelete.push(squadId);
    }
  }
  const toCreate = [];
  for (const [squadId, wanted] of Object.entries(finalNext)) {
    const cur = existing[squadId];
    if (!cur || squadSig(cur.unitIds) !== squadSig(wanted.unitIds)) {
      toCreate.push(wanted);
    }
  }

  if (toDelete.length === 0 && toCreate.length === 0) {
    return false;
  }

  for (const squadId of toDelete) {
    commands.push({
      type: "squad_delete",
      squadId,
      _tag: `sq-del-${squadId}`
    });
  }
  for (const spec of toCreate) {
    commands.push({
      type: "squad_create",
      squadId: spec.squadId,
      name: spec.name,
      unitIds: spec.unitIds,
      _tag: `sq-crt-${spec.squadId}`
    });
  }
  return true;
}

// ---------------------------------------------------------------------------
// 6. UnitCommander (Squad Orders & Formations)
// ---------------------------------------------------------------------------

function confirmedSquadUnits(snapshot, analysis, squadId) {
  const squad = snapshot.agentSquads?.[squadId];
  if (!squad || !Array.isArray(squad.unitIds)) return [];
  const validById = new Map(analysis.ownControllable.map((u) => [u.id, u]));
  return squad.unitIds.map((id) => validById.get(id)).filter(Boolean);
}

function targetMatches(current, desired) {
  if (!current && !desired) return true;
  if (!current || !desired) return false;
  if (desired.unitId !== undefined) return current.unitId === desired.unitId;
  if (desired.priority !== undefined) {
    if ((current.priority ?? current.type) !== desired.priority) return false;
  }
  return (
    Math.abs(finiteOr(current.x) - finiteOr(desired.x)) < 4 &&
    Math.abs(finiteOr(current.z) - finiteOr(desired.z)) < 4
  );
}

function maybeFormation(units, formation, squadId, commands) {
  if (!units.length) return;
  if (units.every((u) => u.formation === formation)) return;
  for (let i = 0; i < units.length; i += MAX_UNIT_IDS) {
    const chunk = units.slice(i, i + MAX_UNIT_IDS);
    commands.push({
      type: "unit_formation",
      unitIds: chunk.map((u) => u.id),
      formation,
      _tag: `fmt-${squadId}-${formation}`
    });
  }
}

function maybeSquadOrder(snapshot, units, squadId, action, target, commands, tag) {
  if (!units.length) return;
  const bounded =
    target && Number.isFinite(target.x) && Number.isFinite(target.z)
      ? { ...target, ...clampToBattlefield(snapshot, target) }
      : target || null;

  const unchanged = units.every(
    (u) => u.currentOrder?.action === action && targetMatches(u.currentOrder?.target, bounded)
  );
  if (unchanged) return;

  commands.push({
    type: "squad_order",
    squadId,
    action,
    ...(bounded ? { target: bounded } : {}),
    _tag: tag || `ord-${squadId}-${action}`
  });
}

function planSquadAndUnitOrders(snapshot, analysis, plan, memory, context, commands) {
  const state = plan.tacticalState;

  // 1) Spear screen
  const spears = confirmedSquadUnits(snapshot, analysis, "gem-spear-screen");
  if (spears.length) {
    const spearFmt =
      state === "cavalry_threat" || state === "archer_protection"
        ? "square"
        : state === "offensive" || state === "enemy_disorganized"
          ? "wedge"
          : "line";
    maybeFormation(spears, spearFmt, "gem-spear-screen", commands);

    let spearAction = "holdPosition";
    let spearTarget = null;
    if (state === "offensive" || state === "enemy_disorganized") {
      spearAction = "attackMove";
      spearTarget = clampToBattlefield(snapshot, {
        x: plan.weakFlank.x,
        z: plan.weakFlank.z + analysis.rearSign * 6
      });
    } else if (state === "retreat_or_regroup") {
      spearAction = "regroup";
      spearTarget = clampToBattlefield(snapshot, {
        x: analysis.ownCenter.x,
        z: analysis.ownCenter.z + analysis.rearSign * 8
      });
    } else if (analysis.armyDistance > 46) {
      spearAction = "advance";
      spearTarget = plan.frontlineAnchor;
    }
    maybeSquadOrder(snapshot, spears, "gem-spear-screen", spearAction, spearTarget, commands);
  }

  const antiCav = confirmedSquadUnits(snapshot, analysis, "gem-anti-cav");
  if (antiCav.length) {
    maybeFormation(antiCav, "square", "gem-anti-cav", commands);
    const anchor = persistentTarget(
      memory,
      "anti-cav-anchor",
      { ...analysis.archerCenter, radius: 16 },
      context,
      { holdDecisions: 3, refreshDistance: 8 }
    );
    maybeSquadOrder(snapshot, antiCav, "gem-anti-cav", "defendArea", anchor, commands);
  }

  // 2) Sword guard
  const swords = confirmedSquadUnits(snapshot, analysis, "gem-sword-guard");
  if (swords.length) {
    const swordFmt = state === "offensive" ? "wedge" : "line";
    maybeFormation(swords, swordFmt, "gem-sword-guard", commands);

    const guardCenter = centroid(swords);
    const { unit: protectTarget } = analysis.ownArchers.length
      ? nearestUnit(guardCenter, analysis.ownArchers)
      : { unit: null };

    if (
      (analysis.cavNearArchers.length > 0 || state === "archer_protection") &&
      protectTarget
    ) {
      maybeSquadOrder(
        snapshot,
        swords,
        "gem-sword-guard",
        "protect",
        { unitId: protectTarget.id },
        commands
      );
    } else if (state === "offensive" || state === "enemy_disorganized") {
      maybeSquadOrder(
        snapshot,
        swords,
        "gem-sword-guard",
        "attackMove",
        plan.weakFlank,
        commands
      );
    } else {
      maybeSquadOrder(
        snapshot,
        swords,
        "gem-sword-guard",
        "defendArea",
        { ...analysis.archerCenter, radius: 16 },
        commands
      );
    }
  }

  // 3) Archer core (strict ammo check!)
  const archers = confirmedSquadUnits(snapshot, analysis, "gem-archer-core");
  if (archers.length) {
    maybeFormation(archers, "loose", "gem-archer-core", commands);

    const ammo = sumAmmo(archers, ["archer"]);
    if (ammo <= 0) {
      const fallbackAction = state === "offensive" ? "flank" : "holdPosition";
      const fallbackTarget = fallbackAction === "flank" ? plan.weakFlank : null;
      maybeSquadOrder(
        snapshot,
        archers,
        "gem-archer-core",
        fallbackAction,
        fallbackTarget,
        commands,
        "ord-archer-noammo"
      );
    } else if (analysis.enemyCloseToArchers.length >= 2 || state === "retreat_or_regroup") {
      const safeRear = clampToBattlefield(snapshot, {
        x: analysis.infantryCenter.x,
        z: analysis.infantryCenter.z + analysis.rearSign * 12
      });
      const regroupTarget = persistentTarget(memory, "archer-regroup", safeRear, context, {
        holdDecisions: 2,
        refreshDistance: 7
      });
      maybeSquadOrder(snapshot, archers, "gem-archer-core", "regroup", regroupTarget, commands);
    } else {
      const fireTarget = persistentTarget(
        memory,
        "archer-volley",
        {
          ...clampToBattlefield(snapshot, analysis.enemyCenter),
          priority: plan.archerPriority,
          radius: 25
        },
        context,
        { holdDecisions: 2, refreshDistance: 7 }
      );
      maybeSquadOrder(snapshot, archers, "gem-archer-core", "volley", fireTarget, commands);
    }
  }

  // 4) Lancers (offensive flank / charge, with optional right-wing archer screen)
  const lancerIds = ["gem-lancer-reserve", "gem-lancer-left", "gem-lancer-right"];
  for (const [idx, squadId] of lancerIds.entries()) {
    const lancers = confirmedSquadUnits(snapshot, analysis, squadId);
    if (!lancers.length) continue;
    maybeFormation(lancers, "wedge", squadId, commands);

    let lancerAction = "flank";
    let lancerTarget = plan.weakFlank;

    if (
      (state === "archer_protection" && idx === 1) ||
      (state === "retreat_or_regroup" && squadId === "gem-lancer-reserve")
    ) {
      lancerAction = "defendArea";
      lancerTarget = { ...analysis.archerCenter, radius: 18 };
    } else if (state === "enemy_disorganized") {
      const { distance: nearestDist } = nearestUnit(centroid(lancers), analysis.enemyAll);
      if (nearestDist < 28) {
        lancerAction = "charge";
        lancerTarget = null;
      } else {
        lancerAction = "flank";
        lancerTarget = plan.weakFlank;
      }
    } else {
      const lateralOffset =
        squadId === "gem-lancer-left" ? -26 : squadId === "gem-lancer-right" ? 26 : 0;
      const flankPt = clampToBattlefield(snapshot, {
        x: lateralOffset !== 0 ? analysis.enemyCenter.x + lateralOffset : plan.weakFlank.x,
        z: analysis.enemyCenter.z
      });
      lancerAction = "flank";
      lancerTarget = persistentTarget(memory, `lancer-${idx}`, flankPt, context, {
        holdDecisions: 3,
        refreshDistance: 9
      });
    }

    maybeSquadOrder(snapshot, lancers, squadId, lancerAction, lancerTarget, commands);
  }

  // 5) Horse Archers (strict ammo check!)
  const horse = confirmedSquadUnits(snapshot, analysis, "gem-horse-mobile");
  if (horse.length) {
    maybeFormation(horse, "loose", "gem-horse-mobile", commands);
    const ammo = sumAmmo(horse, ["horsearcher"]);
    if (ammo > 0) {
      const priority =
        analysis.enemyCounts.horsearcher > 0
          ? "horsearcher"
          : analysis.enemyArchers.length > 0
            ? "archer"
            : "lancer";
      const desiredTarget = {
        ...clampToBattlefield(snapshot, {
          x: analysis.enemyCenter.x + (analysis.weakWingSide === "left" ? -18 : 18),
          z: analysis.enemyCenter.z
        }),
        priority,
        radius: 28
      };
      const target = persistentTarget(memory, "horse-volley", desiredTarget, context, {
        holdDecisions: 3,
        refreshDistance: 9
      });
      maybeSquadOrder(snapshot, horse, "gem-horse-mobile", "volley", target, commands);
    } else {
      const target = persistentTarget(memory, "horse-flank", plan.weakFlank, context, {
        holdDecisions: 3,
        refreshDistance: 9
      });
      maybeSquadOrder(
        snapshot,
        horse,
        "gem-horse-mobile",
        "flank",
        target,
        commands,
        "ord-horse-noammo"
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 7. CommandOptimizer & DecisionDiagnostics
// ---------------------------------------------------------------------------

function optimizeCommands(rawCommands, analysis, context) {
  const priorityWeight = (cmd) => {
    if (cmd.type === "commander_order") return 0;
    if (cmd.type === "squad_delete") return 1;
    if (cmd.type === "squad_create") return 2;
    if (cmd.type === "squad_update") return 3;
    if (cmd.type === "unit_formation") return 4;
    if (cmd.type === "squad_order") return 5;
    return 6;
  };

  const ordered = [...rawCommands].sort((a, b) => priorityWeight(a) - priorityWeight(b));
  const finalCommands = [];
  let commanderSeen = false;
  const sidePrefix = analysis.side === "enemy" ? "gem-e" : "gem-p";
  const decisionNum = Number(context?.decisionNumber || 0);

  for (let i = 0; i < ordered.length && finalCommands.length < MAX_BATCH_COMMANDS; i += 1) {
    const cmd = ordered[i];
    if (cmd.type === "commander_order") {
      if (commanderSeen) continue;
      commanderSeen = true;
    }
    const { _tag, ...clean } = cmd;
    const tag = String(_tag || cmd.type).replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 28);
    finalCommands.push({
      clientOrderId: `${sidePrefix}-d${decisionNum}-${i + 1}-${tag}`,
      ...clean
    });
  }

  return finalCommands;
}

// ---------------------------------------------------------------------------
// Entry Point
// ---------------------------------------------------------------------------

export function decide(snapshot, context = {}) {
  if (!snapshot || typeof snapshot !== "object") {
    return { commands: [], memory: context?.memory || {} };
  }

  const memory = initMemory(snapshot, context);
  const analysis = analyzeBattlefield(snapshot, memory);

  if (analysis.ownAll.length === 0 || analysis.enemyAll.length === 0) {
    return { commands: [], memory };
  }

  const plan = planArmyTactics(snapshot, analysis, memory, context);
  const rawCommands = [];

  const cmdOrder = planCommanderOrder(snapshot, analysis, plan, memory, context);
  if (cmdOrder) rawCommands.push(cmdOrder);

  const squadsChanged = syncPersistentSquads(snapshot, analysis, plan, rawCommands);

  if (!squadsChanged) {
    planSquadAndUnitOrders(snapshot, analysis, plan, memory, context, rawCommands);
  }

  const commands = optimizeCommands(rawCommands, analysis, context);

  memory.lastEnemyCenter = analysis.enemyCenter;
  memory.lastOwnCenter = analysis.ownCenter;
  memory.lastDecisionTrace = {
    tacticalState: plan.tacticalState,
    observedBehavior: plan.observedState,
    commanderSafety: memory.commanderState?.safety || "unknown",
    reasons: [
      {
        code: "tactical_state",
        values: {
          state: plan.tacticalState,
          observed: plan.observedState,
          ownCount: analysis.ownAll.length,
          enemyCount: analysis.enemyAll.length
        }
      },
      {
        code: "commander_status",
        values: {
          safety: memory.commanderState?.safety,
          action: memory.commanderState?.lastAction,
          overwriteCount: memory.commanderState?.overwriteCount || 0
        }
      }
    ],
    values: {
      ownHpRatio: Number(analysis.ownHp.ratio.toFixed(3)),
      enemyHpRatio: Number(analysis.enemyHp.ratio.toFixed(3)),
      enemyFormationQuality: Number(analysis.enemyFormationQuality.toFixed(3)),
      archerAmmo: analysis.archerAmmo,
      horseArcherAmmo: analysis.horseArcherAmmo
    }
  };

  return { commands, memory };
}
