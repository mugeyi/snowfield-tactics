import * as THREE from "three";
import { InfantryModelSystem } from "./infantry-renderer.js";
import {
  COMMANDER_STATS,
  advanceCombatTimers,
  arrowPointAt,
  assignFormationHomes,
  beginArrowShot,
  findArrowCollision,
  makeFormationOffsets,
  resolveEffectiveOrder,
  rollCombatDamage,
  setVersionedOrder
} from "./battle-core.js";
import {
  SpatialHash,
  advanceChargeState,
  applyCollisionCorrections,
  calculateFormationQuality,
  canShootAtAngle,
  completeChargeImpact,
  computeCollisionCorrections,
  createPreparedAttack,
  evaluateChargeImpact,
  formationHomesAtCenter,
  initializeChargeState,
  planCpuTactics,
  resolvePreparedAttack,
  selectPriorityTarget,
  shotDispersion,
  volleyShotDue
} from "./tactics-core.js";
import {
  DEFAULT_ROSTER,
  TYPE_ORDER,
  UNIT_TYPES as TYPES
} from "./unit-definitions.js";
import {
  CAMERA_MODES,
  UNIT_COMMANDS,
  applySelection,
  cameraModeAfterSelectionChange,
  cameraPose,
  cleanupFormations,
  cleanupSelection,
  createUnitOrder,
  nearestProjectedUnit,
  panCameraFocus,
  resolveUnitOrder,
  saveFormation,
  screenRect,
  selectProjectedUnits,
  selectionSummary
} from "./command-core.js";
import {
  applySquadManagement,
  cleanupAgentSquads,
  createAgentSquadState
} from "./agent-squads.js";
import {
  createAgentV2Snapshot,
  validateAgentV2Batch
} from "../agents/protocol/v2.js";

const FORMATIONS = {
  line: "横列",
  wedge: "楔形",
  square: "方阵",
  loose: "散阵"
};
const GROUP_NAMES = {
  all: "全军",
  infantry: "步兵",
  cavalry: "骑兵",
  spear: "长枪兵",
  sword: "刀盾兵",
  archer: "弓兵",
  lancer: "枪骑兵",
  horsearcher: "弓骑兵",
  commander: "主帅"
};
const ACTION_NAMES = {
  charge: "冲锋",
  line: "横列",
  hold: "坚守",
  skirmish: "游斗",
  flank: "侧击",
  focus: "合击",
  follow: "随我",
  regroup: "重整",
  volley: "齐射",
  ceasefire: "停射",
  move: "移动"
};
const UNIT_COMMAND_LABELS = {
  move: "移动到位置",
  advance: "持续前进",
  attackMove: "攻击前进",
  retreat: "撤退",
  holdPosition: "原地坚守",
  follow: "跟随主帅",
  regroup: "重新集结",
  charge: "冲锋",
  flank: "侧翼包抄",
  focus: "集中攻击",
  prioritize: "优先兵种",
  protect: "保护友军",
  pursue: "追击",
  stopPursuit: "停止追击",
  defendArea: "防守区域",
  volley: "齐射",
  fireAtWill: "连续射击",
  ceasefire: "停止射击"
};

const LANES = {
  spear: { x: -8, z: 23 },
  sword: { x: 7, z: 22 },
  archer: { x: 0, z: 31 },
  lancer: { x: -24, z: 17 },
  horsearcher: { x: 24, z: 18 }
};

const $ = (id) => document.getElementById(id);
const canvas = $("battlefield");
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  powerPreference: "high-performance"
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf8f8f4);
scene.fog = new THREE.Fog(0xf8f8f4, 95, 250);

const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 700);
const world = new THREE.Group();
scene.add(world);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(500, 500),
  new THREE.MeshStandardMaterial({
    color: 0xf9f9f5,
    roughness: 1,
    metalness: 0,
    transparent: true,
    opacity: 0.98
  })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.025;
world.add(ground);

const grid = new THREE.GridHelper(180, 36, 0xcfcfc8, 0xe2e2dc);
grid.position.y = 0.002;
grid.material.transparent = true;
grid.material.opacity = 0.18;
grid.material.depthWrite = false;
world.add(grid);

scene.add(new THREE.HemisphereLight(0xffffff, 0xe6e5dc, 2.3));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(-20, 40, 30);
scene.add(sun);

const battleLayer = new THREE.Group();
world.add(battleLayer);
const infantryModels = new InfantryModelSystem({ layer: battleLayer });
const projectileLayer = new THREE.Group();
world.add(projectileLayer);
const corpseLayer = new THREE.Group();
world.add(corpseLayer);

const shared = {
  headGeometry: new THREE.SphereGeometry(0.115, 8, 6),
  shieldGeometry: new THREE.CircleGeometry(0.34, 16),
  ringGeometry: new THREE.RingGeometry(0.52, 0.61, 32),
  shadowGeometry: new THREE.CircleGeometry(0.48, 16),
  corpseGeometry: null
};

const targetMarker = new THREE.Group();
const targetMarkerRing = new THREE.Mesh(
  shared.ringGeometry,
  new THREE.MeshBasicMaterial({
    color: 0xb18a48,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false
  })
);
targetMarkerRing.rotation.x = -Math.PI / 2;
targetMarkerRing.scale.setScalar(2.1);
targetMarker.add(targetMarkerRing);
addLine([
  new THREE.Vector3(-0.85, 0.035, 0),
  new THREE.Vector3(0.85, 0.035, 0)
], 0xb18a48, targetMarker, 0.8);
addLine([
  new THREE.Vector3(0, 0.035, -0.85),
  new THREE.Vector3(0, 0.035, 0.85)
], 0xb18a48, targetMarker, 0.8);
targetMarker.visible = false;
world.add(targetMarker);

const game = {
  phase: "deploy",
  budget: 2000,
  roster: { ...DEFAULT_ROSTER },
  formations: {
    spear: "line",
    sword: "line",
    archer: "line",
    lancer: "wedge",
    horsearcher: "loose"
  },
  enemyRoster: {},
  enemyFormations: {},
  units: [],
  projectiles: [],
  logs: [],
  elapsed: 0,
  presentationElapsed: 0,
  tick: 0,
  paused: false,
  resultShown: false,
  control: {
    player: "manual",
    enemy: "cpu"
  },
  orders: {
    player: {},
    enemy: {
      spear: { action: "hold" },
      sword: { action: "hold" },
      archer: { action: "line" },
      lancer: { action: "hold" },
      horsearcher: { action: "skirmish" }
    }
  },
  initialStrength: {
    player: 0,
    enemy: 0
  },
  casualties: {
    player: 0,
    enemy: 0
  },
  commanders: {
    player: null,
    enemy: null
  },
  focusedUnit: null,
  lastAiTick: 0,
  lastUiTick: 0,
  lastStatePublish: 0,
  lastOrderPoll: 0,
  apiCursor: 0,
  apiOnline: false,
  apiSession: null,
  apiSessionReady: false,
  apiLastError: null,
  lastHealthCheck: 0,
  controlKey: null,
  agentSessions: {
    agents: [],
    bindings: { player: null, enemy: null }
  },
  lastAgentRefresh: 0,
  nearestEnemyDistance: Infinity,
  orderFlashTimer: 0,
  nextOrderVersion: 0,
  simulationAccumulator: 0,
  formationQuality: {
    player: 1,
    enemy: 1
  },
  collisionMetrics: {
    pairChecks: 0,
    friendContacts: 0,
    enemyContacts: 0,
    occupiedCells: 0,
    queryCandidates: 0
  },
  chargeMetrics: {
    player: { attempts: 0, impacts: 0, damage: 0 },
    enemy: { attempts: 0, impacts: 0, damage: 0 }
  },
  volleyMetrics: {
    player: { volleys: 0, shots: 0 },
    enemy: { volleys: 0, shots: 0 }
  },
  aiAssessment: {
    player: null,
    enemy: null
  },
  recording: null,
  replay: {
    playing: false,
    speed: 1,
    frameIndex: 0,
    accumulator: 0
  },
  replayPresentationEvents: new Map(),
  performance: {
    simulation: [],
    render: [],
    api: [],
    agentDecision: []
  },
  cameraMode: CAMERA_MODES.COMMANDER,
  cameraFocus: new THREE.Vector3(0, 0, 0),
  selection: [],
  tempFormations: {},
  selectionFormation: "line",
  unitOrders: {
    player: new Map(),
    enemy: new Map()
  },
  manualControl: {
    player: new Set(),
    enemy: new Set()
  },
  agentSquads: createAgentSquadState(),
  playerIntervention: false,
  pendingCommand: null,
  preferredTargetType: "nearest",
  lastSelectionSignature: ""
};

const input = {
  keys: new Set(),
  yaw: 0,
  pitch: 0.32,
  distance: 14,
  dragging: false,
  middleDragging: false,
  selecting: false,
  selectionStart: null,
  selectionCurrent: null,
  lastX: 0,
  lastY: 0
};

const cameraTarget = new THREE.Vector3(0, 0, 0);
let nextUnitId = 1;
let lastTimestamp = performance.now();
let orderPollInFlight = false;
let statePublishInFlight = false;
let healthCheckInFlight = false;
let agentRefreshInFlight = false;
let controlKeyInFlight = null;

function unitTotal(roster) {
  return Object.values(roster).reduce((sum, count) => sum + count, 0);
}

function rosterCost(roster) {
  return TYPE_ORDER.reduce((sum, type) => sum + (roster[type] || 0) * TYPES[type].price, 0);
}

function formatMoney(value) {
  return `¤ ${Math.round(value).toLocaleString("en-US")}`;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function distance2D(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return Math.hypot(dx, dz);
}

function liveUnits(side) {
  return game.units.filter((unit) => !unit.dead && unit.side === side);
}

function combatants(side) {
  return liveUnits(side).filter((unit) => unit.type !== "commander");
}

function nearestEnemyFromHash(unit, maxDistance, spatialHash) {
  return spatialHash.nearest(
    unit.pos.x,
    unit.pos.z,
    maxDistance,
    (candidate) => !candidate.dead && candidate.side !== unit.side
  ).unit;
}

function randomChoice(values) {
  return values[Math.floor(Math.random() * values.length)];
}

function createArmyPanel() {
  const roster = $("player-roster");
  roster.innerHTML = TYPE_ORDER.map((type) => {
    const definition = TYPES[type];
    return `
      <div class="unit-row" data-unit-type="${type}">
        <span class="unit-glyph" aria-hidden="true">${definition.glyph}</span>
        <div class="unit-copy">
          <strong>${definition.name} <small style="display:inline;color:var(--ink-faint)">¤${definition.price}</small></strong>
          <small>${definition.description}</small>
        </div>
        <label class="unit-formation">
          <span class="sr-only">${definition.name}阵型</span>
          <select data-formation="${type}" aria-label="${definition.name}阵型">
            ${Object.entries(FORMATIONS).map(([value, label]) =>
              `<option value="${value}" ${game.formations[type] === value ? "selected" : ""}>${label}</option>`
            ).join("")}
          </select>
        </label>
        <div class="stepper">
          <button type="button" data-step="-1" aria-label="${definition.name}减少">−</button>
          <output aria-live="polite">${game.roster[type]}</output>
          <button type="button" data-step="1" aria-label="${definition.name}增加">+</button>
        </div>
      </div>
    `;
  }).join("");

  roster.querySelectorAll(".unit-row").forEach((row) => {
    const type = row.dataset.unitType;
    row.querySelectorAll("[data-step]").forEach((button) => {
      button.addEventListener("click", () => {
        const delta = Number(button.dataset.step);
        const next = clamp((game.roster[type] || 0) + delta, 0, 99);
        const candidate = { ...game.roster, [type]: next };
        if (rosterCost(candidate) > game.budget) {
          showToast("军费不足");
          return;
        }
        game.roster[type] = next;
        updateDeployment();
      });
    });
  });

  roster.querySelectorAll("[data-formation]").forEach((select) => {
    select.addEventListener("change", () => {
      game.formations[select.dataset.formation] = select.value;
      updateFormationPreview();
    });
  });
}

function setBalancedRoster() {
  const target = game.budget;
  let roster = Object.fromEntries(TYPE_ORDER.map((type) => [type, 0]));
  const targetShare = {
    spear: 0.27,
    sword: 0.16,
    archer: 0.23,
    lancer: 0.2,
    horsearcher: 0.14
  };

  for (const type of TYPE_ORDER) {
    roster[type] = Math.floor((target * targetShare[type]) / TYPES[type].price);
  }

  while (rosterCost(roster) + TYPES.archer.price <= target) roster.archer += 1;
  while (rosterCost(roster) + TYPES.spear.price <= target) roster.spear += 1;
  if (roster.lancer === 0 && rosterCost(roster) + TYPES.lancer.price <= target) roster.lancer = 1;
  if (roster.horsearcher === 0 && rosterCost(roster) + TYPES.horsearcher.price <= target) {
    roster.horsearcher = 1;
  }
  game.roster = roster;
}

function generateEnemyArmy() {
  const weights = [
    ["spear", 30],
    ["sword", 17],
    ["archer", 25],
    ["lancer", 18],
    ["horsearcher", 10]
  ];
  const weighted = weights.flatMap(([type, weight]) => Array.from({ length: weight }, () => type));
  const roster = Object.fromEntries(TYPE_ORDER.map((type) => [type, 0]));
  let spent = 0;
  let guard = 0;

  while (guard++ < 300) {
    let type = randomChoice(weighted);
    if (spent + TYPES[type].price > game.budget) {
      const affordable = TYPE_ORDER.filter((candidate) => spent + TYPES[candidate].price <= game.budget);
      if (affordable.length === 0) break;
      type = randomChoice(affordable);
    }
    roster[type] += 1;
    spent += TYPES[type].price;
    if (spent > game.budget * 0.9 && Math.random() > 0.2) break;
  }

  if (unitTotal(roster) < 4) {
    roster.spear = Math.max(4, roster.spear);
  }

  const formations = {};
  for (const type of TYPE_ORDER) {
    const choices = roster[type] > 7 ? ["line", "square", "wedge"] : ["line", "wedge", "loose"];
    formations[type] = randomChoice(choices);
  }
  if (roster.archer > 2) formations.archer = Math.random() > 0.35 ? "line" : "loose";
  if (roster.lancer > 0) formations.lancer = Math.random() > 0.2 ? "wedge" : "square";

  game.enemyRoster = roster;
  game.enemyFormations = formations;
  updateDeployment();
}

function updateDeployment() {
  const spent = rosterCost(game.roster);
  const remaining = game.budget - spent;
  $("player-live-total").textContent = formatMoney(spent);
  $("player-remaining").textContent = formatMoney(remaining);
  $("player-budget-fill").style.width = `${clamp((spent / game.budget) * 100, 0, 100)}%`;
  $("budget-input").value = game.budget;

  for (const type of TYPE_ORDER) {
    const row = document.querySelector(`[data-unit-type="${type}"]`);
    if (!row) continue;
    row.querySelector("output").textContent = game.roster[type];
    row.querySelector('[data-step="1"]').disabled =
      remaining < TYPES[type].price || game.roster[type] >= 99;
    row.querySelector('[data-step="-1"]').disabled = game.roster[type] <= 0;
  }

  const enemySpent = rosterCost(game.enemyRoster);
  $("enemy-budget-fill").style.width = `${clamp((enemySpent / game.budget) * 100, 0, 100)}%`;
  $("enemy-summary").innerHTML = TYPE_ORDER
    .filter((type) => game.enemyRoster[type] > 0)
    .map((type) => {
      const formation = FORMATIONS[game.enemyFormations[type]];
      return `
        <div class="enemy-unit-line">
          <span>${TYPES[type].name}<small>${formation}</small></span>
          <b>${game.enemyRoster[type]}</b>
        </div>
      `;
    })
    .join("");

  const filledRows = [];
  if (game.roster.spear) filledRows.push(["spear", game.roster.spear]);
  if (game.roster.sword) filledRows.push(["sword", game.roster.sword]);
  if (game.roster.archer) filledRows.push(["archer", game.roster.archer]);
  if (game.roster.lancer) filledRows.push(["lancer", game.roster.lancer]);
  if (game.roster.horsearcher) filledRows.push(["horsearcher", game.roster.horsearcher]);

  $("player-line").innerHTML = filledRows.map(([type, count]) => {
    return `<span class="formation-squad" data-shape="${game.formations[type]}" style="min-width:${28 + Math.sqrt(count) * 11}px">${count}</span>`;
  }).join("");

  const enemyRows = TYPE_ORDER.filter((type) => game.enemyRoster[type]).map((type) => {
    const count = game.enemyRoster[type];
    return `<span class="formation-squad" data-shape="${game.enemyFormations[type]}" style="min-width:${28 + Math.sqrt(count) * 11}px">${count}</span>`;
  });
  $("enemy-line").innerHTML = enemyRows.join("");

  $("start-battle").disabled = unitTotal(game.roster) === 0;
}

function updateFormationPreview() {
  updateDeployment();
}

function clearBattle() {
  for (const unit of game.units) infantryModels.releaseUnit(unit);
  for (const child of [...battleLayer.children]) {
    disposeObject(child);
    battleLayer.remove(child);
  }
  for (const child of [...projectileLayer.children]) {
    disposeObject(child);
    projectileLayer.remove(child);
  }
  for (const child of [...corpseLayer.children]) {
    disposeObject(child);
    corpseLayer.remove(child);
  }
  game.units = [];
  game.projectiles = [];
  game.focusedUnit = null;
  game.commanders.player = null;
  game.commanders.enemy = null;
}

function disposeObject(object) {
  object.traverse((child) => {
    if (child.userData.snowfieldInfantryAsset) return;
    if (child.geometry && child.geometry !== shared.headGeometry &&
      child.geometry !== shared.shieldGeometry &&
      child.geometry !== shared.ringGeometry &&
      child.geometry !== shared.shadowGeometry) {
      child.geometry.dispose();
    }
    if (child.material && !child.material.userData.shared) {
      child.material.dispose();
    }
  });
}

function addLine(points, color, parent, opacity = 1) {
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.LineBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
    depthTest: true
  });
  const line = new THREE.Line(geometry, material);
  parent.add(line);
  return line;
}

function createStickVisual(unit) {
  const color = unit.side === "player" ? 0x2b3b49 : 0x9d4033;
  const accent = unit.side === "player" ? 0x5f849f : 0xc66d5e;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const horse = TYPES[unit.type]?.horse || unit.type === "commander";
  const bodyLift = horse ? 1.08 : 0.04;
  const darkColor = unit.type === "commander" ? 0x11120f : color;

  if (horse) {
    addLine([
      new THREE.Vector3(0, 0.66, -0.68),
      new THREE.Vector3(0, 0.73, 0.48)
    ], darkColor, body);
    addLine([
      new THREE.Vector3(0, 0.73, 0.48),
      new THREE.Vector3(0, 1.05, 0.68)
    ], darkColor, body);
    addLine([
      new THREE.Vector3(0, 1.05, 0.68),
      new THREE.Vector3(0, 1.0, 0.9)
    ], darkColor, body);
    for (const [x, z] of [[-0.2, -0.52], [0.2, -0.52], [-0.2, 0.38], [0.2, 0.38]]) {
      addLine([
        new THREE.Vector3(x, 0.7, z),
        new THREE.Vector3(x * 1.28, 0, z + (z > 0 ? 0.07 : -0.07))
      ], darkColor, body, 0.94);
    }
  }

  addLine([
    new THREE.Vector3(0, bodyLift, 0),
    new THREE.Vector3(0, bodyLift + 0.82, 0)
  ], darkColor, body);
  addLine([
    new THREE.Vector3(-0.25, bodyLift + 0.69, 0),
    new THREE.Vector3(0.25, bodyLift + 0.69, 0)
  ], darkColor, body);
  addLine([
    new THREE.Vector3(-0.07, bodyLift, 0),
    new THREE.Vector3(-0.22, 0.03, 0.12)
  ], darkColor, body);
  addLine([
    new THREE.Vector3(0.07, bodyLift, 0),
    new THREE.Vector3(0.22, 0.03, -0.1)
  ], darkColor, body);
  addLine([
    new THREE.Vector3(-0.25, bodyLift + 0.69, 0),
    new THREE.Vector3(-0.35, bodyLift + 0.23, 0.13)
  ], darkColor, body);

  const head = new THREE.Mesh(
    shared.headGeometry,
    new THREE.MeshBasicMaterial({ color: darkColor })
  );
  head.position.y = bodyLift + 1.03;
  body.add(head);

  const shield = new THREE.Mesh(
    shared.shieldGeometry,
    new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide
    })
  );
  shield.position.set(-0.42, bodyLift + 0.43, 0.11);
  shield.scale.set(0.72, 0.92, 1);
  body.add(shield);

  const rightHand = new THREE.Vector3(0.35, bodyLift + 0.54, 0.18);
  if (unit.type === "spear" || unit.type === "lancer") {
    addLine([
      rightHand,
      new THREE.Vector3(0.48, 0.2, unit.type === "lancer" ? 5.15 : 4.75)
    ], darkColor, body);
  } else if (unit.type === "archer" || unit.type === "horsearcher") {
    const bowPoints = [];
    for (let index = 0; index <= 14; index += 1) {
      const angle = -1.05 + (index / 14) * 2.1;
      bowPoints.push(new THREE.Vector3(0.38 + Math.cos(angle) * 0.25, bodyLift + 0.68 + Math.sin(angle) * 0.5, 0.2));
    }
    addLine(bowPoints, darkColor, body);
    addLine([
      new THREE.Vector3(0.51, bodyLift + 0.24, 0.2),
      new THREE.Vector3(0.51, bodyLift + 1.12, 0.2)
    ], darkColor, body, 0.55);
    addLine([
      rightHand,
      new THREE.Vector3(0.19, bodyLift + 0.54, 0.32)
    ], darkColor, body);
  } else {
    addLine([
      rightHand,
      new THREE.Vector3(0.29, bodyLift + 0.02, 0.74)
    ], darkColor, body);
  }

  if (unit.type === "commander") {
    const bannerGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0.08, 1.76, -0.12),
      new THREE.Vector3(0.72, 1.95, -0.12),
      new THREE.Vector3(0.08, 2.2, -0.12)
    ]);
    bannerGeometry.setIndex([0, 1, 2]);
    bannerGeometry.computeVertexNormals();
    const banner = new THREE.Mesh(
      bannerGeometry,
      new THREE.MeshBasicMaterial({ color: 0x171814, side: THREE.DoubleSide })
    );
    body.add(banner);
    addLine([
      new THREE.Vector3(0.08, 1.46, -0.12),
      new THREE.Vector3(0.08, 2.25, -0.12)
    ], darkColor, body);
    const ring = new THREE.Mesh(
      shared.ringGeometry,
      new THREE.MeshBasicMaterial({ color: 0x171814, transparent: true, opacity: 0.5, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.025;
    root.add(ring);
  }

  const shadow = new THREE.Mesh(
    shared.shadowGeometry,
    new THREE.MeshBasicMaterial({ color: 0x32342d, transparent: true, opacity: 0.08, depthWrite: false })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(horse ? 1.18 : 0.8, horse ? 1.85 : 0.8, 1);
  shadow.position.y = 0.012;
  root.add(shadow);

  root.scale.setScalar(unit.type === "commander" ? 1.08 : 1);
  return { root, body, horse, shadow };
}

function createUnit({
  side,
  type,
  position,
  formation = "line",
  slot = 0,
  formationOffset = { x: 0, z: 0 },
  unitId = null
}) {
  const definition = type === "commander" ? COMMANDER_STATS : TYPES[type];

  const unit = {
    id: unitId ?? nextUnitId++,
    side,
    type,
    group: definition.role,
    formation,
    slot,
    pos: position.clone(),
    home: position.clone(),
    formationTarget: position.clone(),
    formationOffset: { x: formationOffset.x, z: formationOffset.z },
    facing: new THREE.Vector3(0, 0, side === "player" ? -1 : 1),
    velocity: new THREE.Vector3(),
    hp: definition.hp,
    maxHp: definition.hp,
    speed: definition.speed,
    armor: definition.armor,
    shield: definition.shield,
    meleeRange: definition.meleeRange,
    damage: definition.damage,
    chargeDamage: definition.chargeDamage || 0,
    attackInterval: definition.attackInterval,
    attackTimer: Math.random() * 0.45,
    pendingAttack: null,
    target: null,
    targetTimer: Math.random() * 0.6,
    ammo: definition.ammo ?? 0,
    dead: false,
    phase: Math.random() * Math.PI * 2,
    chargeCooldown: 0,
    speedCurrent: 0,
    presentation: {
      attackStartedAt: null,
      deathStartedAt: null,
      attackSequence: 0,
      blockActive: false
    }
  };

  const visual = createStickVisual(unit);
  unit.visual = visual.root;
  unit.body = visual.body;
  unit.hasHorse = visual.horse;
  unit.shadow = visual.shadow;
  if (type !== "commander") {
    unit.selectionRing = new THREE.Mesh(
      shared.ringGeometry,
      new THREE.MeshBasicMaterial({
        color: 0xb18a48,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    unit.selectionRing.rotation.x = -Math.PI / 2;
    unit.selectionRing.position.y = 0.035;
    unit.selectionRing.scale.setScalar(1.28);
    unit.selectionRing.visible = false;
    unit.visual.add(unit.selectionRing);
  }
  unit.visual.position.copy(unit.pos);
  battleLayer.add(unit.visual);
  game.units.push(unit);
  infantryModels.bind(unit);
  initializeChargeState(unit);
  if (type === "commander") game.commanders[side] = unit;
  return unit;
}

function deployArmy(side, roster, formations) {
  for (const type of TYPE_ORDER) {
    const count = roster[type] || 0;
    if (count === 0) continue;
    const offsets = makeFormationOffsets(count, formations[type] || "line");
    const lane = LANES[type];
    for (let index = 0; index < count; index += 1) {
      const offset = offsets[index];
      const depthSign = side === "player" ? 1 : -1;
      const x = lane.x + offset.x;
      const z = (lane.z * depthSign) + offset.z * depthSign;
      createUnit({
        side,
        type,
        position: new THREE.Vector3(x, 0, z),
        formation: formations[type] || "line",
        slot: index,
        formationOffset: { x: offset.x, z: offset.z }
      });
    }
  }

  createUnit({
    side,
    type: "commander",
    position: new THREE.Vector3(0, 0, side === "player" ? 37 : -37),
    formation: "line"
  });
}

function createBattleOrders() {
  const defaults = {
    spear: "hold",
    sword: "hold",
    archer: "line",
    lancer: "hold",
    horsearcher: "skirmish"
  };
  const orders = { player: {}, enemy: {} };
  game.nextOrderVersion = 0;
  for (const side of ["player", "enemy"]) {
    for (const type of TYPE_ORDER) {
      setVersionedOrder(
        orders[side],
        type,
        defaults[type],
        null,
        ++game.nextOrderVersion,
        0
      );
    }
  }
  return orders;
}

function boundAgentDetails(side) {
  const agentId = game.agentSessions.bindings[side];
  const agent = game.agentSessions.agents.find((candidate) =>
    candidate.agentId === agentId
  );
  return agent
    ? {
        agentId: agent.agentId,
        name: agent.name,
        version: agent.version,
        strategy: agent.strategy
      }
    : null;
}

function beginBattleRecording() {
  const seedValues = new Uint32Array(1);
  crypto.getRandomValues(seedValues);
  game.recording = {
    format: "snowfield-replay-v1",
    localBattleId: `battle-${Date.now()}-${seedValues[0].toString(16)}`,
    battleId: null,
    seed: seedValues[0],
    createdAt: Date.now(),
    fixedStep: 1 / 30,
    initial: {
      budget: game.budget,
      playerRoster: { ...game.roster },
      enemyRoster: { ...game.enemyRoster },
      playerFormations: { ...game.formations },
      enemyFormations: { ...game.enemyFormations },
      controls: { ...game.control }
    },
    agents: {
      player: boundAgentDetails("player"),
      enemy: boundAgentDetails("enemy")
    },
    commands: [],
    events: [],
    frames: []
  };
}

function recordBattleEvent(type, detail) {
  if (!game.recording) return;
  game.recording.events.push({
    type,
    time: Number(game.elapsed.toFixed(3)),
    tick: game.tick,
    ...detail
  });
  if (game.recording.events.length > 2000) {
    const oldestAttack = game.recording.events.findIndex(
      (event) => event.type === "attack"
    );
    game.recording.events.splice(oldestAttack >= 0 ? oldestAttack : 0, 1);
  }
}

function recordBattleFrame(force = false) {
  const recording = game.recording;
  if (!recording || (game.phase !== "battle" && !force)) return;
  const previous = recording.frames[recording.frames.length - 1];
  if (!force && previous && game.elapsed - previous.time < 0.5) return;
  recording.frames.push({
    time: Number(game.elapsed.toFixed(3)),
    tick: game.tick,
    units: game.units.map((unit) => [
      unit.id,
      Number(unit.pos.x.toFixed(2)),
      Number(unit.pos.z.toFixed(2)),
      Number(Math.max(0, unit.hp).toFixed(1)),
      unit.dead ? 1 : 0,
      unit.ammo,
      Number(unit.facing.x.toFixed(2)),
      Number(unit.facing.z.toFixed(2)),
      unit.type,
      unit.formation,
      unit.side
    ])
  });
  if (recording.frames.length > 10000) recording.frames.shift();
}

async function saveBattleRecord(outcome, reason) {
  if (!game.recording || game.recording.savedReplayId) return;
  recordBattleFrame(true);
  game.recording.result = {
    outcome,
    reason,
    playerSurvivors: liveUnits("player").length,
    enemySurvivors: liveUnits("enemy").length,
    playerLosses: game.casualties.player,
    enemyLosses: game.casualties.enemy
  };
  game.recording.duration = Number(game.elapsed.toFixed(2));
  const finalFrameTime =
    game.recording.frames[game.recording.frames.length - 1]?.time ?? 0;
  const deathPresentationEnd = Math.max(
    finalFrameTime,
    ...game.recording.events
      .filter((event) =>
        event.type === "death" && event.unitType === "sword"
      )
      .map((event) => event.time + 1.5)
  );
  game.recording.presentationDuration = Number(
    Math.max(game.recording.duration, deathPresentationEnd).toFixed(2)
  );
  game.recording.controls = { ...game.control };
  game.recording.agents = {
    player: boundAgentDetails("player"),
    enemy: boundAgentDetails("enemy")
  };
  game.recording.finishedAt = Date.now();
  if (!game.apiOnline) return;
  try {
    const controlKey = await getControlKey();
    const response = await fetch("/api/replays", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-snowfield-control-key": controlKey
      },
      body: JSON.stringify(game.recording)
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "回放保存失败");
    game.recording.savedReplayId = payload.replayId;
    addLog(`战斗记录已保存：${payload.replayId}`, "system");
  } catch (error) {
    addLog(`战斗记录仅保留在本地：${error.message}`, "system");
  }
}

function startBattle() {
  if (unitTotal(game.roster) === 0) {
    showToast("至少配置一名士兵");
    return;
  }

  clearBattle();
  game.phase = "battle";
  game.elapsed = 0;
  game.tick = 0;
  game.paused = false;
  game.resultShown = false;
  game.casualties = { player: 0, enemy: 0 };
  game.orders = createBattleOrders();
  game.selection = [];
  game.tempFormations = {};
  game.selectionFormation = "line";
  game.unitOrders = {
    player: new Map(),
    enemy: new Map()
  };
  game.manualControl = {
    player: new Set(),
    enemy: new Set()
  };
  game.agentSquads = createAgentSquadState();
  game.pendingCommand = null;
  targetMarker.visible = false;
  game.playerIntervention = game.control.player === "manual";
  game.cameraMode = CAMERA_MODES.COMMANDER;
  game.cameraFocus.set(0, 0, 0);
  game.lastSelectionSignature = "";
  beginBattleRecording();
  game.lastAiTick = 0;
  game.simulationAccumulator = 0;
  game.formationQuality = { player: 1, enemy: 1 };
  game.chargeMetrics = {
    player: { attempts: 0, impacts: 0, damage: 0 },
    enemy: { attempts: 0, impacts: 0, damage: 0 }
  };
  game.volleyMetrics = {
    player: { volleys: 0, shots: 0 },
    enemy: { volleys: 0, shots: 0 }
  };
  game.aiAssessment = { player: null, enemy: null };
  game.apiCursor = 0;
  game.apiSession = null;
  game.apiSessionReady = false;
  nextUnitId = 1;

  deployArmy("player", game.roster, game.formations);
  deployArmy("enemy", game.enemyRoster, game.enemyFormations);
  recordBattleFrame(true);
  game.initialStrength.player = combatants("player").reduce((sum, unit) => sum + unit.maxHp, 0);
  game.initialStrength.enemy = combatants("enemy").reduce((sum, unit) => sum + unit.maxHp, 0);
  game.focusedUnit = game.commanders.player;

  input.yaw = 0;
  input.pitch = 0.32;
  input.distance = 14;
  cameraTarget.set(0, 0, 37);
  game.cameraFocus.copy(cameraTarget);
  grid.material.opacity = 0.1;
  $("deployment").hidden = true;
  $("game-hud").hidden = false;
  $("replay-hud").hidden = true;
  $("battle-stamp").hidden = false;
  $("result-screen").hidden = true;
  $("pause-veil").hidden = true;
  $("log-lines").innerHTML = "";
  game.logs = [];
  addLog("两军已列阵。军令只改变意图，接战由士卒自行判断。", "system");
  addLog("你的主帅已上马。靠近敌军时，他会自动拔刀。", "system");
  updateHud(true);
  updateControlUi();
  updateCameraModeUi();
  updateSelectionUi();
  setPaused(false);
  beginApiBattleSession();
}

function returnToDeployment() {
  game.phase = "deploy";
  game.selection = [];
  game.tempFormations = {};
  game.agentSquads = createAgentSquadState();
  game.pendingCommand = null;
  targetMarker.visible = false;
  game.paused = false;
  game.resultShown = false;
  clearBattle();
  grid.material.opacity = 0.18;
  $("deployment").hidden = false;
  $("game-hud").hidden = true;
  $("replay-hud").hidden = true;
  $("battle-stamp").hidden = true;
  $("result-screen").hidden = true;
  $("pause-veil").hidden = true;
  $("selection-box").hidden = true;
  $("command-context").hidden = true;
  $("selection-panel").hidden = true;
  input.yaw = 0;
  input.pitch = 0.58;
  input.distance = 68;
  cameraTarget.set(0, 0, 0);
  updateDeployment();
}

function endBattle(outcome, reason) {
  if (game.phase !== "battle" || game.resultShown) return;
  recordBattleEvent("battle_end", { outcome, reason });
  cancelTargetCommand();
  targetMarker.visible = false;
  game.selection = [];
  game.pendingCommand = null;
  updateSelectionRings();
  game.resultShown = true;
  game.paused = true;
  game.phase = "result";
  game.presentationElapsed = game.elapsed;
  const titles = { victory: "胜", defeat: "败", draw: "和" };
  const eybrows = {
    victory: "VICTORY / 敌阵已破",
    defeat: "DEFEAT / 主帅落马",
    draw: "STALEMATE / 两军俱疲"
  };
  $("result-title").textContent = titles[outcome];
  $("result-eyebrow").textContent = eybrows[outcome];
  $("result-subtitle").textContent = reason;
  $("result-time").textContent = formatTime(game.elapsed);
  $("result-losses").textContent = game.casualties.player;
  $("result-kills").textContent = game.casualties.enemy;
  $("result-screen").hidden = false;
  $("pause-veil").hidden = true;
  addLog(reason, outcome === "victory" ? "player" : "enemy");
  saveBattleRecord(outcome, reason);
  publishState(true);
}

function addLog(message, side = "system") {
  game.logs.push({
    message,
    side,
    time: game.elapsed
  });
  game.logs = game.logs.slice(-7);
  recordBattleEvent("log", {
    message,
    side
  });
  const container = $("log-lines");
  container.innerHTML = "";
  for (const entry of game.logs) {
    const row = document.createElement("div");
    row.className = "log-entry";
    const time = document.createElement("time");
    time.textContent = formatTime(entry.time);
    const copy = document.createElement("span");
    const strong = document.createElement("strong");
    strong.textContent = entry.side === "player" ? "玄甲 " : entry.side === "enemy" ? "赤烬 " : "";
    copy.append(strong, document.createTextNode(entry.message));
    row.append(time, copy);
    container.append(row);
  }
}

function formatTime(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}

function recordPerformance(kind, durationMs) {
  const list = game.performance[kind];
  if (!list || !Number.isFinite(durationMs)) return;
  list.push(durationMs);
  if (list.length > 240) list.shift();
}

function performanceSummary(values) {
  if (!values || values.length === 0) {
    return { count: 0, average: 0, median: 0, p95: 0 };
  }
  const sorted = [...values].sort((first, second) => first - second);
  const average = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const median = sorted[Math.floor(sorted.length * 0.5)];
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  return {
    count: sorted.length,
    average: Number(average.toFixed(2)),
    median: Number(median.toFixed(2)),
    p95: Number(p95.toFixed(2))
  };
}

function orderFor(unit) {
  const globalOrder = resolveEffectiveOrder(game.orders[unit.side] || {}, unit);
  const individualOrder = game.unitOrders[unit.side]?.get(unit.id) || null;
  return resolveUnitOrder(
    globalOrder,
    individualOrder,
    game.manualControl[unit.side]?.has(unit.id) || false
  );
}

function nearestEnemy(unit, maxDistance = 115) {
  let closest = null;
  let closestDistance = maxDistance;
  for (const candidate of game.units) {
    if (candidate.dead || candidate.side === unit.side) continue;
    const distance = distance2D(unit.pos, candidate.pos);
    if (distance < closestDistance) {
      closest = candidate;
      closestDistance = distance;
    }
  }
  return { unit: closest, distance: closestDistance };
}

function groupContains(group, unitType) {
  if (group === "all") return true;
  if (group === "infantry") return TYPES[unitType]?.role === "infantry";
  if (group === "cavalry") return TYPES[unitType]?.role === "cavalry";
  return group === unitType;
}

function reanchorGroupAt(side, group, center, formation = "line") {
  const targets = liveUnits(side).filter((unit) =>
    unit.type !== "commander" && groupContains(group, unit.type)
  );
  if (targets.length === 0) return false;
  const facingSign = side === "player" ? 1 : -1;
  const homes = formationHomesAtCenter(targets, center, formation, facingSign);
  for (const home of homes) {
    home.unit.formation = formation;
    home.unit.home.set(home.x, 0, home.z);
    home.unit.formationTarget.set(home.x, 0, home.z);
    home.unit.formationOffset = {
      x: home.x - center.x,
      z: home.z - center.z
    };
  }
  return true;
}

function normalizeOrderTarget(target) {
  if (!target || typeof target !== "object") return null;
  const normalized = {};
  if (Number.isFinite(target.x) && Number.isFinite(target.z)) {
    normalized.x = Number(target.x);
    normalized.z = Number(target.z);
  }
  if (typeof target.priority === "string") normalized.priority = target.priority;
  if (typeof target.type === "string") normalized.type = target.type;
  if (Number.isFinite(target.radius)) normalized.radius = Number(target.radius);
  if (Number.isFinite(target.unitId)) normalized.unitId = Number(target.unitId);
  return Object.keys(normalized).length > 0 ? normalized : null;
}

function issueOrder(side, group, action, target = null, silent = false, metadata = {}) {
  if (!GROUP_NAMES[group] || !ACTION_NAMES[action]) return false;
  if (!["player", "enemy"].includes(side)) return false;
  const normalizedTarget = normalizeOrderTarget(target);
  const commandedCommander = game.commanders[side];
  if (group === "commander") {
    if (!commandedCommander || commandedCommander.dead) return false;
    if (!["move", "hold", "follow", "regroup"].includes(action)) return false;
    if (
      action === "move" &&
      (!normalizedTarget ||
        !Number.isFinite(normalizedTarget.x) ||
        !Number.isFinite(normalizedTarget.z))
    ) return false;
  }
  const previousOrder = game.orders[side]?.[group] || null;
  const version = ++game.nextOrderVersion;
  const storedVersionedOrder = setVersionedOrder(
    game.orders[side],
    group,
    action,
    normalizedTarget,
    version,
    game.elapsed
  );
  if (storedVersionedOrder) {
    Object.assign(game.orders[side][group], {
      source: metadata.source || "player",
      ...(metadata.agentId ? { agentId: metadata.agentId } : {}),
      ...(metadata.commandId ? { commandId: metadata.commandId } : {}),
      ...(metadata.clientOrderId ? { clientOrderId: metadata.clientOrderId } : {}),
      ...(metadata.agentProtocolVersion
        ? { agentProtocolVersion: metadata.agentProtocolVersion }
        : {})
    });
  } else if (group === "commander") {
    game.orders[side][group] = {
      action,
      target: normalizedTarget,
      version,
      issuedAt: game.elapsed,
      source: metadata.source || "player",
      ...(metadata.agentId ? { agentId: metadata.agentId } : {}),
      ...(metadata.commandId ? { commandId: metadata.commandId } : {}),
      ...(metadata.clientOrderId ? { clientOrderId: metadata.clientOrderId } : {}),
      ...(metadata.agentProtocolVersion
        ? { agentProtocolVersion: metadata.agentProtocolVersion }
        : {})
    };
  }
  if (
    group === "commander" &&
    previousOrder?.commandId &&
    previousOrder.commandId !== metadata.commandId
  ) {
    recordBattleEvent("command_overwritten", {
      side,
      group,
      commandId: previousOrder.commandId,
      byCommandId: metadata.commandId || null,
      reason: "superseded"
    });
  }
  const recordedCommand = {
    side,
    group,
    action,
    target: normalizedTarget,
    version,
    source: metadata.source || "player",
    ...metadata
  };
  if (game.recording) {
    game.recording.commands.push({
      time: Number(game.elapsed.toFixed(3)),
      tick: game.tick,
      ...recordedCommand
    });
    if (game.recording.commands.length > 5000) {
      game.recording.commands.shift();
    }
  }
  recordBattleEvent("command", recordedCommand);
  if (action === "volley") {
    game.volleyMetrics[side].volleys += 1;
    recordBattleEvent("volley", {
      side,
      group,
      target: normalizedTarget
    });
  }

  if (action === "move" && normalizedTarget &&
    Number.isFinite(normalizedTarget.x) && Number.isFinite(normalizedTarget.z)) {
    reanchorGroupAt(side, group, normalizedTarget, "line");
  } else if (action === "regroup") {
    const commander = game.commanders[side];
    const center = normalizedTarget &&
      Number.isFinite(normalizedTarget.x) &&
      Number.isFinite(normalizedTarget.z)
      ? normalizedTarget
      : (commander && !commander.dead
          ? { x: commander.pos.x, z: commander.pos.z }
          : null);
    if (center) reanchorGroupAt(side, group, center, "line");
  }

  if (group === "commander") {
    if (action === "move") {
      commandedCommander.followArmy = false;
      commandedCommander.externalDestination = new THREE.Vector3(
        normalizedTarget.x,
        0,
        normalizedTarget.z
      );
    } else if (action === "follow" || action === "regroup") {
      commandedCommander.followArmy = true;
      commandedCommander.externalDestination = null;
    } else {
      commandedCommander.followArmy = false;
      commandedCommander.externalDestination = null;
    }
    recordBattleEvent("command_dispatched", {
      side,
      group,
      action,
      target: normalizedTarget,
      commandId: metadata.commandId || null,
      clientOrderId: metadata.clientOrderId || null
    });
    recordBattleEvent("command_executing", {
      side,
      group,
      action,
      target: normalizedTarget,
      commandId: metadata.commandId || null,
      clientOrderId: metadata.clientOrderId || null
    });
  }

  if (!silent) {
    const label = side === "player" ? "我方" : "敌方";
    addLog(`${label}${GROUP_NAMES[group]}：${ACTION_NAMES[action]}`, side);
    if (side === "player") flashOrder(`${GROUP_NAMES[group]} · ${ACTION_NAMES[action]}`);
  }
  return true;
}

function setControl(side, mode) {
  if (!["player", "enemy"].includes(side)) return false;
  const allowed = side === "enemy"
    ? ["cpu", "external"]
    : ["manual", "cpu", "external"];
  if (!allowed.includes(mode)) return false;
  game.control[side] = mode;
  if (side === "player") {
    game.playerIntervention = mode === "manual";
    for (const id of [...game.manualControl.player]) {
      game.unitOrders.player.delete(id);
    }
    game.manualControl.player.clear();
  }
  recordBattleEvent("control", { side, mode });
  updateControlUi();
  if (mode === "external") refreshAgentSessions(true);
  const sideName = side === "player" ? "我方" : "敌方";
  const modeName = mode === "external"
    ? "Agent / API 外部控制"
    : mode === "cpu"
      ? "电脑统御"
      : "主帅手令";
  addLog(`${sideName}已切换为${modeName}。`, side);
  return true;
}

function setFormation(side, group, formation, source = "player") {
  if (!["player", "enemy"].includes(side) || !FORMATIONS[formation]) return false;
  const targets = [];
  for (const unit of liveUnits(side)) {
    if (unit.type !== "commander" && groupContains(group, unit.type)) {
      targets.push(unit);
    }
  }
  if (targets.length === 0) return false;

  const currentCenter = targets.reduce((center, unit) => {
    center.x += unit.pos.x;
    center.z += unit.pos.z;
    return center;
  }, { x: 0, z: 0 });
  currentCenter.x /= targets.length;
  currentCenter.z /= targets.length;
  const facingSign = side === "player" ? 1 : -1;
  const assignments = assignFormationHomes(targets, formation, facingSign);
  for (const assignment of assignments) {
    assignment.unit.formation = formation;
    assignment.unit.home.set(assignment.x, 0, assignment.z);
    assignment.unit.formationTarget.set(assignment.x, 0, assignment.z);
    assignment.unit.formationOffset = {
      x: assignment.x - currentCenter.x,
      z: assignment.z - currentCenter.z
    };
  }
  recordBattleEvent("formation", { side, group, formation, source });
  if (game.recording) {
    game.recording.commands.push({
      time: Number(game.elapsed.toFixed(3)),
      tick: game.tick,
      side,
      group,
      type: "formation",
      formation,
      source
    });
  }
  addLog(`${side === "player" ? "我方" : "敌方"}${GROUP_NAMES[group]}改列${FORMATIONS[formation]}。`, side);
  return true;
}

function flashOrder(text) {
  const element = $("order-flash");
  element.textContent = text;
  element.classList.add("show");
  game.orderFlashTimer = 1.25;
}

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 1800);
}

function setPaused(paused) {
  if (game.phase !== "battle") return;
  game.paused = paused;
  $("pause-veil").hidden = !paused;
  $("pause-button").textContent = paused ? "▶" : "Ⅱ";
  if (paused) publishState(true);
}

function updateControlUi() {
  const enemySwitch = $("enemy-mode-switch");
  const playerSwitch = $("player-mode-switch");
  enemySwitch.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === game.control.enemy);
  });
  playerSwitch.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === game.control.player);
  });
  $("enemy-doctrine-label").textContent =
    game.control.enemy === "external" ? "外部 Agent · 等待军令" : "赤烬中军 · 自适应";
  $("enemy-ai-note").textContent =
    game.control.enemy === "external"
      ? "电脑统御已关闭。命令桥正等待外部 Agent 的军令。"
      : "中军正在观察两翼与接敌距离。";
  renderAgentBindings();
  updateCameraModeUi();
  updateSelectionUi();
}

function selectedUnitObjects() {
  const selected = new Set(game.selection);
  return game.units.filter((unit) =>
    selected.has(unit.id) &&
    unit.side === "player" &&
    unit.type !== "commander" &&
    !unit.dead
  );
}

function selectionCenter() {
  const units = selectedUnitObjects();
  if (units.length === 0) return null;
  return units.reduce((center, unit) => {
    center.x += unit.pos.x;
    center.z += unit.pos.z;
    return center;
  }, { x: 0, z: 0 });
}

function updateSelectionRings() {
  const selected = new Set(game.selection);
  for (const unit of game.units) {
    if (unit.selectionRing) {
      unit.selectionRing.visible = selected.has(unit.id) && !unit.dead;
    }
  }
}

function setSelection(ids, mode = "replace") {
  const friendly = new Set(game.units.filter((unit) =>
    unit.side === "player" &&
    unit.type !== "commander" &&
    !unit.dead
  ).map((unit) => unit.id));
  const filtered = ids.filter((id) => friendly.has(id));
  game.selection = applySelection(game.selection, filtered, mode);
  game.selection = cleanupSelection(game.selection, game.units);
  if (
    game.cameraMode === CAMERA_MODES.SELECTION &&
    game.selection.length === 0
  ) {
    game.cameraMode = CAMERA_MODES.FREE;
    game.cameraFocus.copy(cameraTarget);
  }
  updateSelectionRings();
  updateSelectionUi();
  return game.selection;
}

function updateSelectionUi() {
  if (!["battle", "result"].includes(game.phase)) {
    $("selection-panel").hidden = true;
    $("command-context").hidden = true;
    $("command-dock").hidden = false;
    return;
  }
  game.selection = cleanupSelection(game.selection, game.units);
  game.tempFormations = cleanupFormations(game.tempFormations, game.units);
  game.agentSquads = cleanupAgentSquads(game.agentSquads, game.units);
  const units = selectedUnitObjects();
  const hasSelection = units.length > 0;
  $("selection-panel").hidden = !hasSelection;
  $("command-context").hidden = !hasSelection;
  $("command-dock").hidden = hasSelection;
  if (!hasSelection) {
    updateSelectionRings();
    return;
  }
  const counts = selectionSummary(game.selection, game.units, game.tempFormations);
  const typeLabels = Object.entries(counts.counts)
    .filter(([, count]) => count > 0)
    .map(([type, count]) => `${TYPES[type].name.replace("兵", "")}×${count}`)
    .join(" · ");
  $("selection-count").textContent = `选中 ${units.length} 人`;
  $("selection-types").textContent = typeLabels;
  const selectedOrder = orderFor(units[0]);
  $("selection-order").textContent = selectedOrder
    ? UNIT_COMMAND_LABELS[selectedOrder.action] ||
      ACTION_NAMES[selectedOrder.action] ||
      selectedOrder.action
    : "自主";
  $("selection-formation").textContent =
    FORMATIONS[game.selectionFormation] || game.selectionFormation;
  $("selection-center").textContent = counts.center
    ? `${counts.center.x.toFixed(1)}, ${counts.center.z.toFixed(1)}`
    : "—";
  for (const button of document.querySelectorAll("[data-formation-slot]")) {
    const slot = Number(button.dataset.formationSlot);
    button.classList.toggle("saved", Boolean(game.tempFormations[slot]?.length));
    button.title = game.tempFormations[slot]?.length
      ? `编队 ${slot}：${game.tempFormations[slot].length} 人`
      : `编队 ${slot} 未保存`;
  }
  const controlledExternally = game.control.player !== "manual";
  $("intervention-toggle").disabled = !controlledExternally;
  $("intervention-toggle").classList.toggle(
    "active",
    controlledExternally && game.playerIntervention
  );
  $("intervention-toggle").textContent = controlledExternally
    ? game.playerIntervention
      ? "恢复托管"
      : "临时人工接管"
    : "玩家手令";
  $("intervention-state").textContent = controlledExternally
    ? game.playerIntervention
      ? "选中单位由玩家锁定"
      : "仅观察与选择"
    : "当前为玩家控制";
  updateSelectionRings();
}

function setCameraMode(mode) {
  if (!Object.values(CAMERA_MODES).includes(mode)) return false;
  if (mode === CAMERA_MODES.SELECTION && game.selection.length === 0) {
    showToast("先选择一支部队");
    return false;
  }
  if (mode === CAMERA_MODES.FREE) {
    game.cameraFocus.copy(cameraTarget);
  } else if (mode === CAMERA_MODES.SELECTION) {
    const center = selectionCenter();
    if (center) game.cameraFocus.set(center.x, 0, center.z);
  }
  game.cameraMode = mode;
  updateCameraModeUi();
  return true;
}

function updateCameraModeUi() {
  for (const button of document.querySelectorAll("[data-camera-mode]")) {
    button.classList.toggle("active", button.dataset.cameraMode === game.cameraMode);
  }
  const labels = {
    commander: "跟随主帅",
    free: "自由战场",
    selection: "跟随选中部队"
  };
  $("camera-mode-label").textContent = labels[game.cameraMode] || "自由战场";
}

function focusSelectedOrCommander() {
  if (game.selection.length > 0) {
    setCameraMode(CAMERA_MODES.SELECTION);
  } else {
    setCameraMode(CAMERA_MODES.COMMANDER);
  }
}

function resetCameraView() {
  game.cameraMode = CAMERA_MODES.FREE;
  game.cameraFocus.set(0, 0, 0);
  cameraTarget.set(0, 0, 0);
  input.yaw = 0;
  input.pitch = 0.62;
  input.distance = 72;
  updateCameraModeUi();
}

function projectedUnits(side = "player", includeCommander = false) {
  const rect = renderer.domElement.getBoundingClientRect();
  const projected = [];
  for (const unit of game.units) {
    if (unit.dead || !unit.visual.visible) continue;
    if (unit.side !== side) continue;
    if (!includeCommander && unit.type === "commander") continue;
    const height = unit.type === "commander" || unit.hasHorse ? 1.55 : 1.08;
    const point = unit.pos.clone();
    point.y += height;
    point.project(camera);
    if (point.z < -1 || point.z > 1) continue;
    projected.push({
      id: unit.id,
      x: (point.x * 0.5 + 0.5) * rect.width,
      y: (-point.y * 0.5 + 0.5) * rect.height,
      visible: point.x >= -1 && point.x <= 1 && point.y >= -1 && point.y <= 1,
      dead: unit.dead,
      type: unit.type,
      side: unit.side
    });
  }
  return projected;
}

function pickUnitAtScreen(point, side, includeCommander = true) {
  const match = nearestProjectedUnit(
    point,
    projectedUnits(side, includeCommander),
    18
  );
  return match ? game.units.find((unit) => unit.id === match.id && !unit.dead) : null;
}

function groundPointAtScreen(point) {
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    (point.x / rect.width) * 2 - 1,
    -(point.y / rect.height) * 2 + 1
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, camera);
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(plane, hit)) return null;
  return {
    x: clamp(hit.x, -86, 86),
    z: clamp(hit.z, -86, 86)
  };
}

function showTargetMarker(target) {
  if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.z)) {
    targetMarker.visible = false;
    return;
  }
  targetMarker.position.set(target.x, 0.04, target.z);
  targetMarker.visible = true;
}

function reanchorUnitsAt(units, target, formation) {
  if (!units.length || !target) return;
  const homes = formationHomesAtCenter(
    units,
    target,
    formation,
    units[0]?.side === "enemy" ? -1 : 1
  );
  for (const home of homes) {
    home.unit.home.set(home.x, 0, home.z);
    home.unit.formationTarget.set(home.x, 0, home.z);
    home.unit.formationOffset = {
      x: home.x - target.x,
      z: home.z - target.z
    };
  }
}

function executeUnitFormation({
  side,
  unitIds,
  formation,
  source = "player",
  agentId = null,
  allowManual = false
}) {
  if (!FORMATIONS[formation] || !Array.isArray(unitIds) || unitIds.length === 0) {
    return { ok: false, code: "INVALID_FORMATION" };
  }
  const units = unitIds
    .map((unitId) => game.units.find((unit) => unit.id === unitId))
    .filter(Boolean);
  if (units.length !== unitIds.length) {
    return { ok: false, code: "INVALID_UNIT_ID" };
  }
  if (units.some((unit) =>
    unit.side !== side ||
    unit.dead ||
    unit.type === "commander"
  )) {
    return { ok: false, code: "INVALID_UNIT" };
  }
  if (
    !allowManual &&
    units.some((unit) => game.manualControl[side]?.has(unit.id))
  ) {
    return { ok: false, code: "UNIT_MANUAL_CONTROLLED" };
  }
  const center = units.reduce((sum, unit) => {
    sum.x += unit.pos.x;
    sum.z += unit.pos.z;
    return sum;
  }, { x: 0, z: 0 });
  center.x /= units.length;
  center.z /= units.length;
  const homes = formationHomesAtCenter(
    units,
    center,
    formation,
    side === "player" ? 1 : -1
  );
  for (const home of homes) {
    home.unit.formation = formation;
    home.unit.home.set(home.x, 0, home.z);
    home.unit.formationTarget.set(home.x, 0, home.z);
    home.unit.formationOffset = {
      x: home.x - center.x,
      z: home.z - center.z
    };
  }
  if (side === "player" && source === "player") {
    game.selectionFormation = formation;
  }
  recordBattleEvent("formation", {
    side,
    group: source === "player" ? "selection" : "unit_set",
    formation,
    unitIds: units.map((unit) => unit.id),
    source,
    agentId
  });
  return { ok: true, unitIds: units.map((unit) => unit.id) };
}

function executeUnitCommand({
  side,
  unitIds,
  action,
  target = null,
  source = "player",
  agentId = null,
  allowManual = false,
  formation = null,
  lockPlayer = false
}) {
  const profile = UNIT_COMMANDS[action];
  if (!profile || !Array.isArray(unitIds) || unitIds.length === 0) {
    return { ok: false, code: "INVALID_UNIT_COMMAND" };
  }
  const requestedUnits = unitIds.map((unitId) =>
    game.units.find((unit) => unit.id === unitId)
  );
  if (requestedUnits.some((unit) => !unit)) {
    return { ok: false, code: "INVALID_UNIT_ID" };
  }
  if (requestedUnits.some((unit) =>
    unit.side !== side ||
    unit.dead ||
    unit.type === "commander"
  )) {
    return { ok: false, code: "INVALID_UNIT" };
  }
  if (
    !allowManual &&
    requestedUnits.some((unit) => game.manualControl[side]?.has(unit.id))
  ) {
    return { ok: false, code: "UNIT_MANUAL_CONTROLLED" };
  }
  let commandsUnits = requestedUnits;
  if (["volley", "fireAtWill", "ceasefire"].includes(action)) {
    commandsUnits = commandsUnits.filter((unit) =>
      (unit.type === "archer" || unit.type === "horsearcher") &&
      unit.ammo > 0
    );
    if (commandsUnits.length === 0) {
      return { ok: false, code: "NO_RANGED_UNITS" };
    }
  }
  if (["protect"].includes(action)) {
    const ally = target?.unitId
      ? game.units.find((unit) =>
          unit.id === target.unitId && unit.side === side && !unit.dead
        )
      : null;
    if (!ally) {
      return { ok: false, code: "INVALID_TARGET_UNIT" };
    }
  }
  if (["focus", "pursue"].includes(action)) {
    const enemy = target?.unitId
      ? game.units.find((unit) =>
          unit.id === target.unitId && unit.side !== side && !unit.dead
        )
      : null;
    if (!enemy) return { ok: false, code: "INVALID_TARGET_UNIT" };
  }
  if (
    action === "prioritize" &&
    (!target?.priority || target.priority === "nearest")
  ) {
    return { ok: false, code: "INVALID_PRIORITY_TARGET" };
  }
  const version = ++game.nextOrderVersion;
  const center = commandsUnits.reduce((sum, unit) => {
    sum.x += unit.pos.x;
    sum.z += unit.pos.z;
    return sum;
  }, { x: 0, z: 0 });
  center.x /= commandsUnits.length;
  center.z /= commandsUnits.length;
  const normalizedTarget = target ? { ...target } : null;
  if (
    normalizedTarget &&
    Number.isFinite(normalizedTarget.x) &&
    Number.isFinite(normalizedTarget.z)
  ) {
    if (["move", "advance", "attackMove", "retreat", "regroup", "defendArea"].includes(action)) {
      reanchorUnitsAt(
        commandsUnits,
        normalizedTarget,
        formation || commandsUnits[0]?.formation || "line"
      );
    }
  } else if (action === "holdPosition" || action === "stopPursuit") {
    for (const unit of commandsUnits) {
      unit.home.copy(unit.pos);
      unit.formationTarget.copy(unit.pos);
      unit.formationOffset = { x: 0, z: 0 };
    }
  }
  const direction = center && normalizedTarget
    ? {
        x: normalizedTarget.x - center.x,
        z: normalizedTarget.z - center.z
      }
    : null;
  if (direction) {
    const length = Math.hypot(direction.x, direction.z);
    if (length > 0.001) {
      direction.x /= length;
      direction.z /= length;
    }
  }
  const order = createUnitOrder({
    unitIds: commandsUnits.map((unit) => unit.id),
    action,
    target: normalizedTarget,
    targetUnitId: normalizedTarget?.unitId || null,
    version,
    source: "player",
    issuedAt: game.elapsed,
    formation: formation || commandsUnits[0]?.formation || "line",
    direction
  });
  order.source = source;
  order.agentId = agentId;
  order.locked = source === "player";
  for (const unit of commandsUnits) {
    game.unitOrders[side].set(unit.id, order);
    if (lockPlayer && side === "player") {
      game.manualControl.player.add(unit.id);
    }
  }
  recordBattleEvent("unit_command", {
    side,
    unitIds: order.unitIds,
    action,
    target: normalizedTarget,
    version,
    source,
    agentId
  });
  if (game.recording) {
    game.recording.commands.push({
      time: Number(game.elapsed.toFixed(3)),
      tick: game.tick,
      ...order
    });
  }
  return {
    ok: true,
    order,
    unitIds: order.unitIds,
    formation: order.formation
  };
}

function applySelectedFormation(formation) {
  if (!FORMATIONS[formation] || game.selection.length === 0) return false;
  const result = executeUnitFormation({
    side: "player",
    unitIds: game.selection,
    formation,
    source: "player",
    allowManual: true
  });
  if (!result.ok) {
    showToast("当前选择无法调整阵型");
    return false;
  }
  updateSelectionUi();
  showToast(`选中部队改为${FORMATIONS[formation]}`);
  return true;
}

function issueSelectedUnitCommand(action, target = null) {
  const profile = UNIT_COMMANDS[action];
  if (!profile) return false;
  if (!selectedUnitObjects().length) {
    showToast("没有可指挥的选中单位");
    return false;
  }
  if (game.control.player !== "manual" && !game.playerIntervention) {
    showToast("当前为观察模式，请先启用临时人工接管");
    return false;
  }
  const result = executeUnitCommand({
    side: "player",
    unitIds: game.selection,
    action,
    target,
    source: "player",
    allowManual: true,
    formation: game.selectionFormation,
    lockPlayer: true
  });
  if (!result.ok) {
    const messages = {
      NO_RANGED_UNITS: "选中单位中没有可射击的弓兵",
      INVALID_TARGET_UNIT: action === "protect"
        ? "必须选择一名存活友军作为保护目标"
        : "必须选择合法敌方目标",
      INVALID_PRIORITY_TARGET: "请先选择优先兵种"
    };
    showToast(messages[result.code] || "单位军令无效");
    return false;
  }
  game.playerIntervention = true;
  if (
    result.order.target &&
    Number.isFinite(result.order.target.x) &&
    Number.isFinite(result.order.target.z)
  ) {
    showTargetMarker(result.order.target);
  }
  showToast(
    `${UNIT_COMMAND_LABELS[action]} · ${result.unitIds.length} 人`
  );
  updateSelectionUi();
  return true;
}

function setIntervention(enabled) {
  const external = game.control.player !== "manual";
  if (!external) {
    game.playerIntervention = false;
    updateSelectionUi();
    return false;
  }
  game.playerIntervention = Boolean(enabled);
  if (!enabled) {
    for (const id of [...game.manualControl.player]) {
      game.unitOrders.player.delete(id);
    }
    game.manualControl.player.clear();
  }
  updateSelectionUi();
  showToast(enabled ? "已启用临时人工接管" : "选中单位已恢复托管");
  return true;
}

function saveSelectedFormation(slot) {
  try {
    game.tempFormations = saveFormation(
      game.tempFormations,
      slot,
      game.selection
    );
    showToast(`已保存临时编队 ${slot}`);
    updateSelectionUi();
    return true;
  } catch (error) {
    showToast(error.message);
    return false;
  }
}

function recallFormation(slot) {
  const ids = game.tempFormations[slot] || [];
  if (ids.length === 0) return false;
  setSelection(ids, "replace");
  showToast(`已选择编队 ${slot}`);
  return true;
}

function dissolveSelectedFormation() {
  for (const [slot, ids] of Object.entries(game.tempFormations)) {
    const overlap = ids.some((id) => game.selection.includes(id));
    if (overlap) delete game.tempFormations[slot];
  }
  updateSelectionUi();
  showToast("包含当前选择的临时编队已解散");
}

function startTargetCommand(action) {
  const profile = UNIT_COMMANDS[action];
  if (!profile) return false;
  if (!selectedUnitObjects().length) return false;
  if (game.control.player !== "manual" && !game.playerIntervention) {
    showToast("当前为观察模式，请先启用临时人工接管");
    return false;
  }
  if (action === "prioritize") {
    return issueSelectedUnitCommand(action, {
      priority: game.preferredTargetType
    });
  }
  if (profile.target === "none") {
    return issueSelectedUnitCommand(action);
  }
  game.pendingCommand = {
    action,
    targetType: profile.target
  };
  $("target-command-banner").hidden = false;
  $("target-command-banner").textContent =
    `${UNIT_COMMAND_LABELS[action]} · 点击${profile.target === "enemy" ? "敌方单位" : profile.target === "ally" ? "友军" : "战场位置"} · Esc 取消`;
  renderer.domElement.style.cursor = "crosshair";
  return true;
}

function cancelTargetCommand() {
  if (!game.pendingCommand) return false;
  game.pendingCommand = null;
  $("target-command-banner").hidden = true;
  renderer.domElement.style.cursor = "default";
  return true;
}

function resolveTargetCommand(point) {
  const pending = game.pendingCommand;
  if (!pending) return;
  let target = null;
  if (pending.targetType === "enemy" || pending.targetType === "ally") {
    const unit = pickUnitAtScreen(
      point,
      pending.targetType === "enemy" ? "enemy" : "player",
      true
    );
    if (!unit) {
      showToast("未命中合法单位");
      return;
    }
    target = { unitId: unit.id, x: unit.pos.x, z: unit.pos.z };
  } else {
    target = groundPointAtScreen(point);
    if (!target) return;
    target.radius = pending.action === "defendArea" ? 14 : 10;
  }
  if (issueSelectedUnitCommand(pending.action, target)) {
    cancelTargetCommand();
    showTargetMarker(target);
  }
}

function renderAgentBindings() {
  for (const side of ["player", "enemy"]) {
    const select = $(`${side}-agent-select`);
    const status = $(`${side}-agent-status`);
    const agents = game.agentSessions.agents
      .filter((agent) => agent.side === side)
      .sort((first, second) =>
        Number(second.bound) - Number(first.bound) ||
        Number(second.status === "online") - Number(first.status === "online")
      );
    const currentValue = game.agentSessions.bindings[side] ||
      agents.find((agent) => agent.bound)?.agentId ||
      agents.find((agent) => agent.status === "online")?.agentId ||
      "";
    select.replaceChildren(new Option("未绑定", ""));
    for (const agent of agents) {
      select.add(new Option(`${agent.name} · ${agent.version}`, agent.agentId));
    }
    select.value = currentValue;
    select.disabled = game.control[side] !== "external" || agents.length === 0;
    const selected = agents.find((agent) => agent.agentId === currentValue);
    status.classList.remove("online", "error");
    if (!selected) {
      status.textContent = game.control[side] === "external"
        ? "等待 Agent 注册"
        : "等待外部接管";
    } else {
      status.classList.toggle("online", selected.status === "online");
      status.classList.toggle("error", Boolean(selected.lastError));
      const lastOrder = selected.lastOrderAt
        ? new Date(selected.lastOrderAt).toLocaleTimeString("zh-CN", {
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit"
          })
        : "尚无";
      const lastDecision = selected.lastDecisionAt
        ? new Date(selected.lastDecisionAt).toLocaleTimeString("zh-CN", {
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit"
          })
        : "尚无";
      status.textContent = selected.lastError
        ? `${selected.status} · ${selected.lastError}`
        : `${selected.status} · 决策 ${lastDecision}` +
          `${Number.isFinite(selected.lastDecisionMs) ? ` (${selected.lastDecisionMs.toFixed(0)}ms)` : ""}` +
          ` · 军令 ${lastOrder}`;
    }
  }
}

async function refreshAgentSessions(force = false) {
  if (!game.apiOnline || agentRefreshInFlight) return;
  if (!force && performance.now() - game.lastAgentRefresh < 1800) return;
  game.lastAgentRefresh = performance.now();
  agentRefreshInFlight = true;
  try {
    const response = await fetch("/api/agent/v1/sessions", { cache: "no-store" });
    if (!response.ok) throw new Error(`Agent registry returned ${response.status}`);
    const payload = await response.json();
    const previousAgents = new Map(
      game.agentSessions.agents.map((agent) => [agent.agentId, agent])
    );
    game.agentSessions = {
      agents: payload.agents || [],
      bindings: payload.bindings || { player: null, enemy: null }
    };
    if (game.recording && game.phase === "battle") {
      for (const agent of game.agentSessions.agents) {
        const previous = previousAgents.get(agent.agentId);
        const previousStatus = previous?.status;
        if (agent.lastError && agent.lastError !== previous?.lastError) {
          recordBattleEvent("command_rejected", {
            side: agent.side,
            agentId: agent.agentId,
            agentName: agent.name,
            reason: agent.lastError
          });
        }
        if (
          Number.isFinite(agent.lastDecisionMs) &&
          agent.lastDecisionMs !== previous?.lastDecisionMs
        ) {
          recordPerformance("agentDecision", agent.lastDecisionMs);
        }
        if (previousStatus === "online" && agent.status !== "online") {
          recordBattleEvent("agent_disconnect", {
            side: agent.side,
            agentId: agent.agentId,
            agentName: agent.name
          });
        } else if (previousStatus && previousStatus !== "online" && agent.status === "online") {
          recordBattleEvent("agent_reconnect", {
            side: agent.side,
            agentId: agent.agentId,
            agentName: agent.name
          });
        }
      }
    }
    renderAgentBindings();
  } catch (error) {
    game.agentSessions.agents = [];
    game.agentSessions.bindings = { player: null, enemy: null };
    for (const side of ["player", "enemy"]) {
      const status = $(`${side}-agent-status`);
      status.textContent = `Agent 服务不可用 · ${error.message}`;
      status.classList.add("error");
    }
  } finally {
    agentRefreshInFlight = false;
  }
}

async function bindAgent(side, agentId) {
  if (!agentId || !game.apiOnline) return false;
  try {
    const controlKey = await getControlKey();
    const response = await fetch("/api/agent/v1/bind", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-snowfield-protocol": "1",
        "x-snowfield-control-key": controlKey
      },
      body: JSON.stringify({ side, agentId })
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "绑定失败");
    game.agentSessions = {
      agents: payload.agents || [],
      bindings: payload.bindings || { player: null, enemy: null }
    };
    renderAgentBindings();
    showToast(`${side === "player" ? "我方" : "敌方"}已绑定 ${agentId}`);
    return true;
  } catch (error) {
    showToast(`Agent 绑定失败：${error.message}`);
    return false;
  }
}

function handleCommand(key) {
  if (game.phase !== "battle" || game.paused) return;
  if (game.control.player !== "manual") {
    showToast(game.control.player === "cpu" ? "我方已由电脑统御" : "我方已交托管，等待外部军令");
    return;
  }
  const commands = {
    "1": ["infantry", "charge"],
    "2": ["archer", "volley"],
    "3": ["infantry", "hold"],
    "4": ["cavalry", "flank"],
    "5": ["all", "follow"],
    "6": ["all", "regroup"]
  };
  if (commands[key]) issueOrder("player", ...commands[key]);
}

function getPlayerMoveVector() {
  const forward = new THREE.Vector3(-Math.sin(input.yaw), 0, -Math.cos(input.yaw));
  const right = new THREE.Vector3(Math.cos(input.yaw), 0, -Math.sin(input.yaw));
  const direction = new THREE.Vector3();
  if (input.keys.has("KeyW") || input.keys.has("ArrowUp")) direction.add(forward);
  if (input.keys.has("KeyS") || input.keys.has("ArrowDown")) direction.sub(forward);
  if (input.keys.has("KeyD") || input.keys.has("ArrowRight")) direction.add(right);
  if (input.keys.has("KeyA") || input.keys.has("ArrowLeft")) direction.sub(right);
  if (direction.lengthSq() > 0) direction.normalize();
  return direction;
}

function updateAI(dt) {
  if (game.control.player !== "cpu" && game.control.enemy !== "cpu") return;
  game.lastAiTick += dt;
  if (game.lastAiTick < 2.2) return;
  game.lastAiTick = 0;

  for (const side of ["player", "enemy"]) {
    if (game.control[side] !== "cpu") continue;
    const plan = planCpuTactics({
      units: game.units,
      side,
      elapsed: game.elapsed,
      formationQuality: game.formationQuality[side]
    });
    game.aiAssessment[side] = plan.assessment;
    for (const command of plan.commands) {
      if (command.type === "formation") {
        const matches = liveUnits(side).filter((unit) =>
          unit.type !== "commander" && groupContains(command.group, unit.type)
        );
        if (matches.length > 0 && matches.every((unit) => unit.formation === command.formation)) {
          continue;
        }
        setFormation(side, command.group, command.formation, "cpu");
        continue;
      }
      const existing = game.orders[side][command.group];
      const sameTarget = JSON.stringify(existing?.target || null) ===
        JSON.stringify(command.target || null);
      if (existing?.action === command.action && sameTarget) continue;
      issueOrder(
        side,
        command.group,
        command.action,
        command.target || null,
        true,
        { source: "cpu" }
      );
    }

    const commander = game.commanders[side];
    if (commander && !commander.dead) {
      const enemyCenters = plan.assessment.enemy.centers;
      const nearestCenter = Object.values(enemyCenters)
        .filter(Boolean)
        .sort((first, second) =>
          Math.hypot(first.x - commander.pos.x, first.z - commander.pos.z) -
          Math.hypot(second.x - commander.pos.x, second.z - commander.pos.z)
        )[0];
      if (nearestCenter) {
        commander.aiTarget = new THREE.Vector3(
          nearestCenter.x,
          0,
          nearestCenter.z
        );
      }
    }
  }
}

function updateCommander(unit, dt) {
  if (!unit || unit.dead) return new THREE.Vector3();
  if (unit.side === "player" && game.control.player === "manual") {
    const move = getPlayerMoveVector();
    const sprinting = input.keys.has("ShiftLeft") || input.keys.has("ShiftRight");
    moveUnitByDirection(unit, move, dt, sprinting ? 1.45 : 1);
    return move;
  }

  if (game.control[unit.side] === "external") {
    const move = new THREE.Vector3();
    if (unit.followArmy && !unit.externalDestination) {
      const army = liveUnits(unit.side).filter((candidate) =>
        candidate.type !== "commander"
      );
      if (army.length > 0) {
        const center = army.reduce((sum, candidate) => {
          sum.x += candidate.pos.x;
          sum.z += candidate.pos.z;
          return sum;
        }, { x: 0, z: 0 });
        center.x /= army.length;
        center.z /= army.length;
        const direction = new THREE.Vector3(center.x, 0, center.z).sub(unit.pos);
        if (direction.length() > 7) move.copy(direction.normalize());
      }
    } else if (unit.externalDestination) {
      const destinationDirection = unit.externalDestination.clone().sub(unit.pos);
      if (destinationDirection.length() > 1.5) {
        move.copy(destinationDirection.normalize());
      } else {
        const activeCommanderOrder = game.orders[unit.side]?.commander;
        if (activeCommanderOrder?.commandId) {
          recordBattleEvent("command_completed", {
            side: unit.side,
            group: "commander",
            action: activeCommanderOrder.action,
            target: activeCommanderOrder.target || null,
            commandId: activeCommanderOrder.commandId,
            clientOrderId: activeCommanderOrder.clientOrderId || null,
            reason: "target_reached"
          });
        }
        unit.externalDestination = null;
        move.set(0, 0, 0);
      }
    }
    moveUnitByDirection(unit, move, dt, 1);
    return move;
  }

  const potentialTarget = unit.target;
  if (potentialTarget && !potentialTarget.dead && distance2D(unit.pos, potentialTarget.pos) < 48) {
    const direction = potentialTarget.pos.clone().sub(unit.pos).setY(0);
    const distance = direction.length();
    direction.normalize();
    if (distance > unit.meleeRange * 0.92) moveUnitByDirection(unit, direction, dt, 0.62);
    else unit.velocity.multiplyScalar(0.9);
    return direction;
  }

  if (unit.aiTarget) {
    const direction = unit.aiTarget.clone().sub(unit.pos).setY(0);
    if (direction.length() > 3) {
      direction.normalize();
      moveUnitByDirection(unit, direction, dt, 0.5);
      return direction;
    }
  }
  unit.velocity.multiplyScalar(0.9);
  return new THREE.Vector3(0, 0, 0);
}

function moveUnitByDirection(unit, direction, dt, pace = 1) {
  if (!unit || unit.dead) return;
  const targetVelocity = direction.clone().multiplyScalar(unit.speed * pace);
  unit.velocity.lerp(targetVelocity, clamp(dt * 7, 0, 1));
  unit.pos.addScaledVector(unit.velocity, dt);
  unit.pos.x = clamp(unit.pos.x, -87, 87);
  unit.pos.z = clamp(unit.pos.z, -87, 87);
  unit.speedCurrent = unit.velocity.length();
  if (direction.lengthSq() > 0.01) {
    const targetFacing = direction.clone().normalize();
    unit.facing.lerp(targetFacing, clamp(dt * 9, 0, 1)).normalize();
  }
}

function seperateUnits(unit, neighbors) {
  const separation = new THREE.Vector3();
  for (const other of neighbors) {
    if (other === unit || other.dead) continue;
    const delta = unit.pos.clone().sub(other.pos);
    delta.y = 0;
    const distance = delta.length();
    const desired = TYPES[unit.type]?.horse || unit.type === "commander" ? 1.1 : 0.72;
    if (distance > 0.001 && distance < desired) {
      separation.addScaledVector(delta.normalize(), (desired - distance) * 1.7);
    }
  }
  return separation;
}

function behaviorFor(unit, targetInfo) {
  const order = orderFor(unit);
  const action = order?.action || (unit.group === "archer" ? "line" : unit.group === "commander" ? "focus" : "hold");
  const target = targetInfo.unit;
  const targetDistance = targetInfo.distance;
  const desired = new THREE.Vector3();
  const definition = TYPES[unit.type];
  const isRanged = Boolean(definition?.rangedRange);
  const canShoot = isRanged && unit.ammo > 0;

  if (unit.type === "commander") {
    return { desired, action, target };
  }

  if (action === "regroup") {
    const commander = game.commanders[unit.side];
    const anchor = order?.target
      ? new THREE.Vector3(order.target.x, 0, order.target.z)
      : commander && !commander.dead
        ? commander.pos
        : unit.home;
    const rally = anchor.clone().add(new THREE.Vector3(
      unit.formationOffset?.x || 0,
      0,
      unit.formationOffset?.z || 0
    ));
    if (distance2D(unit.pos, rally) > 2.4) {
      desired.copy(rally).sub(unit.pos).setY(0).normalize();
    }
    return { desired, action, target };
  }

  if (action === "follow") {
    const commander = game.commanders[unit.side];
    const anchor = order?.target
      ? new THREE.Vector3(order.target.x, 0, order.target.z)
      : commander && !commander.dead
        ? commander.pos
        : unit.home;
    const followPoint = anchor.clone().add(new THREE.Vector3(
      unit.formationOffset?.x || 0,
      0,
      unit.formationOffset?.z || 0
    ));
    if (distance2D(unit.pos, followPoint) > 3) {
      desired.copy(followPoint).sub(unit.pos).setY(0).normalize();
    }
    return { desired, action, target };
  }

  if (["holdPosition", "stopPursuit"].includes(action)) {
    if (distance2D(unit.pos, unit.formationTarget) > 1.2) {
      desired.copy(unit.formationTarget).sub(unit.pos).setY(0).normalize();
    }
    return { desired, action, target };
  }

  if (["move", "regroup"].includes(action)) {
    if (distance2D(unit.pos, unit.formationTarget) > 1.2) {
      desired.copy(unit.formationTarget).sub(unit.pos).setY(0).normalize();
    }
    return { desired, action, target };
  }

  if (action === "advance") {
    const direction = order?.direction
      ? new THREE.Vector3(order.direction.x, 0, order.direction.z).normalize()
      : unit.facing.clone().setY(0).normalize();
    const slot = unit.formationTarget;
    if (distance2D(unit.pos, slot) > 1.5) {
      desired.copy(slot).sub(unit.pos).setY(0).normalize();
    } else if (direction.lengthSq() > 0) {
      desired.copy(direction);
    }
    return { desired, action, target };
  }

  if (action === "attackMove") {
    if (target && targetDistance < 34) {
      desired.copy(target.pos).sub(unit.pos).setY(0).normalize();
    } else if (distance2D(unit.pos, unit.formationTarget) > 1.4) {
      desired.copy(unit.formationTarget).sub(unit.pos).setY(0).normalize();
    }
    return { desired, action, target };
  }

  if (action === "retreat") {
    if (distance2D(unit.pos, unit.formationTarget) > 1.2) {
      desired.copy(unit.formationTarget).sub(unit.pos).setY(0).normalize();
    }
    return { desired, action, target };
  }

  if (action === "defendArea" && order?.target) {
    const area = new THREE.Vector3(order.target.x, 0, order.target.z);
    const radius = order.target.radius || 14;
    if (target && distance2D(target.pos, area) <= radius && targetDistance < 30) {
      desired.copy(target.pos).sub(unit.pos).setY(0).normalize();
    } else if (distance2D(unit.pos, unit.formationTarget) > 1.2) {
      desired.copy(unit.formationTarget).sub(unit.pos).setY(0).normalize();
    }
    return { desired, action, target };
  }

  if (action === "protect" && order?.targetUnitId) {
    const protectedUnit = game.units.find((candidate) =>
      candidate.id === order.targetUnitId && !candidate.dead
    );
    if (protectedUnit) {
      const followPoint = protectedUnit.pos.clone().add(new THREE.Vector3(
        unit.formationOffset?.x || 0,
        0,
        unit.formationOffset?.z || -2
      ));
      if (
        target &&
        targetDistance < 25 &&
        distance2D(target.pos, protectedUnit.pos) < 20
      ) {
        desired.copy(target.pos).sub(unit.pos).setY(0).normalize();
      } else if (distance2D(unit.pos, followPoint) > 2.5) {
        desired.copy(followPoint).sub(unit.pos).setY(0).normalize();
      }
    }
    return { desired, action, target };
  }

  if (["focus", "pursue", "prioritize"].includes(action)) {
    if (target) {
      desired.copy(target.pos).sub(unit.pos).setY(0).normalize();
    } else if (action === "prioritize" && distance2D(unit.pos, unit.formationTarget) > 1.4) {
      desired.copy(unit.formationTarget).sub(unit.pos).setY(0).normalize();
    }
    return { desired, action, target };
  }

  if (isRanged) {
    if (action === "ceasefire") {
      if (distance2D(unit.pos, unit.home) > 2.5) {
        desired.copy(unit.home).sub(unit.pos).setY(0).normalize();
      }
      return { desired, action, target };
    }
    const standRange = action === "hold"
      ? 94
      : action === "line" || action === "volley"
        ? definition.rangedRange * 0.92
        : definition.rangedRange * 0.78;
    if (target && canShoot) {
      if (targetDistance < (unit.group === "cavalry" ? 34 : 12)) {
        desired.copy(unit.pos).sub(target.pos).setY(0).normalize();
      } else if (targetDistance > standRange) {
        desired.copy(target.pos).sub(unit.pos).setY(0).normalize();
      } else {
        const homeDistance = distance2D(unit.pos, unit.home);
        if ((action === "line" || action === "volley") && homeDistance > 4) {
          desired.copy(unit.home).sub(unit.pos).setY(0).normalize();
        }
      }
    } else if (target) {
      return {
        desired: target.pos.clone().sub(unit.pos).setY(0).normalize(),
        action: "charge",
        target
      };
    } else {
      const movingToHome = distance2D(unit.pos, unit.home) > 2.5;
      if (movingToHome) desired.copy(unit.home).sub(unit.pos).setY(0).normalize();
    }
    return { desired, action, target };
  }

  if (action === "hold") {
    if (unit.type === "spear") {
      if (distance2D(unit.pos, unit.home) > 1.1) {
        desired.copy(unit.home).sub(unit.pos).setY(0).normalize();
      }
    } else if (target && targetDistance < 19) {
      desired.copy(target.pos).sub(unit.pos).setY(0).normalize();
    } else if (distance2D(unit.pos, unit.home) > 1.3) {
      desired.copy(unit.home).sub(unit.pos).setY(0).normalize();
    }
  } else if (action === "flank" && target) {
    const sideDirection = unit.slot % 2 === 0 ? 1 : -1;
    const orderedTarget = order?.target &&
      Number.isFinite(order.target.x) &&
      Number.isFinite(order.target.z)
      ? new THREE.Vector3(order.target.x, 0, order.target.z)
      : target.pos.clone();
    const toTarget = orderedTarget.clone().sub(unit.pos).setY(0);
    const perpendicular = new THREE.Vector3(-toTarget.z, 0, toTarget.x).normalize();
    const flankingPoint = orderedTarget.clone()
      .addScaledVector(perpendicular, sideDirection * Math.min(24, Math.max(8, toTarget.length() * 0.4)));
    if (targetDistance < 20) {
      desired.copy(target.pos).sub(unit.pos).setY(0).normalize();
    } else {
      desired.copy(flankingPoint).sub(unit.pos).setY(0).normalize();
    }
  } else if (target) {
    desired.copy(target.pos).sub(unit.pos).setY(0).normalize();
  } else if (action === "line" || action === "skirmish") {
    if (distance2D(unit.pos, unit.home) > 2) {
      desired.copy(unit.home).sub(unit.pos).setY(0).normalize();
    }
  }

  return { desired, action, target };
}

function fireArrow(unit, target, aimOffset = null) {
  if (!unit || !target || unit.dead || target.dead) return false;
  const definition = TYPES[unit.type];
  if (!beginArrowShot(unit, definition.arrowInterval)) return false;
  game.volleyMetrics[unit.side].shots += 1;
  const distance = distance2D(unit.pos, target.pos);
  const duration = clamp(distance / definition.projectileSpeed, 0.16, 1.25);
  const start = unit.pos.clone().add(new THREE.Vector3(0.2, 1.3, 0));
  const end = target.pos.clone().add(new THREE.Vector3(
    aimOffset?.x || 0,
    0.8,
    aimOffset?.z || 0
  ));
  const points = [start.clone(), start.clone()];
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.LineBasicMaterial({
    color: unit.side === "player" ? 0x33485e : 0x9a4033,
    transparent: true,
    opacity: 0.84
  });
  const line = new THREE.Line(geometry, material);
  projectileLayer.add(line);
  game.projectiles.push({
    object: line,
    start,
    end,
    previous: start.clone(),
    target,
    source: unit,
    elapsed: 0,
    duration,
    damage: definition.arrowDamage,
    arc: Math.min(6.2, distance * 0.065)
  });
  return true;
}

function resolveAttack(attacker, defender, damage, isCharge = false) {
  if (!defender || defender.dead) return;
  const result = rollCombatDamage(defender, damage, isCharge);
  if (result.blocked) return;
  defender.hp -= result.damage;
  if (defender.hp <= 0) killUnit(defender, attacker);
}

function applyRawDamage(defender, damage, attacker = null) {
  if (!defender || defender.dead || !Number.isFinite(damage) || damage <= 0) return;
  defender.hp -= damage;
  if (defender.hp <= 0) killUnit(defender, attacker);
}

function unitFormationQuality(unit) {
  if (!unit?.formationTarget) return 1;
  const distance = Math.hypot(
    unit.pos.x - unit.formationTarget.x,
    unit.pos.z - unit.formationTarget.z
  );
  return Math.max(0, Math.min(1, 1 - distance / 12));
}

function processChargeImpact(unit, target, spatialHash) {
  if (!unit || !target || target.dead || unit.chargePhase !== "impact") return;
  const toAttacker = new THREE.Vector3(
    unit.pos.x - target.pos.x,
    0,
    unit.pos.z - target.pos.z
  ).normalize();
  const targetFrontal = target.facing.dot(toAttacker) > 0.45;
  const result = evaluateChargeImpact(unit, target, {
    targetFormationQuality: unitFormationQuality(target),
    targetFrontal
  });
  if (result.allowed) {
    resolveAttack(unit, target, result.damage, true);
    if (result.counterDamage > 0) {
      applyRawDamage(unit, result.counterDamage, target);
    }
    const nearby = spatialHash.queryCircle(target.pos.x, target.pos.z, 1.8);
    for (const secondary of nearby) {
      if (
        secondary.id === target.id ||
        secondary.side === unit.side ||
        secondary.dead
      ) continue;
      resolveAttack(unit, secondary, result.damage * 0.24, true);
    }
    game.chargeMetrics[unit.side].impacts += 1;
    game.chargeMetrics[unit.side].damage += result.damage;
    addLog(
      `${unit.side === "player" ? "玄甲" : "赤烬"}枪骑兵${result.blocked ? "撞上枪阵受阻" : "完成有效冲击"}。`,
      unit.side
    );
    recordBattleEvent("charge_impact", {
      side: unit.side,
      unitId: unit.id,
      targetId: target.id,
      blocked: result.blocked,
      damage: Number(result.damage.toFixed(1))
    });
  }
  completeChargeImpact(unit);
  unit.velocity.multiplyScalar(0.12);
}

function markStandardInfantryAttack(unit, target, pendingAttack) {
  if (unit.type !== "sword" || !unit.presentation) return;
  unit.presentation.attackStartedAt = game.elapsed;
  unit.presentation.attackSequence += 1;
  recordBattleEvent("attack", {
    side: unit.side,
    unitId: unit.id,
    unitType: unit.type,
    targetId: target?.id ?? null,
    attackSequence: unit.presentation.attackSequence,
    startedAt: Number(game.elapsed.toFixed(3)),
    hitAt: Number((game.elapsed + (pendingAttack?.remaining || 0)).toFixed(3))
  });
}

function markStandardInfantryDeath(unit) {
  if (unit.type !== "sword" || !unit.presentation) return;
  unit.presentation.deathStartedAt = game.elapsed;
}

function killUnit(unit, killer) {
  if (unit.dead) return;
  unit.dead = true;
  markStandardInfantryDeath(unit);
  unit.visual.visible = Boolean(unit.infantryController);
  if (game.selection.includes(unit.id)) {
    setSelection(game.selection.filter((id) => id !== unit.id), "replace");
  }
  if (unit.side === "player") game.casualties.player += 1;
  else game.casualties.enemy += 1;
  recordBattleEvent("death", {
    side: unit.side,
    unitId: unit.id,
    unitType: unit.type,
    killerId: killer?.id || null
  });

  if (
    unit.type !== "commander" &&
    !(unit.type === "sword" && unit.infantryReady)
  ) {
    addCorpse(unit.pos, unit.side);
  }

  if (unit.type === "commander") {
    const activeCommanderOrder = game.orders[unit.side]?.commander;
    if (activeCommanderOrder?.commandId) {
      recordBattleEvent("command_failed", {
        side: unit.side,
        group: "commander",
        action: activeCommanderOrder.action,
        target: activeCommanderOrder.target || null,
        commandId: activeCommanderOrder.commandId,
        clientOrderId: activeCommanderOrder.clientOrderId || null,
        reason: "commander_dead"
      });
    }
    addLog(`${unit.side === "player" ? "谢无咎" : "赤烬主帅"}落马。`, unit.side === "player" ? "enemy" : "player");
  } else if (killer?.type === "commander") {
    addLog(`${unit.side === "player" ? "玄甲" : "赤烬"}${TYPES[unit.type].name}被主帅斩落。`, killer.side);
  }
}

function addCorpse(position, side) {
  const color = side === "player" ? 0x64737d : 0xb08077;
  const points = [
    new THREE.Vector3(position.x - 0.28, 0.025, position.z - 0.09),
    new THREE.Vector3(position.x + 0.28, 0.025, position.z + 0.09),
    new THREE.Vector3(position.x - 0.2, 0.025, position.z + 0.2),
    new THREE.Vector3(position.x + 0.16, 0.025, position.z - 0.19)
  ];
  addLine(points, color, corpseLayer, 0.25);
}

function updateUnitCombat(unit, target, distance, dt) {
  if (!advanceCombatTimers(unit, dt)) return;
  if (unit.pendingAttack) {
    const pendingTarget = game.units.find((candidate) =>
      candidate.id === unit.pendingAttack.targetId
    );
    if (!pendingTarget || pendingTarget.dead) {
      unit.pendingAttack = null;
    } else {
      unit.pendingAttack.remaining -= dt;
      if (unit.pendingAttack.remaining <= 0) {
        const currentDistance = distance2D(unit.pos, pendingTarget.pos);
        const result = resolvePreparedAttack(
          unit.pendingAttack,
          unit,
          pendingTarget,
          currentDistance
        );
        if (result.hit) {
          resolveAttack(unit, pendingTarget, result.damage);
        }
        unit.pendingAttack = null;
      }
    }
  }
  if (!target || target.dead) return;
  const definition = TYPES[unit.type];
  const currentOrder = orderFor(unit);
  const canShoot = definition?.rangedRange && unit.ammo > 0;
  const fireWhileMoving = !currentOrder ||
    !["move", "advance", "retreat", "regroup", "stopPursuit"].includes(currentOrder.action);
  if (
    currentOrder?.action === "ceasefire"
  ) return;
  if (
    canShoot &&
    distance <= definition.rangedRange &&
    (fireWhileMoving || distance < 12) &&
    canShootAtAngle(unit, target) &&
    unit.attackTimer <= 0 &&
    !unit.pendingAttack &&
    (currentOrder?.action !== "volley" || volleyShotDue(unit, currentOrder, game.elapsed))
  ) {
    const dispersion = shotDispersion(unit, distance);
    fireArrow(unit, target, dispersion);
    return;
  }
  if (unit.attackTimer <= 0 && !unit.pendingAttack) {
    const attack = createPreparedAttack(unit, target, distance, {
      formationQuality: unitFormationQuality(unit)
    });
    if (!attack) return;
    unit.pendingAttack = attack;
    unit.attackTimer = unit.attackInterval;
    markStandardInfantryAttack(unit, target, attack);
  }
}

function updateUnits(dt) {
  const active = game.units.filter((unit) => !unit.dead);
  const spatialHash = new SpatialHash(2.4).rebuild(active);
  let nearestAcross = Infinity;
  for (const unit of active) {
    unit.attackTimer = Math.max(0, unit.attackTimer);
    unit.targetTimer -= dt;
    let targetRefreshed = false;
    if (unit.targetTimer <= 0 || !unit.target || unit.target.dead) {
      unit.target = nearestEnemyFromHash(
        unit,
        unit.type === "commander" ? 34 : 118,
        spatialHash
      );
      unit.targetTimer = 0.55 + Math.random() * 0.5;
      targetRefreshed = true;
    }
    const rangedDefinition = TYPES[unit.type];
    const currentOrder = orderFor(unit);
    if (currentOrder?.target?.unitId !== undefined) {
      const orderedTarget = game.units.find((candidate) =>
        candidate.id === currentOrder.target.unitId &&
        !candidate.dead &&
        candidate.side !== unit.side
      );
      if (orderedTarget) unit.target = orderedTarget;
    }
    if (
      currentOrder &&
      targetRefreshed &&
      currentOrder.target?.unitId === undefined &&
      ["volley", "focus", "prioritize"].includes(currentOrder.action)
    ) {
      const priority = currentOrder.target?.priority ||
        currentOrder.target?.type ||
        "nearest";
      const area = currentOrder.target &&
        Number.isFinite(currentOrder.target.x) &&
        Number.isFinite(currentOrder.target.z)
        ? currentOrder.target
        : null;
      const candidates = area
        ? spatialHash.queryCircle(area.x, area.z, currentOrder.target.radius || 18)
        : spatialHash.queryCircle(
            unit.pos.x,
            unit.pos.z,
            rangedDefinition?.rangedRange || 118
          );
      unit.target = selectPriorityTarget(
        unit,
        candidates,
        priority,
        rangedDefinition?.rangedRange || 118
      ) || unit.target;
    }
    const targetInfo = {
      unit: unit.target,
      distance: unit.target ? distance2D(unit.pos, unit.target.pos) : Infinity
    };
    if (
      TYPES[unit.type]?.rangedRange &&
      unit.target &&
      unit.speedCurrent < 0.8
    ) {
      const aimDirection = unit.target.pos.clone().sub(unit.pos).setY(0).normalize();
      unit.facing.lerp(aimDirection, clamp(dt * 6, 0, 1)).normalize();
    }
    if (unit.type !== "commander") {
      nearestAcross = Math.min(nearestAcross, targetInfo.distance);
    }

    if (unit.type === "lancer") {
      const previousPhase = unit.chargePhase;
      advanceChargeState(unit, {
        orderAction: orderFor(unit)?.action || "hold",
        targetAlive: Boolean(unit.target && !unit.target.dead),
        distanceToTarget: targetInfo.distance,
        speed: unit.speedCurrent
      }, dt);
      if (previousPhase !== "accelerating" && unit.chargePhase === "accelerating") {
        game.chargeMetrics[unit.side].attempts += 1;
      }
      if (unit.chargePhase === "impact" && unit.target) {
        processChargeImpact(unit, unit.target, spatialHash);
        if (unit.dead) continue;
      }
    }

    let desired;
    if (unit.type === "commander") {
      desired = updateCommander(unit, dt);
    } else {
      const behavior = behaviorFor(unit, targetInfo);
      desired = behavior.desired;
      const pace = unit.chargePhase === "charging"
        ? 1.08
        : ["charge", "flank", "advance", "attackMove", "retreat"].includes(behavior.action)
          ? 1
          : 0.72;
      moveUnitByDirection(unit, desired, dt, pace);
    }

    unit.pos.x = clamp(unit.pos.x, -86, 86);
    unit.pos.z = clamp(unit.pos.z, -86, 86);
    updateUnitCombat(unit, unit.target, targetInfo.distance, dt);

    if (unit.type === "commander" && targetInfo.unit && !targetInfo.unit.dead) {
      const face = targetInfo.unit.pos.clone().sub(unit.pos).setY(0).normalize();
      unit.facing.lerp(face, clamp(dt * 5, 0, 1)).normalize();
    }
  }
  const collision = computeCollisionCorrections(active);
  applyCollisionCorrections(
    active,
    collision,
    Math.min(0.18, Math.max(0.07, dt * 3.2))
  );
  game.collisionMetrics = collision.metrics;
  game.formationQuality.player = calculateFormationQuality(
    active.filter((unit) => unit.side === "player" && unit.type !== "commander")
  );
  game.formationQuality.enemy = calculateFormationQuality(
    active.filter((unit) => unit.side === "enemy" && unit.type !== "commander")
  );
  game.nearestEnemyDistance = nearestAcross;
}

function updateProjectiles(dt) {
  for (let index = game.projectiles.length - 1; index >= 0; index -= 1) {
    const projectile = game.projectiles[index];
    projectile.elapsed += dt;
    const t = clamp(projectile.elapsed / projectile.duration, 0, 1);
    const position = arrowPointAt(projectile.start, projectile.end, projectile.arc, t);
    const previous = projectile.previous;
    const positions = projectile.object.geometry.attributes.position;
    positions.setXYZ(0, previous.x, previous.y, previous.z);
    positions.setXYZ(1, position.x, position.y, position.z);
    positions.needsUpdate = true;
    projectile.object.material.opacity = 0.35 + (1 - t) * 0.55;

    const collision = findArrowCollision(
      previous,
      position,
      game.units,
      projectile.source.side
    );
    if (collision) {
      resolveAttack(projectile.source, collision.unit, projectile.damage);
      projectileLayer.remove(projectile.object);
      disposeObject(projectile.object);
      game.projectiles.splice(index, 1);
      continue;
    }

    if (t >= 1) {
      projectileLayer.remove(projectile.object);
      disposeObject(projectile.object);
      game.projectiles.splice(index, 1);
      continue;
    }
    projectile.previous = position;
  }
}

function updateVisuals(dt) {
  for (const unit of game.units) {
    unit.visual.position.copy(unit.pos);
    unit.visual.rotation.y = Math.atan2(unit.facing.x, unit.facing.z);
    if (unit.infantryController) {
      infantryModels.updateUnit(unit, {
        time: game.elapsed,
        deltaSeconds: dt,
        speed: unit.dead ? 0 : unit.speedCurrent
      });
      continue;
    }
    if (unit.dead) continue;
    unit.phase += dt * (unit.speedCurrent > 0.25 ? 8.5 : 2.2);
    const gait = unit.speedCurrent > 0.25
      ? Math.abs(Math.sin(unit.phase)) * (unit.hasHorse ? 0.07 : 0.045)
      : Math.sin(unit.phase) * 0.006;
    unit.body.position.y = gait;
    unit.visual.scale.y = unit.type === "commander" ? 1.08 : 1;
  }
}

function updateResultInfantry(dt) {
  game.presentationElapsed += dt;
  for (const unit of game.units) {
    if (!unit.infantryController) continue;
    infantryModels.updateUnit(unit, {
      time: game.presentationElapsed,
      deltaSeconds: dt,
      speed: 0
    });
  }
}

function updateCamera(dt) {
  let target;
  if (game.phase === "deploy" || game.phase === "result") {
    target = new THREE.Vector3(0, 0, 0);
  } else if (game.phase === "replay") {
    const commander = game.commanders.player;
    target = game.cameraMode === CAMERA_MODES.FREE
      ? game.cameraFocus
      : commander
        ? commander.pos
        : new THREE.Vector3(0, 0, 0);
  } else if (game.cameraMode === CAMERA_MODES.FREE) {
    target = game.cameraFocus;
  } else if (game.cameraMode === CAMERA_MODES.SELECTION) {
    const center = selectionCenter();
    target = center
      ? new THREE.Vector3(center.x, 0, center.z)
      : game.cameraFocus;
  } else {
    target = game.commanders.player && !game.commanders.player.dead
      ? game.commanders.player.pos
      : new THREE.Vector3(0, 0, 0);
  }
  if (game.phase === "battle" && game.cameraMode === CAMERA_MODES.FREE) {
    cameraTarget.copy(game.cameraFocus);
  } else {
    cameraTarget.lerp(
      target,
      clamp(dt * (game.phase === "battle" ? 5.2 : 2.1), 0, 1)
    );
  }
  const pose = cameraPose(
    { x: cameraTarget.x, y: cameraTarget.y, z: cameraTarget.z },
    input.yaw,
    input.pitch,
    input.distance
  );
  const desiredPosition = new THREE.Vector3(
    pose.position.x,
    pose.position.y,
    pose.position.z
  );
  camera.position.lerp(desiredPosition, clamp(dt * 7, 0, 1));
  camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
}

function checkBattleEnd() {
  if (game.phase !== "battle" || game.resultShown) return;
  const playerCommander = game.commanders.player;
  const enemyCommander = game.commanders.enemy;
  const playerAlive = combatants("player").length;
  const enemyAlive = combatants("enemy").length;

  if (playerCommander.dead && enemyCommander.dead) {
    endBattle("draw", "两军主帅同归于尽，残部各自收兵。");
  } else if (playerCommander.dead) {
    endBattle("defeat", "谢无咎落马，玄甲军失去中军号令。");
  } else if (enemyCommander.dead) {
    endBattle("victory", "赤烬主帅落马，敌阵随即溃散。");
  } else if (enemyAlive === 0) {
    endBattle("victory", "赤烬军阵已空，战场只剩风雪与残旗。");
  } else if (playerAlive === 0) {
    endBattle("defeat", "玄甲军士卒尽没，主帅已无力再战。");
  } else if (game.elapsed > 240) {
    const playerStrength = combatants("player").reduce((sum, unit) => sum + unit.hp, 0);
    const enemyStrength = combatants("enemy").reduce((sum, unit) => sum + unit.hp, 0);
    if (Math.abs(playerStrength - enemyStrength) < 80) {
      endBattle("draw", "两军鏖战至暮，均无力再进。");
    } else if (playerStrength > enemyStrength) {
      endBattle("victory", "赤烬军先退，玄甲军守住战场。");
    } else {
      endBattle("defeat", "玄甲军伤亡过重，被迫后撤。");
    }
  }
}

function updateBattle(dt) {
  game.elapsed += dt;
  game.tick += 1;
  updateAI(dt);
  updateUnits(dt);
  updateProjectiles(dt);
  updateVisuals(dt);
  recordBattleFrame();
  checkBattleEnd();
  if (game.orderFlashTimer > 0) {
    game.orderFlashTimer -= dt;
    if (game.orderFlashTimer <= 0) $("order-flash").classList.remove("show");
  }
}

function updateHud(force = false) {
  if (game.phase !== "battle" && game.phase !== "result") return;
  if (!force && performance.now() - game.lastUiTick < 180) return;
  game.lastUiTick = performance.now();

  const playerAlive = liveUnits("player").length;
  const enemyAlive = liveUnits("enemy").length;
  $("player-count").textContent = playerAlive;
  $("enemy-count").textContent = enemyAlive;
  $("battle-clock").textContent = formatTime(game.elapsed);

  const playerHp = combatants("player").reduce((sum, unit) => sum + Math.max(0, unit.hp), 0);
  const enemyHp = combatants("enemy").reduce((sum, unit) => sum + Math.max(0, unit.hp), 0);
  $("player-strength").style.width = `${clamp((playerHp / Math.max(1, game.initialStrength.player)) * 100, 0, 100)}%`;
  $("enemy-strength").style.width = `${clamp((enemyHp / Math.max(1, game.initialStrength.enemy)) * 100, 0, 100)}%`;

  const commander = game.commanders.player;
  if (commander) {
    const ratio = clamp(commander.hp / commander.maxHp, 0, 1);
    $("commander-health").style.width = `${ratio * 100}%`;
    $("commander-hp-text").textContent = `${Math.max(0, Math.ceil(commander.hp))} / ${commander.maxHp}`;
  }

  const enemy = game.commanders.enemy;
  if (game.control.enemy === "cpu" && enemy && !enemy.dead) {
    const distance = game.commanders.player?.dead
      ? "中军已失"
      : `${Math.round(game.nearestEnemyDistance || 0)} 米`;
    $("enemy-ai-note").textContent = enemy.hp < enemy.maxHp * 0.35
      ? `赤烬主帅负伤；最近接敌 ${distance}。`
      : `接敌距离 ${distance}。中军正在观察两翼。`;
  }
  updateSelectionUi();
}

function serializeState() {
  const compactAssessment = (assessment) => assessment
    ? {
        hpRatio: Number(assessment.hpRatio.toFixed(3)),
        own: assessment.own,
        enemy: {
          total: assessment.enemy.total,
          hp: assessment.enemy.hp,
          countByType: assessment.enemy.countByType
        }
      }
    : null;
  const compactUnitOrder = (order, unitId = null) => order
    ? {
        unitIds: unitId === null ? [...(order.unitIds || [])] : [unitId],
        action: order.action,
        target: order.target || null,
        targetUnitId: order.targetUnitId ?? null,
        version: order.version ?? null,
        source: order.source ?? null,
        agentId: order.agentId ?? null,
        issuedAt: order.issuedAt ?? null,
        formation: order.formation ?? null,
        direction: order.direction || null,
        locked: Boolean(order.locked)
      }
    : null;
  const serializedSquads = {
    battleId: game.agentSquads.battleId,
    player: {},
    enemy: {}
  };
  for (const side of ["player", "enemy"]) {
    for (const [agentId, squads] of Object.entries(game.agentSquads[side] || {})) {
      serializedSquads[side][agentId] = Object.fromEntries(
        Object.entries(squads).map(([squadId, squad]) => [
          squadId,
          {
            squadId,
            name: squad.name,
            unitIds: [...squad.unitIds],
            createdAt: squad.createdAt,
            updatedAt: squad.updatedAt
          }
        ])
      );
    }
  }
  return {
    phase: game.phase,
    battleId: game.apiSession,
    elapsed: Number(game.elapsed.toFixed(2)),
    tick: game.tick,
    battlefieldSize: { width: 180, depth: 180 },
    paused: game.paused,
    control: { ...game.control },
    casualties: { ...game.casualties },
    orders: game.orders,
    unitOrders: {
      player: Object.fromEntries(
        [...game.unitOrders.player.entries()].map(([unitId, order]) => [
          unitId,
          compactUnitOrder(order, unitId)
        ])
      ),
      enemy: Object.fromEntries(
        [...game.unitOrders.enemy.entries()].map(([unitId, order]) => [
          unitId,
          compactUnitOrder(order, unitId)
        ])
      )
    },
    manualControl: {
      player: [...game.manualControl.player],
      enemy: [...game.manualControl.enemy]
    },
    agentSquads: serializedSquads,
    formationQuality: {
      player: Number(game.formationQuality.player.toFixed(3)),
      enemy: Number(game.formationQuality.enemy.toFixed(3))
    },
    collisionMetrics: { ...game.collisionMetrics },
    chargeMetrics: {
      player: { ...game.chargeMetrics.player },
      enemy: { ...game.chargeMetrics.enemy }
    },
    volleyMetrics: {
      player: { ...game.volleyMetrics.player },
      enemy: { ...game.volleyMetrics.enemy }
    },
    aiAssessment: compactAssessment(game.aiAssessment.enemy),
    aiAssessments: {
      player: compactAssessment(game.aiAssessment.player),
      enemy: compactAssessment(game.aiAssessment.enemy)
    },
    performance: {
      simulation: performanceSummary(game.performance.simulation),
      render: performanceSummary(game.performance.render),
      api: performanceSummary(game.performance.api),
      agentDecision: performanceSummary(game.performance.agentDecision)
    },
    nearestEnemyDistance: Number.isFinite(game.nearestEnemyDistance)
      ? Number(game.nearestEnemyDistance.toFixed(1))
      : null,
    infantryRendering: infantryModels.diagnostics(),
    commanders: Object.fromEntries(Object.entries(game.commanders).map(([side, unit]) => [
      side,
      unit
        ? {
            id: unit.id,
            x: Number(unit.pos.x.toFixed(2)),
            z: Number(unit.pos.z.toFixed(2)),
            hp: Math.max(0, Number(unit.hp.toFixed(1))),
            maxHp: unit.maxHp,
            dead: unit.dead
          }
        : null
    ])),
    units: game.units.map((unit) => {
      const currentOrder = orderFor(unit);
      return {
        id: unit.id,
        side: unit.side,
        type: unit.type,
        group: unit.group,
        formation: unit.formation,
        x: Number(unit.pos.x.toFixed(2)),
        z: Number(unit.pos.z.toFixed(2)),
        hp: Math.max(0, Number(unit.hp.toFixed(1))),
        maxHp: unit.maxHp,
        ammo: unit.ammo,
        maxAmmo: TYPES[unit.type]?.ammo ?? (unit.type === "archer" || unit.type === "horsearcher" ? 40 : null),
        chargePhase: unit.chargePhase || null,
        chargeCooldown: Number((unit.chargeCooldown || 0).toFixed(2)),
        speed: Number(unit.speedCurrent.toFixed(2)),
        formationQuality: Number(
          (1 - Math.min(1, Math.hypot(
            unit.pos.x - unit.formationTarget.x,
            unit.pos.z - unit.formationTarget.z
          ) / 12)).toFixed(3)
        ),
        formationTarget: {
          x: Number(unit.formationTarget.x.toFixed(2)),
          z: Number(unit.formationTarget.z.toFixed(2))
        },
        facing: {
          x: Number(unit.facing.x.toFixed(3)),
          z: Number(unit.facing.z.toFixed(3))
        },
        currentOrder: compactUnitOrder(currentOrder, unit.id),
        orderVersion: currentOrder?.version ?? null,
        orderSource: currentOrder?.source ?? null,
        manualControlLocked: game.manualControl[unit.side]?.has(unit.id) || false,
        animationState: unit.infantryController?.activeState || null,
        dead: unit.dead
      };
    })
  };
}

async function getControlKey() {
  if (game.controlKey) return game.controlKey;
  if (controlKeyInFlight) return controlKeyInFlight;
  controlKeyInFlight = fetch("/api/capabilities", { cache: "no-store" })
    .then(async (response) => {
      const payload = await response.json();
      if (!response.ok || !payload.controlKey) {
        throw new Error(payload.error || "无法获取本地控制凭证");
      }
      game.controlKey = payload.controlKey;
      return game.controlKey;
    })
    .finally(() => {
      controlKeyInFlight = null;
    });
  return controlKeyInFlight;
}

async function beginApiBattleSession() {
  game.apiSessionReady = false;
  game.apiCursor = 0;
  game.apiSession = null;
  if (!game.apiOnline) return;
  try {
    const controlKey = await getControlKey();
    const response = await fetch("/api/session", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-snowfield-control-key": controlKey
      },
      body: JSON.stringify({})
    });
    if (!response.ok) throw new Error("Unable to reset command session");
    const payload = await response.json();
    game.apiSession = payload.session;
    game.agentSquads.battleId = payload.session;
    if (game.recording) game.recording.battleId = payload.session;
    game.apiCursor = 0;
    game.apiSessionReady = true;
    await publishState(true);
  } catch (error) {
    game.apiOnline = false;
    game.apiLastError = error.message;
    game.apiSessionReady = false;
    updateApiPill();
  }
}

async function publishState(force = false) {
  if (!game.apiOnline || statePublishInFlight) return;
  if (!force && performance.now() - game.lastStatePublish < 450) return;
  if (!["battle", "result"].includes(game.phase)) return;
  game.lastStatePublish = performance.now();
  statePublishInFlight = true;
  const requestStarted = performance.now();
  try {
    const controlKey = await getControlKey();
    const response = await fetch("/api/state", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-snowfield-control-key": controlKey
      },
      body: JSON.stringify(serializeState())
    });
    await response.text();
    if (!response.ok) throw new Error(`State bridge returned ${response.status}`);
  } catch (error) {
    game.apiOnline = false;
    game.apiLastError = error.message;
    updateApiPill();
  } finally {
    statePublishInFlight = false;
    recordPerformance("api", performance.now() - requestStarted);
  }
}

function rejectApiOrder(order, code, reason) {
  recordBattleEvent("command_rejected", {
    side: order.side,
    agentId: order.agentId || null,
    clientOrderId: order.clientOrderId || null,
    commandType: order.type || "order",
    code,
    reason
  });
}

function handleAgentV2Command(order) {
  const snapshot = createAgentV2Snapshot(serializeState(), {
    controlledSide: order.side,
    agent: {
      agentId: order.agentId,
      name: order.agentName,
      version: order.agentVersion,
      strategy: "runtime",
      status: "online",
      bound: true
    }
  });
  let runtimeOrder = order;
  if (order.type === "squad_order") {
    const squad = snapshot.agentSquads?.[order.squadId];
    if (!squad || !Array.isArray(order.unitIds) ||
      order.unitIds.some((unitId) => !squad.unitIds.includes(unitId))) {
      rejectApiOrder(
        order,
        "STALE_SQUAD",
        "the squad changed or no longer exists before execution"
      );
      return false;
    }
    runtimeOrder = {
      ...order,
      type: "unit_order"
    };
  }
  const validation = validateAgentV2Batch(snapshot, order.side, {
    protocolVersion: 2,
    battleId: game.apiSession,
    batchId: `runtime-${order.sequence || order.clientOrderId}`,
    commands: [runtimeOrder]
  });
  if (!validation.ok) {
    const rejection = validation.rejected[0];
    rejectApiOrder(
      order,
      rejection?.code || validation.code || "RUNTIME_VALIDATION_FAILED",
      rejection?.message || validation.message || "runtime validation failed"
    );
    return false;
  }
  const command = validation.accepted[0];
  let result;
  if (command.type === "unit_order" || command.type === "squad_order") {
    result = executeUnitCommand({
      side: command.side,
      unitIds: command.unitIds,
      action: command.action,
      target: command.target,
      source: "agent",
      agentId: order.agentId,
      allowManual: false,
      formation:
        snapshot.agentSquads?.[command.squadId]?.formation ||
        "line",
      lockPlayer: false
    });
  } else if (command.type === "unit_formation") {
    result = executeUnitFormation({
      side: command.side,
      unitIds: command.unitIds,
      formation: command.formation,
      source: "agent",
      agentId: order.agentId,
      allowManual: false
    });
  } else if (command.type === "commander_order") {
    result = {
      ok: issueOrder(
        command.side,
        "commander",
        command.action,
        command.target,
        false,
        {
          source: "agent",
          agentId: order.agentId,
          agentName: order.agentName,
          agentVersion: order.agentVersion,
          agentProtocolVersion: 2,
          commandType: command.type,
          clientOrderId: order.clientOrderId,
          commandId: order.id || null,
          sequence: order.sequence ?? null
        }
      )
    };
  } else {
    result = applySquadManagement(game.agentSquads, {
      side: command.side,
      agentId: order.agentId,
      battleId: game.apiSession,
      command,
      now: game.elapsed
    });
  }
  if (!result?.ok) {
    rejectApiOrder(
      order,
      result?.code || "RUNTIME_COMMAND_FAILED",
      "runtime command state changed before execution"
    );
    return false;
  }
  recordBattleEvent("command_executed", {
    side: command.side,
    agentId: order.agentId,
    clientOrderId: order.clientOrderId,
    commandType: order.type,
    action: command.action || null,
    squadId: command.squadId || null,
    unitIds: command.unitIds || [],
    commanderId: command.commanderId || null,
    target: command.target || null
  });
  return true;
}

function handleApiOrder(order) {
  if (!order || typeof order !== "object") return;
  if (order.agentId) {
    const boundAgent = game.agentSessions.bindings[order.side];
    if (
      game.control[order.side] !== "external" ||
      (order.session && game.apiSession && order.session !== game.apiSession) ||
      (boundAgent && order.agentId !== boundAgent)
    ) {
      recordBattleEvent("command_rejected", {
        side: order.side,
        agentId: order.agentId,
        clientOrderId: order.clientOrderId || null,
        reason: "agent_unbound_or_control_changed"
      });
      return;
    }
  }
  if (
    order.battleId &&
    game.apiSession &&
    order.battleId !== game.apiSession
  ) {
    rejectApiOrder(order, "STALE_BATTLE_SESSION", "battle session changed");
    return;
  }
  if (
    order.agentProtocolVersion === 2 ||
    ["commander_order", "unit_order", "unit_formation", "squad_create", "squad_update", "squad_delete", "squad_order"].includes(order.type)
  ) {
    if (!order.agentId || order.agentProtocolVersion !== 2) {
      rejectApiOrder(order, "V2_AGENT_REQUIRED", "unit-set commands require Agent V2");
      return;
    }
    handleAgentV2Command(order);
    return;
  }
  if (order.type === "setcontrol") {
    setControl(order.side, order.mode);
  } else if (order.type === "formation") {
    setFormation(
      order.side,
      order.group,
      order.formation,
      order.agentId ? "external-agent" : "api"
    );
  } else if (order.type === "pause") {
    setPaused(Boolean(order.paused));
  } else if (order.type === "order" || !order.type) {
    issueOrder(
      order.side,
      order.group,
      order.action,
      order.target,
      false,
      {
        source: order.agentId ? "agent" : "api",
        agentId: order.agentId || null,
        agentName: order.agentName || null,
        agentVersion: order.agentVersion || null,
        clientOrderId: order.clientOrderId || null,
        sequence: order.sequence || null,
        priority: order.priority || 0
      }
    );
  }
}

async function pollOrders() {
  if (
    !game.apiOnline ||
    !game.apiSessionReady ||
    orderPollInFlight ||
    !["battle", "result"].includes(game.phase)
  ) return;
  if (performance.now() - game.lastOrderPoll < 320) return;
  game.lastOrderPoll = performance.now();
  orderPollInFlight = true;
  const requestStarted = performance.now();
  try {
    const response = await fetch(`/api/orders?after=${game.apiCursor}&limit=25`, {
      cache: "no-store"
    });
    if (!response.ok) throw new Error("Order bridge unavailable");
    const payload = await response.json();
    if (payload.session && payload.session !== game.apiSession) {
      throw new Error("Command session changed");
    }
    for (const order of payload.orders) handleApiOrder(order);
    if (Number.isFinite(payload.cursor)) game.apiCursor = payload.cursor;
    updateApiPill();
  } catch (error) {
    game.apiOnline = false;
    game.apiLastError = error.message;
    updateApiPill();
  } finally {
    orderPollInFlight = false;
    recordPerformance("api", performance.now() - requestStarted);
  }
}

function updateApiPill() {
  const pill = $("api-pill");
  pill.classList.toggle("online", game.apiOnline);
  pill.classList.toggle("waiting", game.apiOnline && (game.control.enemy === "external" || game.control.player === "external"));
  pill.querySelector("span").textContent = game.apiOnline ? "接口就绪" : "本地接口";
}

async function checkApiHealth() {
  if (healthCheckInFlight) return;
  healthCheckInFlight = true;
  const isInitialHealthCheck = game.lastHealthCheck === 0;
  game.lastHealthCheck = performance.now();
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    if (!response.ok) throw new Error("offline");
    const payload = await response.json();
    if (isInitialHealthCheck) {
      game.apiCursor = payload.latestSequence ?? payload.orderSequence ?? 0;
    }
    game.apiOnline = true;
    if (game.phase === "battle" && !game.apiSessionReady) {
      beginApiBattleSession();
    }
  } catch (error) {
    game.apiOnline = false;
    game.apiLastError = error.message;
  } finally {
    healthCheckInFlight = false;
  }
  updateApiPill();
}

function bindEvents() {
  $("budget-input").addEventListener("change", (event) => {
    game.budget = clamp(Math.round(Number(event.target.value) / 100) * 100 || 2000, 800, 5000);
    let remaining = game.budget - rosterCost(game.roster);
    if (remaining < 0) {
      for (const type of [...TYPE_ORDER].reverse()) {
        while (remaining < 0 && game.roster[type] > 0) {
          game.roster[type] -= 1;
          remaining += TYPES[type].price;
        }
      }
    }
    generateEnemyArmy();
  });

  $("balanced-army").addEventListener("click", () => {
    setBalancedRoster();
    updateDeployment();
  });
  $("reroll-enemy").addEventListener("click", generateEnemyArmy);
  $("start-battle").addEventListener("click", startBattle);
  $("rematch").addEventListener("click", startBattle);
  $("return-deploy").addEventListener("click", returnToDeployment);
  $("replay-battle").addEventListener("click", () => startReplay());
  $("exit-replay").addEventListener("click", exitReplay);
  $("replay-library-button").addEventListener("click", openReplayLibrary);
  $("close-replay-library").addEventListener("click", () => {
    $("replay-library").hidden = true;
  });
  $("refresh-replay-library").addEventListener("click", loadReplayLibrary);
  $("replay-library").addEventListener("click", (event) => {
    if (event.target === $("replay-library")) {
      $("replay-library").hidden = true;
    }
  });
  $("replay-play").addEventListener("click", () => {
    if (game.phase !== "replay") return;
    game.replay.playing = !game.replay.playing;
    $("replay-play").textContent = game.replay.playing ? "Ⅱ" : "▶";
  });
  $("replay-speed").addEventListener("change", (event) => {
    game.replay.speed = Number(event.target.value) || 1;
  });
  $("replay-progress").addEventListener("input", (event) => {
    if (game.phase !== "replay") return;
    game.replay.playing = false;
    $("replay-play").textContent = "▶";
    applyReplayFrame(Number(event.target.value));
  });
  $("replay-prev-event").addEventListener("click", () => jumpReplayEvent(-1));
  $("replay-next-event").addEventListener("click", () => jumpReplayEvent(1));
  $("brand-button").addEventListener("click", () => {
    if (game.phase === "result" || game.phase === "replay") returnToDeployment();
    else if (game.phase === "battle") showToast("先结束本场战斗");
  });

  $("help-button").addEventListener("click", () => {
    $("help-modal").hidden = false;
    if (game.phase === "battle") setPaused(true);
  });
  $("close-help").addEventListener("click", closeHelp);
  $("help-confirm").addEventListener("click", closeHelp);
  $("help-modal").addEventListener("click", (event) => {
    if (event.target === $("help-modal")) closeHelp();
  });
  $("pause-button").addEventListener("click", () => setPaused(!game.paused));
  $("resume-button").addEventListener("click", () => setPaused(false));

  $("enemy-mode-switch").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-mode]");
    if (button) setControl("enemy", button.dataset.mode);
  });
  $("player-mode-switch").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-mode]");
    if (button) setControl("player", button.dataset.mode);
  });
  $("camera-mode-switch").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-camera-mode]");
    if (button) setCameraMode(button.dataset.cameraMode);
  });
  document.querySelectorAll("[data-unit-command]").forEach((button) => {
    button.addEventListener("click", () => {
      startTargetCommand(button.dataset.unitCommand);
    });
  });
  document.querySelectorAll("[data-unit-formation]").forEach((button) => {
    button.addEventListener("click", () => {
      applySelectedFormation(button.dataset.unitFormation);
    });
  });
  $("priority-target-type").addEventListener("change", (event) => {
    game.preferredTargetType = event.target.value;
  });
  $("intervention-toggle").addEventListener("click", () => {
    setIntervention(!game.playerIntervention);
  });
  $("save-selection-formation").addEventListener("click", () => {
    const slot = [1, 2, 3, 4].find((candidate) =>
      !game.tempFormations[candidate]?.length
    ) || 1;
    saveSelectedFormation(slot);
  });
  $("dissolve-selection-formation").addEventListener("click", dissolveSelectedFormation);
  document.querySelectorAll("[data-formation-slot]").forEach((button) => {
    button.addEventListener("click", (event) => {
      const slot = Number(button.dataset.formationSlot);
      if (event.shiftKey) saveSelectedFormation(slot);
      else if (game.tempFormations[slot]?.length) recallFormation(slot);
      else saveSelectedFormation(slot);
    });
  });
  for (const side of ["player", "enemy"]) {
    $(`${side}-agent-select`).addEventListener("change", (event) => {
      if (event.target.value) bindAgent(side, event.target.value);
    });
  }

  document.querySelectorAll(".command-dock button").forEach((button) => {
    button.addEventListener("click", () => {
      if (game.control.player === "external") {
        showToast("我方已交托管，等待外部军令");
        return;
      }
      issueOrder("player", button.dataset.group, button.dataset.order);
      button.classList.add("fired");
      window.setTimeout(() => button.classList.remove("fired"), 380);
    });
  });

  $("log-toggle").addEventListener("click", () => {
    const log = $("battle-log");
    log.classList.toggle("collapsed");
    $("log-toggle").textContent = log.classList.contains("collapsed") ? "+" : "—";
  });

  window.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    input.keys.add(event.code);
    if (game.phase === "battle" && !event.repeat) {
      if (event.code === "KeyF") focusSelectedOrCommander();
      if (event.code === "Home") resetCameraView();
      if (/^Digit[1-4]$/.test(event.code)) {
        const slot = Number(event.code.slice(-1));
        if (event.ctrlKey) {
          event.preventDefault();
          saveSelectedFormation(slot);
        } else if (recallFormation(slot)) {
          event.preventDefault();
        } else {
          handleCommand(String(slot));
        }
      } else if (/^Digit[56]$/.test(event.code)) {
        handleCommand(event.code.slice(-1));
      }
      if (event.code === "KeyP") setPaused(!game.paused);
      if (event.code === "Escape") {
        if (cancelTargetCommand()) {
          // Target selection has priority over pause.
        } else if (game.selection.length > 0) {
          setSelection([], "replace");
        } else if (!$("help-modal").hidden) closeHelp();
        else setPaused(!game.paused);
      }
    }
    if (game.phase === "deploy" && event.code === "Enter") startBattle();
  });

  window.addEventListener("keyup", (event) => input.keys.delete(event.code));
  window.addEventListener("blur", () => input.keys.clear());
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("pointerdown", (event) => {
    if (game.phase !== "battle") return;
    if (event.button === 2) {
      input.dragging = true;
      input.lastX = event.clientX;
      input.lastY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
    } else if (event.button === 1) {
      input.middleDragging = true;
      input.lastX = event.clientX;
      input.lastY = event.clientY;
      game.cameraMode = CAMERA_MODES.FREE;
      game.cameraFocus.copy(cameraTarget);
      updateCameraModeUi();
      canvas.setPointerCapture(event.pointerId);
    } else if (event.button === 0) {
      input.selecting = true;
      input.selectionStart = {
        x: event.clientX,
        y: event.clientY
      };
      input.selectionCurrent = { ...input.selectionStart };
      canvas.setPointerCapture(event.pointerId);
    }
  });
  canvas.addEventListener("pointermove", (event) => {
    if (input.dragging) {
      const deltaX = event.clientX - input.lastX;
      const deltaY = event.clientY - input.lastY;
      input.lastX = event.clientX;
      input.lastY = event.clientY;
      input.yaw -= deltaX * 0.005;
      input.pitch = clamp(input.pitch + deltaY * 0.004, 0.1, 1.08);
      return;
    }
    if (input.middleDragging) {
      const deltaX = event.clientX - input.lastX;
      const deltaY = event.clientY - input.lastY;
      input.lastX = event.clientX;
      input.lastY = event.clientY;
      const focus = panCameraFocus(
        cameraTarget,
        deltaX,
        deltaY,
        input.yaw,
        Math.max(0.025, input.distance / 900)
      );
      game.cameraFocus.set(focus.x, 0, focus.z);
      cameraTarget.copy(game.cameraFocus);
      return;
    }
    if (input.selecting) {
      input.selectionCurrent = {
        x: event.clientX,
        y: event.clientY
      };
      const rectangle = screenRect(input.selectionStart, input.selectionCurrent);
      if (rectangle.width > 5 || rectangle.height > 5) {
        const box = $("selection-box");
        box.hidden = false;
        box.style.left = `${rectangle.left}px`;
        box.style.top = `${rectangle.top}px`;
        box.style.width = `${rectangle.width}px`;
        box.style.height = `${rectangle.height}px`;
      }
    }
  });
  canvas.addEventListener("pointerup", (event) => {
    if (event.button === 0 && input.selecting && input.selectionStart) {
      const rect = canvas.getBoundingClientRect();
      const start = input.selectionStart;
      const end = { x: event.clientX, y: event.clientY };
      const rectangle = screenRect(start, end);
      const localPoint = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top
      };
      $("selection-box").hidden = true;
      if (game.pendingCommand && rectangle.width < 6 && rectangle.height < 6) {
        resolveTargetCommand(localPoint);
      } else if (rectangle.width > 5 || rectangle.height > 5) {
        const projected = projectedUnits("player", false);
        const localRectangle = {
          ...rectangle,
          left: rectangle.left - rect.left,
          right: rectangle.right - rect.left,
          top: rectangle.top - rect.top,
          bottom: rectangle.bottom - rect.top
        };
        const ids = selectProjectedUnits(projected, localRectangle, {
          selected: event.shiftKey ? game.selection : [],
          mode: event.shiftKey ? "add" : "replace"
        });
        setSelection(ids, "replace");
      } else {
        const hit = pickUnitAtScreen(localPoint, "player", false);
        if (hit) {
          setSelection([hit.id], event.shiftKey ? "toggle" : "replace");
        } else if (!event.shiftKey && !game.pendingCommand) {
          setSelection([], "replace");
        }
      }
    }
    input.selecting = false;
    input.selectionStart = null;
    input.selectionCurrent = null;
    input.dragging = false;
    input.middleDragging = false;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointercancel", () => {
    input.selecting = false;
    input.dragging = false;
    input.middleDragging = false;
    $("selection-box").hidden = true;
  });
  canvas.addEventListener("wheel", (event) => {
    if (game.phase !== "battle") return;
    event.preventDefault();
    input.distance = clamp(input.distance + event.deltaY * 0.012, 6, 100);
  }, { passive: false });

  window.addEventListener("resize", resize);
}

function closeHelp() {
  $("help-modal").hidden = true;
  if (game.phase === "battle" && game.paused) setPaused(false);
}

function findReplayFrameIndex(playTime) {
  const frames = game.recording?.frames || [];
  let low = 0;
  let high = frames.length - 1;
  let result = 0;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (frames[middle].time <= playTime) {
      result = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return result;
}

function replaySideLabel(side, fallback = "系统") {
  return side === "player" ? "玄甲" : side === "enemy" ? "赤烬" : fallback;
}

function formatReplayEvent(event) {
  const time = formatTime(event.time || 0);
  if (event.type === "command") {
    if (event.group === "commander") {
      return `${time} ${replaySideLabel(event.side)} · 主帅${ACTION_NAMES[event.action] || event.action}`;
    }
    return `${time} ${replaySideLabel(event.side)} ${GROUP_NAMES[event.group] || event.group || "部队"} · ${ACTION_NAMES[event.action] || event.action || "军令"}`;
  }
  if (event.type === "unit_command") {
    return `${time} 选中 ${event.unitIds?.length || 0} 人 · ${UNIT_COMMAND_LABELS[event.action] || event.action || "单位军令"}`;
  }
  if (event.type === "formation") {
    return `${time} ${replaySideLabel(event.side)} ${GROUP_NAMES[event.group] || event.group || "部队"} · ${FORMATIONS[event.formation] || event.formation || "阵型调整"}`;
  }
  if (event.type === "control") {
    const modeLabel = event.mode === "external" ? "外部接管" : event.mode === "cpu" ? "电脑接管" : "玩家手令";
    return `${time} ${replaySideLabel(event.side)} · ${modeLabel}`;
  }
  if ([
    "command_dispatched",
    "command_executing",
    "command_completed",
    "command_overwritten",
    "command_failed"
  ].includes(event.type)) {
    const status = {
      command_dispatched: "主帅命令已分发",
      command_executing: "主帅命令执行中",
      command_completed: "主帅已到达目标",
      command_overwritten: "主帅命令被覆盖",
      command_failed: "主帅命令失败"
    }[event.type];
    return `${time} ${replaySideLabel(event.side)} · ${status}`;
  }
  if (event.type === "command_rejected") {
    return `${time} ${replaySideLabel(event.side)} · Agent 命令被拒绝（${event.reason || "权限或会话失效"}）`;
  }
  if (event.type === "agent_disconnect") {
    return `${time} ${event.agentName || event.agentId || "Agent"} · 断开连接`;
  }
  if (event.type === "agent_reconnect") {
    return `${time} ${event.agentName || event.agentId || "Agent"} · 恢复连接`;
  }
  if (event.type === "death") {
    return `${time} ${replaySideLabel(event.side)} · ${TYPES[event.unitType]?.name || event.unitType || "单位"}阵亡`;
  }
  if (event.type === "attack") {
    return `${time} ${replaySideLabel(event.side)} · ${TYPES[event.unitType]?.name || event.unitType || "单位"}攻击`;
  }
  if (event.type === "charge_impact") {
    return `${time} ${replaySideLabel(event.side)} · 骑兵${event.blocked ? "撞击受阻" : "有效冲锋"}`;
  }
  if (event.type === "volley") {
    return `${time} ${replaySideLabel(event.side)} · 弓兵齐射`;
  }
  if (event.type === "battle_end") {
    return `${time} · 战斗结束（${event.outcome || "draw"}）`;
  }
  return `${time} · ${event.type || "战斗事件"}`;
}

function inferReplaySide(state, index, record) {
  if (state[10] === "player" || state[10] === "enemy") return state[10];
  const playerCount = Object.values(record.initial?.playerRoster || {})
    .reduce((sum, value) => sum + value, 0);
  const enemyCount = Object.values(record.initial?.enemyRoster || {})
    .reduce((sum, value) => sum + value, 0);
  const id = Number(state[0]);
  if (id <= playerCount) return "player";
  if (id <= playerCount + enemyCount) return "enemy";
  if (state[8] === "commander") {
    return id === playerCount + enemyCount + 1 ? "player" : "enemy";
  }
  return index < (record.frames[0]?.units?.length || 0) / 2 ? "player" : "enemy";
}

function prepareReplayWorld(record) {
  const frame = record?.frames?.[0];
  if (!frame?.units?.length) return false;
  const existingSides = new Map(game.units.map((unit) => [unit.id, unit.side]));
  clearBattle();
  game.replayPresentationEvents = new Map();
  for (const event of record.events || []) {
    if (
      !["attack", "death"].includes(event.type) ||
      !Number.isInteger(event.unitId)
    ) continue;
    const entry = game.replayPresentationEvents.get(event.unitId) || {
      attack: [],
      death: []
    };
    entry[event.type].push(event);
    game.replayPresentationEvents.set(event.unitId, entry);
  }
  for (const entry of game.replayPresentationEvents.values()) {
    entry.attack.sort((first, second) => first.time - second.time);
    entry.death.sort((first, second) => first.time - second.time);
  }
  game.recording = record;
  game.apiSession = record.battleId || null;
  for (let index = 0; index < frame.units.length; index += 1) {
    const state = frame.units[index];
    const side = state[10] || existingSides.get(state[0]) ||
      inferReplaySide(state, index, record);
    createUnit({
      side,
      type: state[8],
      position: new THREE.Vector3(state[1], 0, state[2]),
      formation: state[9] || "line",
      slot: index,
      unitId: state[0]
    });
  }
  return true;
}

function latestReplayPresentationEvent(unitId, type, time) {
  const events = game.replayPresentationEvents.get(unitId)?.[type] || [];
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index].time <= time + 0.0001) return events[index];
  }
  return null;
}

function applyReplayFrame(index, alpha = 0, updateClock = true) {
  const frames = game.recording?.frames || [];
  if (frames.length === 0) return;
  const safeIndex = clamp(index, 0, frames.length - 1);
  const frame = frames[safeIndex];
  const nextFrame = frames[Math.min(frames.length - 1, safeIndex + 1)];
  const byId = new Map(frame.units.map((state) => [state[0], state]));
  const nextById = new Map(nextFrame.units.map((state) => [state[0], state]));
  const isFinalFrame = safeIndex >= frames.length - 1;
  const displayTime = isFinalFrame &&
    game.replay.playTime > frame.time
    ? clamp(
        game.replay.playTime,
        frame.time,
        game.recording.presentationDuration || frame.time
      )
    : frame.time + (nextFrame.time - frame.time) * alpha;
  const previousDisplayTime = game.replay.lastDisplayTime ?? displayTime;
  for (const unit of game.units) {
    const state = byId.get(unit.id);
    if (!state) continue;
    const next = nextById.get(unit.id) || state;
    unit.pos.set(
      state[1] + (next[1] - state[1]) * alpha,
      0,
      state[2] + (next[2] - state[2]) * alpha
    );
    unit.hp = state[3];
    unit.dead = Boolean(state[4]);
    unit.ammo = state[5];
    unit.facing.set(state[6], 0, state[7]);
    unit.formation = state[9];
    unit.visual.visible = !unit.dead || Boolean(unit.infantryController);
    unit.visual.position.copy(unit.pos);
    unit.visual.rotation.y = Math.atan2(unit.facing.x, unit.facing.z);
    unit.target = null;
    unit.pendingAttack = null;
    unit.velocity.set(0, 0, 0);
    const frameDuration = Math.max(0, nextFrame.time - frame.time);
    const replaySpeed = unit.dead || frameDuration <= 0
      ? 0
      : Math.hypot(next[1] - state[1], next[2] - state[2]) / frameDuration;
    unit.speedCurrent = replaySpeed;
    const deathEvent = latestReplayPresentationEvent(
      unit.id,
      "death",
      displayTime
    );
    const attackEvent = latestReplayPresentationEvent(
      unit.id,
      "attack",
      displayTime
    );
    unit.presentation.deathStartedAt = deathEvent?.time ??
      (unit.dead ? frame.time : null);
    unit.presentation.attackStartedAt =
      deathEvent ? null : attackEvent?.time ?? null;
    if (unit.infantryController) {
      infantryModels.updateUnit(unit, {
        time: displayTime,
        deltaSeconds: displayTime - previousDisplayTime,
        speed: replaySpeed
      });
    }
  }
  game.replay.frameIndex = safeIndex;
  game.replay.lastDisplayTime = displayTime;
  if (updateClock) game.replay.playTime = frame.time;
  const replayDuration = game.recording.presentationDuration ||
    game.recording.duration ||
    frames[frames.length - 1].time;
  $("replay-time").textContent =
    `${formatTime(displayTime)} / ${formatTime(replayDuration)}`;
  $("battle-clock").textContent = formatTime(displayTime);
  $("replay-progress").max = String(Math.max(0, frames.length - 1));
  $("replay-progress").value = String(safeIndex);
  const events = game.recording.events
    .filter((event) => event.time <= displayTime && event.type !== "log")
    .slice(-5);
  const container = $("replay-events");
  container.replaceChildren();
  for (const event of events) {
    const span = document.createElement("span");
    span.textContent = formatReplayEvent(event);
    container.append(span);
  }
  if (events.length === 0) {
    const span = document.createElement("span");
    span.textContent = "尚未发生指挥事件";
    container.append(span);
  }
}

function startReplay(recording = game.recording) {
  if (!recording || recording.frames.length < 2) {
    showToast("当前没有可回放的战斗记录");
    return false;
  }
  const returnPhase = game.phase === "battle" ? "result" : game.phase;
  if (!prepareReplayWorld(recording)) {
    showToast("战录缺少单位检查点");
    return false;
  }
  game.phase = "replay";
  game.replay = {
    playing: true,
    speed: Number($("replay-speed").value || 1),
    frameIndex: 0,
    playTime: 0,
    returnPhase
  };
  $("deployment").hidden = true;
  $("result-screen").hidden = true;
  $("pause-veil").hidden = true;
  $("game-hud").hidden = true;
  $("replay-hud").hidden = false;
  $("battle-stamp").hidden = false;
  $("replay-play").textContent = "Ⅱ";
  input.distance = 18;
  input.pitch = 0.34;
  applyReplayFrame(0);
  return true;
}

function exitReplay() {
  if (game.phase !== "replay") return;
  game.replay.playing = false;
  $("replay-hud").hidden = true;
  if (game.replay.returnPhase === "deploy") {
    returnToDeployment();
    return;
  }
  game.phase = "result";
  $("result-screen").hidden = false;
  $("game-hud").hidden = true;
  applyReplayFrame(game.recording.frames.length - 1);
}

function updateReplay(dt) {
  if (game.phase !== "replay" || !game.replay.playing) return;
  game.replay.playTime += dt * game.replay.speed;
  const frames = game.recording.frames;
  const finalTime = Math.max(
    frames[frames.length - 1].time,
    game.recording.presentationDuration || 0
  );
  if (game.replay.playTime >= finalTime) {
    game.replay.playTime = finalTime;
    game.replay.playing = false;
    $("replay-play").textContent = "▶";
  }
  const index = findReplayFrameIndex(game.replay.playTime);
  const frame = frames[index];
  const next = frames[Math.min(frames.length - 1, index + 1)];
  const alpha = next.time > frame.time
    ? clamp((game.replay.playTime - frame.time) / (next.time - frame.time), 0, 1)
    : 0;
  applyReplayFrame(index, alpha, false);
}

function replayControlLabel(controls) {
  const label = (mode) => mode === "external"
    ? "Agent"
    : mode === "cpu"
      ? "CPU"
      : "玩家";
  return `${label(controls?.player)} vs ${label(controls?.enemy)}`;
}

function replayAgentLabel(agent) {
  if (!agent) return "无";
  return `${agent.name || agent.agentId || "Agent"} ${agent.version || ""}`.trim();
}

async function loadReplayLibrary() {
  const list = $("replay-library-list");
  list.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "text-muted";
  loading.textContent = "正在读取战录…";
  list.append(loading);
  try {
    const response = await fetch("/api/replays", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "无法读取战录");
    list.replaceChildren();
    if (!payload.replays?.length) {
      const empty = document.createElement("p");
      empty.className = "text-muted";
      empty.textContent = "还没有已保存的战斗记录。";
      list.append(empty);
      return;
    }
    for (const replay of payload.replays) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "replay-library-item";

      const identity = document.createElement("span");
      const title = document.createElement("strong");
      title.textContent = replay.battleId || replay.replayId;
      const time = document.createElement("small");
      time.textContent = new Date(replay.savedAt || replay.createdAt || Date.now())
        .toLocaleString("zh-CN", { hour12: false });
      identity.append(title, time);

      const sides = document.createElement("span");
      sides.textContent =
        `${replayControlLabel(replay.controls)} · ` +
        `${replayAgentLabel(replay.agents?.player)} / ${replayAgentLabel(replay.agents?.enemy)}`;

      const duration = document.createElement("span");
      duration.textContent = formatTime(replay.duration || 0);

      const outcome = document.createElement("span");
      const outcomeLabels = {
        player: "玄甲胜",
        enemy: "赤烬胜",
        victory: "玄甲胜",
        defeat: "赤烬胜",
        draw: "和"
      };
      outcome.textContent = outcomeLabels[replay.result?.outcome] || "未知";

      button.append(identity, sides, duration, outcome);
      button.addEventListener("click", async () => {
        try {
          const loaded = await fetch(`/api/replays/${encodeURIComponent(replay.replayId)}`, {
            cache: "no-store"
          }).then(async (result) => {
            const body = await result.json();
            if (!result.ok) throw new Error(body.error || "读取失败");
            return body;
          });
          $("replay-library").hidden = true;
          startReplay(loaded.replay);
        } catch (error) {
          showToast(`战录加载失败：${error.message}`);
        }
      });
      list.append(button);
    }
  } catch (error) {
    list.replaceChildren();
    const failed = document.createElement("p");
    failed.className = "text-destructive";
    failed.textContent = `战录读取失败：${error.message}`;
    list.append(failed);
  }
}

function openReplayLibrary() {
  if (game.phase === "battle" || game.phase === "replay") {
    showToast("请在战斗结束或编军界面打开历史战录");
    return;
  }
  $("replay-library").hidden = false;
  loadReplayLibrary();
}

function jumpReplayEvent(direction) {
  if (game.phase !== "replay") return;
  const events = game.recording.events
    .filter((event) => event.type !== "log")
    .sort((first, second) => first.time - second.time);
  if (events.length === 0) return;
  const current = game.replay.playTime;
  const target = direction < 0
    ? [...events].reverse().find((event) => event.time < current - 0.001)
    : events.find((event) => event.time > current + 0.001);
  if (!target) return;
  game.replay.playing = false;
  $("replay-play").textContent = "▶";
  const index = findReplayFrameIndex(target.time);
  game.replay.playTime = target.time;
  applyReplayFrame(index, 0, true);
}

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / Math.max(1, height);
  camera.updateProjectionMatrix();
}

function animate(timestamp) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, Math.max(0, (timestamp - lastTimestamp) / 1000));
  lastTimestamp = timestamp;
  if (game.phase === "battle" && !game.paused) {
    const simulationStarted = performance.now();
    const fixedStep = 1 / 30;
    game.simulationAccumulator += dt;
    let steps = 0;
    while (game.simulationAccumulator >= fixedStep && steps < 3) {
      updateBattle(fixedStep);
      game.simulationAccumulator -= fixedStep;
      steps += 1;
    }
    if (steps === 3) game.simulationAccumulator = 0;
    recordPerformance("simulation", performance.now() - simulationStarted);
  } else {
    game.simulationAccumulator = 0;
  }
  if (game.phase === "result") updateResultInfantry(dt);
  if (game.phase === "replay") updateReplay(dt);
  updateCamera(dt);
  updateHud();
  publishState();
  pollOrders();
  refreshAgentSessions();
  if (
    !game.apiOnline &&
    performance.now() - game.lastHealthCheck > 1500
  ) {
    checkApiHealth();
  }
  const renderStarted = performance.now();
  renderer.render(scene, camera);
  recordPerformance("render", performance.now() - renderStarted);
}

window.Snowfield = {
  getState: serializeState,
  order: (side, group, action, target) => issueOrder(side, group, action, target),
  setControl,
  setFormation,
  setPaused,
  bindAgent,
  refreshAgentSessions,
  setCameraMode,
  focusCamera: focusSelectedOrCommander,
  getSelection: () => [...game.selection],
  setIntervention,
  start: startBattle,
  returnToDeployment,
  getApiStatus: () => ({
    online: game.apiOnline,
    cursor: game.apiCursor,
    session: game.apiSession,
    ready: game.apiSessionReady,
    lastError: game.apiLastError
  })
};

if (new URLSearchParams(window.location.search).has("test")) {
  window.Snowfield._test = {
    getCamera() {
      return {
        yaw: input.yaw,
        pitch: input.pitch,
        distance: input.distance,
        mode: game.cameraMode,
        focus: {
          x: Number(cameraTarget.x.toFixed(2)),
          z: Number(cameraTarget.z.toFixed(2))
        }
      };
    },
    setCamera({ yaw, pitch, distance, mode, focusX, focusZ } = {}) {
      if (Number.isFinite(yaw)) input.yaw = yaw;
      if (Number.isFinite(pitch)) input.pitch = clamp(pitch, 0.1, 1.08);
      if (Number.isFinite(distance)) input.distance = clamp(distance, 6, 100);
      if (mode) setCameraMode(mode);
      if (Number.isFinite(focusX) && Number.isFinite(focusZ)) {
        game.cameraFocus.set(focusX, 0, focusZ);
        game.cameraMode = CAMERA_MODES.FREE;
      }
      return this.getCamera();
    },
    eliminateUnit(id) {
      const unit = game.units.find((candidate) => candidate.id === id);
      if (!unit || unit.type === "commander") return false;
      killUnit(unit, null);
      return true;
    },
    reviveUnits(ids) {
      for (const id of ids) {
        const unit = game.units.find((candidate) => candidate.id === id);
        if (!unit || unit.type === "commander") continue;
        unit.dead = false;
        unit.hp = unit.maxHp;
        unit.visual.visible = true;
        if (unit.presentation) {
          unit.presentation.deathStartedAt = null;
          unit.presentation.attackStartedAt = null;
          unit.presentation.blockActive = false;
        }
      }
      return true;
    },
    infantry() {
      return infantryModels.diagnostics();
    },
    whenInfantryReady() {
      return infantryModels.loadPromise;
    },
    setStandardInfantryScenario(total) {
      const count = Math.max(0, Math.floor(Number(total) || 0));
      const playerCount = Math.ceil(count / 2);
      const enemyCount = count - playerCount;
      game.roster = playerCount > 0 ? { sword: playerCount } : {};
      game.enemyRoster = enemyCount > 0 ? { sword: enemyCount } : {};
      game.formations = { sword: "line" };
      game.enemyFormations = { sword: "line" };
      updateDeployment();
      return {
        requested: count,
        player: playerCount,
        enemy: enemyCount
      };
    },
    renderStats() {
      return {
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        points: renderer.info.render.points,
        lines: renderer.info.render.lines,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        jsHeapBytes: performance.memory?.usedJSHeapSize ?? null,
        infantry: infantryModels.diagnostics()
      };
    },
    getInfantryAnimation(id) {
      const unit = game.units.find((candidate) => candidate.id === id);
      if (!unit) return null;
      let skeletonRootId = null;
      unit.infantryModel?.traverse((child) => {
        if (!skeletonRootId && child.isBone) skeletonRootId = child.uuid;
      });
      const materials = new Map();
      unit.infantryModel?.traverse((child) => {
        if (!child.isMesh) return;
        const values = Array.isArray(child.material)
          ? child.material
          : [child.material];
        for (const material of values) {
          if (material) {
            materials.set(material.uuid, {
              name: material.name,
              uuid: material.uuid,
              color: material.color?.getHexString?.() || null
            });
          }
        }
      });
      return {
        id: unit.id,
        side: unit.side,
        type: unit.type,
        position: {
          x: Number(unit.pos.x.toFixed(3)),
          z: Number(unit.pos.z.toFixed(3))
        },
        visualVisible: unit.visual.visible,
        visualPosition: {
          x: Number(unit.visual.position.x.toFixed(3)),
          y: Number(unit.visual.position.y.toFixed(3)),
          z: Number(unit.visual.position.z.toFixed(3))
        },
        visualScale: {
          x: Number(unit.visual.scale.x.toFixed(3)),
          y: Number(unit.visual.scale.y.toFixed(3)),
          z: Number(unit.visual.scale.z.toFixed(3))
        },
        modelVisible: unit.infantryModel?.visible ?? false,
        modelScale: unit.infantryModel?.scale.x ?? null,
        ready: Boolean(unit.infantryReady),
        state: unit.infantryController?.activeState || null,
        sample: unit.infantryController?.lastSample || null,
        skeletonRootId,
        materials: [...materials.values()]
          .sort((first, second) => first.name.localeCompare(second.name)),
        presentation: { ...unit.presentation }
      };
    },
    seekReplay(time) {
      if (game.phase !== "replay") return null;
      game.replay.playing = false;
      game.replay.playTime = clamp(
        Number(time) || 0,
        0,
        game.recording.presentationDuration || game.recording.duration || 0
      );
      const index = findReplayFrameIndex(game.replay.playTime);
      const frame = game.recording.frames[index];
      const next = game.recording.frames[
        Math.min(game.recording.frames.length - 1, index + 1)
      ];
      const alpha = next.time > frame.time
        ? clamp((game.replay.playTime - frame.time) / (next.time - frame.time), 0, 1)
        : 0;
      applyReplayFrame(index, alpha, true);
      return {
        time: game.replay.playTime,
        frameIndex: index,
        alpha
      };
    },
    replayClock() {
      return {
        phase: game.phase,
        playing: Boolean(game.replay.playing),
        speed: game.replay.speed,
        playTime: game.replay.playTime
      };
    },
    replayEvents(type = null) {
      return (game.recording?.events || [])
        .filter((event) => !type || event.type === type)
        .map((event) => ({ ...event }));
    },
    setSelection(ids) {
      return setSelection(ids, "replace");
    },
    getSelection() {
      const units = selectedUnitObjects();
      return {
        ids: [...game.selection],
        count: units.length,
        formations: { ...game.tempFormations },
        center: selectionCenter(),
        pendingCommand: game.pendingCommand
      };
    },
    projectedUnit(id) {
      return projectedUnits("player", true).find((unit) => unit.id === id) || null;
    },
    projectedUnitAny(id) {
      const unit = game.units.find((candidate) => candidate.id === id);
      if (!unit || unit.dead) return null;
      return projectedUnits(unit.side, true).find((candidate) => candidate.id === id) || null;
    },
    issueSelectionCommand(action, target = null) {
      return issueSelectedUnitCommand(action, target);
    },
    getUnitOrder(id) {
      return game.unitOrders.player.get(id) || null;
    },
    getEffectiveOrder(id) {
      const unit = game.units.find((candidate) => candidate.id === id);
      return unit ? orderFor(unit) : null;
    },
    getUnit(id) {
      const unit = game.units.find((candidate) => candidate.id === id);
      return unit
        ? {
            id: unit.id,
            side: unit.side,
            type: unit.type,
            x: unit.pos.x,
            z: unit.pos.z,
            dead: unit.dead,
            formation: unit.formation,
            formationTarget: {
              x: unit.formationTarget.x,
              z: unit.formationTarget.z
            }
          }
        : null;
    },
    placeUnit(id, {
      x,
      z,
      facingX,
      facingZ,
      attackTimer
    } = {}) {
      const unit = game.units.find((candidate) => candidate.id === id);
      if (!unit) return false;
      if (Number.isFinite(x) && Number.isFinite(z)) {
        unit.pos.set(x, 0, z);
        unit.home.copy(unit.pos);
        unit.formationTarget.copy(unit.pos);
      }
      if (Number.isFinite(facingX) && Number.isFinite(facingZ)) {
        unit.facing.set(facingX, 0, facingZ).normalize();
      }
      if (Number.isFinite(attackTimer)) unit.attackTimer = attackTimer;
      unit.velocity.set(0, 0, 0);
      unit.speedCurrent = 0;
      unit.pendingAttack = null;
      unit.visual.position.copy(unit.pos);
      unit.visual.rotation.y = Math.atan2(unit.facing.x, unit.facing.z);
      return true;
    },
    hideOtherVisuals(ids) {
      const keep = new Set(ids);
      for (const unit of game.units) {
        if (!keep.has(unit.id)) unit.visual.visible = false;
      }
      return true;
    },
    applySelectedFormation,
    saveSelectedFormation,
    recallFormation,
    setIntervention,
    endBattle(outcome = "victory", reason = "测试结束") {
      endBattle(outcome, reason);
      return game.phase;
    },
    isolatePair(playerType = "lancer", enemyType = "archer", openTarget = false) {
      if (game.phase !== "battle") return null;
      const playerUnit = game.units.find((unit) =>
        unit.side === "player" && unit.type === playerType
      );
      const enemyUnit = game.units.find((unit) =>
        unit.side === "enemy" && unit.type === enemyType
      );
      if (!playerUnit || !enemyUnit) return null;
      let index = 0;
      for (const unit of game.units) {
        if (unit === playerUnit || unit === enemyUnit) continue;
        const sideZ = unit.side === "player" ? 72 : -72;
        unit.pos.set(((index % 10) - 5) * 3, 0, sideZ + Math.floor(index / 10) * 2);
        unit.home.copy(unit.pos);
        unit.formationTarget.copy(unit.pos);
        unit.target = null;
        unit.pendingAttack = null;
        unit.velocity.set(0, 0, 0);
        if (unit.type !== "commander") {
          unit.dead = true;
          unit.visual.visible = false;
        }
        index += 1;
      }
      playerUnit.dead = false;
      playerUnit.hp = playerUnit.maxHp;
      playerUnit.visual.visible = true;
      playerUnit.pos.set(0, 0, 20);
      playerUnit.home.copy(playerUnit.pos);
      playerUnit.formationTarget.copy(playerUnit.pos);
      playerUnit.target = enemyUnit;
      playerUnit.attackTimer = 0;
      initializeChargeState(playerUnit);
      playerUnit.chargePhase = "ready";
      playerUnit.chargeCooldown = 0;
      playerUnit.chargeImpacts = 0;
      playerUnit.chargeDistance = 0;
      enemyUnit.dead = false;
      enemyUnit.hp = enemyUnit.maxHp;
      enemyUnit.visual.visible = true;
      enemyUnit.pos.set(0, 0, 0);
      enemyUnit.home.copy(enemyUnit.pos);
      enemyUnit.formationTarget.set(openTarget ? 20 : 0, 0, openTarget ? 20 : 0);
      enemyUnit.target = playerUnit;
      enemyUnit.attackTimer = 0.5;
      enemyUnit.pendingAttack = null;
      return {
        playerId: playerUnit.id,
        enemyId: enemyUnit.id,
        playerType: playerUnit.type,
        enemyType: enemyUnit.type
      };
    },
    isolateCommanders() {
      if (game.phase !== "battle") return false;
      let nonCommanderIndex = 0;
      for (const unit of game.units) {
        if (unit.type === "commander") {
          unit.dead = false;
          unit.hp = unit.maxHp;
          unit.visual.visible = true;
          unit.attackTimer = 0;
          unit.chargeCooldown = 0;
          unit.target = null;
          unit.pos.set(unit.side === "player" ? 0 : 0, 0, unit.side === "player" ? 6 : -2);
          unit.velocity.set(0, 0, 0);
          continue;
        }
        const sideZ = unit.side === "player" ? 72 : -72;
        const lane = (nonCommanderIndex % 12) - 5.5;
        const row = Math.floor(nonCommanderIndex / 12);
        unit.pos.set(lane * 2.4, 0, sideZ + (unit.side === "player" ? row * 2 : -row * 2));
        unit.home.copy(unit.pos);
        unit.target = null;
        unit.velocity.set(0, 0, 0);
        nonCommanderIndex += 1;
      }
      return true;
    }
  };
}

window.addEventListener("beforeunload", () => {
  infantryModels.dispose();
});

createArmyPanel();
setBalancedRoster();
generateEnemyArmy();
bindEvents();
resize();
input.pitch = 0.58;
input.distance = 68;
cameraTarget.set(0, 0, 0);
updateHud();
updateControlUi();
checkApiHealth();
requestAnimationFrame(animate);
