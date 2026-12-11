import * as THREE from "three";
import { ReplayController, REPLAY_SPEEDS } from "./replay-controller.js";
import { ReplayState } from "./replay-state.js";
import {
  eventsForCommand,
  eventsForUnit,
  eventMatches,
  eventUnits,
  filterEvents,
  keyEvents,
  pageEvents
} from "./replay-timeline.js";

const $ = (id) => document.getElementById(id);
const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
const PAGE_SIZE = 50;
const TYPE_LABELS = {
  spear: "长枪兵",
  sword: "刀盾兵",
  archer: "弓兵",
  lancer: "枪骑兵",
  horsearcher: "弓骑兵",
  commander: "主帅"
};
const SIDE_LABELS = { player: "玄甲军", enemy: "赤烬军" };
const EVENT_LABELS = {
  battle_start: "战斗开始",
  battle_end: "战斗结束",
  agent_decision: "Agent 决策",
  command: "命令",
  decision_complete: "决策完成",
  decision_result_snapshot: "决策后观测",
  decision_final_summary: "决策结算",
  movement: "移动任务",
  movement_sample: "移动采样",
  attack: "攻击",
  block: "格挡",
  charge: "冲锋",
  death: "死亡",
  synergy_opportunity: "协同机会",
  synergy_interaction: "协同互动",
  synergy_outcome: "协同结果",
  replay_snapshot: "全场 Keyframe"
};
const CAPABILITY_LABELS = {
  event_complete: "事件完整",
  state_complete: "全场状态完整",
  sampled_state: "真实采样",
  partial_replay: "部分回放",
  approximate_interpolation: "允许近似插值"
};
const TAB_LABELS = {
  events: "事件",
  decision: "决策",
  unit: "单位",
  formation: "编队",
  movement: "移动",
  synergy: "协同",
  stats: "统计"
};

const appState = {
  ready: false,
  loading: false,
  experiments: [],
  experimentId: null,
  matches: [],
  matchId: null,
  model: null,
  replayState: null,
  controller: null,
  time: 0,
  selectedEvent: null,
  selectedDecisionId: null,
  selectedCommandId: null,
  selectedUnitId: null,
  detailTab: "events",
  eventPage: 1,
  commandPage: 1,
  unitPage: 1,
  movementPage: 1,
  synergyPage: 1,
  eventType: "",
  eventSide: "",
  showAllTracks: false,
  showMarkers: true,
  showEventOverlay: true,
  highlightedUnitIds: new Set(),
  importedMatches: [],
  comparison: null,
  lastDetailRefresh: 0,
  lastStateFrame: null,
  fatalErrors: []
};

function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== "") node.textContent = String(text);
  return node;
}

function button(label, className = "", onClick = null) {
  const node = element("button", className, label);
  node.type = "button";
  if (onClick) node.addEventListener("click", onClick);
  return node;
}

function clear(node) {
  node.replaceChildren();
}

function formatTime(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const rest = value - minutes * 60;
  return `${String(minutes).padStart(2, "0")}:${rest.toFixed(2).padStart(5, "0")}`;
}

function formatClock(seconds) {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shortId(value, length = 10) {
  if (value == null) return "—";
  const text = String(value);
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

function status(message, tone = "") {
  const node = $("replay-status");
  node.textContent = message;
  node.className = `replay-status${tone ? ` ${tone}` : ""}`;
  node.hidden = !message;
}

function showError(error) {
  const message = error instanceof Error ? error.message : String(error);
  status(`复盘加载失败：${message}`, "error");
  console.error(error);
}

function sideForEvent(event) {
  return event.data?.side || event.data?.attackerSide || null;
}

function eventSummary(event) {
  const data = event.data || {};
  if (event.eventType === "agent_decision") {
    return `${data.tacticalState || "决策"} · ${data.reasonTrace?.[0]?.code || "已记录原因"}`;
  }
  if (event.eventType === "command") {
    return `${data.action || data.type || "命令"} · ${data.squadId || data.commandId || event.commandId || ""}`;
  }
  if (event.eventType === "movement") {
    return `${data.action || data.commandType || "移动"} · ${data.status || data.eventType || ""}`;
  }
  if (event.eventType === "movement_sample") {
    return `单位 ${data.unitId ?? event.unitId ?? "—"} · 距目标 ${Number(data.distance || 0).toFixed(2)}`;
  }
  if (event.eventType === "attack") {
    if (data.blocked) {
      return `${data.attackerId ?? "—"} → ${data.targetId ?? "—"} · 格挡`;
    }
    return `${data.attackerId ?? "—"} → ${data.targetId ?? "—"} · ${data.damage ? Number(data.damage).toFixed(1) : "未命中"}`;
  }
  if (event.eventType === "block") {
    return `${data.attackerId ?? "—"} → ${data.targetId ?? "—"} · 格挡`;
  }
  if (event.eventType === "death") {
    return `单位 ${data.unitId ?? event.unitId ?? "—"} · ${data.killerId ? `由 ${data.killerId} 击杀` : "死亡"}`;
  }
  if (event.eventType.startsWith("synergy_")) {
    return data.label || data.synergyType || data.eventOutcome || "兵种协同";
  }
  if (event.eventType === "replay_snapshot") {
    return `${data.snapshotKind || "keyframe"} · ${data.units?.length || 0} 单位`;
  }
  if (event.eventType === "battle_start") return "真实比赛记录起点";
  if (event.eventType === "battle_end") {
    return `${data.terminationReason || "结束"} · ${data.outcome || ""}`;
  }
  return data.reason || data.status || event.rawEventType || "已记录事件";
}

function makeBadge(label, className = "") {
  return element("span", `badge${className ? ` ${className}` : ""}`, label);
}

function makeKV(entries) {
  const grid = element("dl", "kv-grid");
  for (const [label, value] of entries) {
    grid.append(element("dt", "", label), element("dd", "", value ?? "—"));
  }
  return grid;
}

function makeSection(title, content = null) {
  const section = element("section", "detail-section");
  const heading = element("h3", "", title);
  section.append(heading);
  if (content) section.append(content);
  return section;
}

function makeEmpty(text) {
  return element("p", "empty-copy", text);
}

function pager(total, page, onChange, pageSize = PAGE_SIZE) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const row = element("div", "pager");
  const previous = button("‹ 上一页", "", () => onChange(Math.max(1, page - 1)));
  const next = button("下一页 ›", "", () => onChange(Math.min(pageCount, page + 1)));
  previous.disabled = page <= 1;
  next.disabled = page >= pageCount;
  row.append(
    previous,
    element("span", "", `${page} / ${pageCount} · ${total} 项`),
    next
  );
  return row;
}

async function jsonFetch(url, options = {}) {
  const response = await fetch(url, {
    cache: "no-store",
    ...options,
    headers: {
      accept: "application/json",
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    throw new Error(payload.error || `${response.status} ${response.statusText}`);
  }
  return payload;
}

const canvas = $("replay-field");
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: false
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf8f8f4);
scene.fog = new THREE.Fog(0xf8f8f4, 120, 290);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 700);
const world = new THREE.Group();
scene.add(world);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(360, 360),
  new THREE.MeshBasicMaterial({ color: 0xf8f8f4 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.03;
world.add(ground);
const grid = new THREE.GridHelper(180, 36, 0xd1d2cb, 0xe7e7e1);
grid.position.y = -0.018;
world.add(grid);

scene.add(new THREE.HemisphereLight(0xffffff, 0xe5e4dd, 2.4));
const sun = new THREE.DirectionalLight(0xffffff, 1.3);
sun.position.set(-30, 70, 20);
scene.add(sun);

const unitLayer = new THREE.Group();
const trackLayer = new THREE.Group();
const overlayLayer = new THREE.Group();
world.add(unitLayer, trackLayer, overlayLayer);

const segmentsByType = new Map();
const materialsBySide = new Map();
const deadMaterial = new THREE.LineBasicMaterial({
  color: 0x7d8077,
  transparent: true,
  opacity: 0.24
});
const ringGeometry = new THREE.RingGeometry(0.62, 0.78, 32);
const ringMaterial = new THREE.MeshBasicMaterial({
  color: 0xb18a48,
  transparent: true,
  opacity: 0.92,
  side: THREE.DoubleSide,
  depthWrite: false
});
const currentUnitFrames = new Map();

function segmentsFor(type) {
  if (segmentsByType.has(type)) return segmentsByType.get(type);
  const body = [
    [[0, 0.7, 0], [0, 1.42, 0]],
    [[0, 0.7, 0], [-0.22, 0.03, 0.08]],
    [[0, 0.7, 0], [0.22, 0.03, -0.08]],
    [[-0.3, 1.2, 0], [0.3, 1.2, 0]]
  ];
  for (let index = 0; index < 8; index += 1) {
    const first = (index / 8) * Math.PI * 2;
    const second = ((index + 1) / 8) * Math.PI * 2;
    body.push([
      [Math.cos(first) * 0.15, 1.58 + Math.sin(first) * 0.15, 0],
      [Math.cos(second) * 0.15, 1.58 + Math.sin(second) * 0.15, 0]
    ]);
  }
  if (type === "spear") {
    body.push([[0.3, 1.05, 0.12], [0.34, 1.48, 3.25]]);
  } else if (type === "sword") {
    body.push([[0.3, 1.05, 0.1], [0.35, 1.55, 0.86]]);
  } else if (type === "lancer") {
    body.push([[0.3, 1.05, 0.1], [0.38, 1.72, 4.06]]);
    body.push([[-0.42, 0.55, -0.42], [0.42, 0.55, 0.42]]);
  } else if (type === "archer") {
    body.push(
      [[0.3, 1.08, 0.1], [0.45, 1.46, 0.28]],
      [[0.45, 1.46, 0.28], [0.45, 0.7, 0.28]],
      [[0.45, 0.7, 0.28], [0.3, 1.08, 0.1]]
    );
  } else if (type === "horsearcher") {
    body.push(
      [[-0.44, 0.48, -0.45], [0.44, 0.48, 0.45]],
      [[0.3, 1.08, 0.1], [0.46, 1.45, 0.3]],
      [[0.46, 1.45, 0.3], [0.46, 0.72, 0.3]],
      [[0.46, 0.72, 0.3], [0.3, 1.08, 0.1]]
    );
  } else if (type === "commander") {
    body.push(
      [[0.34, 1.06, 0.08], [0.38, 1.72, 1.2]],
      [[0.38, 1.72, 1.2], [0.66, 1.98, 1.2]],
      [[0.38, 1.72, 1.2], [0.38, 2.22, 1.2]]
    );
  }
  segmentsByType.set(type, body);
  return body;
}

function materialFor(side) {
  if (materialsBySide.has(side)) return materialsBySide.get(side);
  const material = new THREE.LineBasicMaterial({
    color: side === "enemy" ? 0xa54435 : 0x33485e
  });
  materialsBySide.set(side, material);
  return material;
}

function createLineBatch(color, material, capacity = 24_000) {
  const positions = new Float32Array(capacity * 3);
  const geometry = new THREE.BufferGeometry();
  const attribute = new THREE.BufferAttribute(positions, 3);
  attribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", attribute);
  geometry.setDrawRange(0, 0);
  const line = new THREE.LineSegments(geometry, material);
  line.frustumCulled = false;
  unitLayer.add(line);
  return {
    geometry,
    attribute,
    line,
    positions,
    capacity,
    count: 0
  };
}

const lineBatches = {
  player: createLineBatch(0x33485e, materialFor("player")),
  enemy: createLineBatch(0xa54435, materialFor("enemy")),
  dead: createLineBatch(0x7d8077, deadMaterial)
};
const selectionMesh = new THREE.InstancedMesh(ringGeometry, ringMaterial, 600);
selectionMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
selectionMesh.frustumCulled = false;
selectionMesh.count = 0;
selectionMesh.rotation.x = 0;
unitLayer.add(selectionMesh);

const cameraState = {
  focus: new THREE.Vector3(0, 0, 0),
  yaw: -0.55,
  pitch: 0.72,
  distance: 88
};
let pointer = null;

function updateCamera() {
  const horizontal = Math.cos(cameraState.pitch) * cameraState.distance;
  camera.position.set(
    cameraState.focus.x + Math.sin(cameraState.yaw) * horizontal,
    cameraState.focus.y + Math.sin(cameraState.pitch) * cameraState.distance,
    cameraState.focus.z + Math.cos(cameraState.yaw) * horizontal
  );
  camera.lookAt(cameraState.focus);
}

function resizeRenderer() {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width));
  const height = Math.max(1, Math.round(rect.height));
  if (canvas.width !== width * renderer.getPixelRatio() ||
      canvas.height !== height * renderer.getPixelRatio()) {
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
}
window.addEventListener("resize", resizeRenderer);
new ResizeObserver(resizeRenderer).observe(canvas);
updateCamera();

function currentState() {
  if (!appState.replayState) return null;
  return appState.lastStateFrame || appState.replayState.stateAt(appState.time);
}

function updateUnitScene(frame) {
  if (!frame) {
    currentUnitFrames.clear();
    for (const batch of Object.values(lineBatches)) {
      batch.count = 0;
      batch.geometry.setDrawRange(0, 0);
      batch.line.visible = false;
    }
    selectionMesh.count = 0;
    selectionMesh.instanceMatrix.needsUpdate = true;
    return;
  }
  currentUnitFrames.clear();
  for (const batch of Object.values(lineBatches)) batch.count = 0;
  const selected = appState.selectedUnitId;
  const ringPositions = [];
  for (const unit of frame.units) {
    currentUnitFrames.set(unit.unitId, unit);
    const position = unit.position;
    if (unit.unitId === selected || appState.highlightedUnitIds.has(unit.unitId)) {
      if (position) ringPositions.push(position);
    }
    if (!position) continue;
    const batch = unit.dead
      ? lineBatches.dead
      : unit.side === "enemy"
        ? lineBatches.enemy
        : lineBatches.player;
    const facing = unit.facing || { x: 0, z: -1 };
    const angle = Math.atan2(facing.x || 0, facing.z || -1);
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const scale = unit.type === "commander" ? 1.25 : 1;
    for (const [from, to] of segmentsFor(unit.type)) {
      for (const [x, y, z] of [from, to]) {
        if (batch.count >= batch.capacity) break;
        const offset = batch.count * 3;
        batch.positions[offset] = position.x + (x * cosine + z * sine) * scale;
        batch.positions[offset + 1] = y * scale;
        batch.positions[offset + 2] = position.z + (-x * sine + z * cosine) * scale;
        batch.count += 1;
      }
    }
  }
  for (const batch of Object.values(lineBatches)) {
    batch.geometry.setDrawRange(0, batch.count);
    batch.attribute.needsUpdate = true;
    batch.line.visible = batch.count > 0;
  }
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(-Math.PI / 2, 0, 0)
  );
  const ringScale = new THREE.Vector3(1, 1, 1);
  selectionMesh.count = Math.min(ringPositions.length, selectionMesh.instanceMatrix.count);
  for (let index = 0; index < selectionMesh.count; index += 1) {
    const position = ringPositions[index];
    matrix.compose(
      new THREE.Vector3(position.x || 0, 0.035, position.z || 0),
      quaternion,
      ringScale
    );
    selectionMesh.setMatrixAt(index, matrix);
  }
  selectionMesh.instanceMatrix.needsUpdate = true;
}

function clearTrackLayer() {
  for (const child of [...trackLayer.children]) {
    trackLayer.remove(child);
    child.geometry?.dispose();
    child.material?.dispose?.();
  }
}

function drawTracks(frame) {
  clearTrackLayer();
  if (!appState.model) return;
  const selectedTracks = appState.showAllTracks
    ? Object.values(appState.model.tracks || {})
    : Object.values(appState.model.tracks || {}).filter((track) =>
        track.unitId === appState.selectedUnitId
      );
  for (const track of selectedTracks) {
    if (track.samples.length < 2) continue;
    const points = track.samples
      .filter((sample) => sample.position)
      .map((sample) => new THREE.Vector3(
        sample.position.x || 0,
        0.04,
        sample.position.z || 0
      ));
    if (points.length < 2) continue;
    const unit = frame?.units.find((candidate) => candidate.unitId === track.unitId);
    const color = unit?.side === "enemy" ? 0xa54435 : 0x33485e;
    const material = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: appState.showAllTracks ? 0.18 : 0.72
    });
    trackLayer.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material));
  }
}

function clearOverlayLayer() {
  for (const child of [...overlayLayer.children]) {
    overlayLayer.remove(child);
    child.geometry?.dispose();
    child.material?.dispose?.();
  }
}

function drawSelectedEventOverlay(frame) {
  clearOverlayLayer();
  const event = appState.selectedEvent;
  if (!event || !frame || !appState.showEventOverlay) return;
  if (event.eventType === "attack" || event.eventType === "block") {
    const data = event.data || {};
    const points = [data.attackerPosition, data.targetPosition]
      .filter((position) => position && Number.isFinite(position.x) &&
        Number.isFinite(position.z))
      .map((position) => new THREE.Vector3(
        position.x,
        1.05,
        position.z
      ));
    if (points.length === 2) {
      overlayLayer.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineBasicMaterial({
          color: event.eventType === "block" ? 0xb18a48 : 0xa54435,
          transparent: true,
          opacity: 0.78
        })
      ));
    }
    for (const point of points) {
      const marker = new THREE.Mesh(
        new THREE.RingGeometry(0.22, 0.34, 20),
        new THREE.MeshBasicMaterial({
          color: event.eventType === "block" ? 0xb18a48 : 0xa54435,
          transparent: true,
          opacity: 0.8,
          side: THREE.DoubleSide,
          depthWrite: false
        })
      );
      marker.rotation.x = -Math.PI / 2;
      marker.position.copy(point);
      overlayLayer.add(marker);
    }
  }
  if (event.eventType.startsWith("synergy_")) {
    const ids = event.data?.participatingUnitIds || [];
    const points = ids
      .map((id) => frame.units.find((unit) => unit.unitId === id && unit.position))
      .filter(Boolean)
      .map((unit) => new THREE.Vector3(
        unit.position.x || 0,
        1.1,
        unit.position.z || 0
      ));
    if (points.length > 1) {
      const material = new THREE.LineBasicMaterial({
        color: 0xb18a48,
        transparent: true,
        opacity: 0.72
      });
      overlayLayer.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(points),
        material
      ));
    }
  }
}

function renderScene() {
  resizeRenderer();
  updateCamera();
  renderer.render(scene, camera);
}

function raycastUnit(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  let closest = null;
  let closestDistance = 20;
  for (const unit of currentUnitFrames.values()) {
    if (!unit.position) continue;
    const projected = new THREE.Vector3(
      unit.position.x || 0,
      1,
      unit.position.z || 0
    ).project(camera);
    if (projected.z < -1 || projected.z > 1) continue;
    const x = rect.left + (projected.x * 0.5 + 0.5) * rect.width;
    const y = rect.top + (-projected.y * 0.5 + 0.5) * rect.height;
    const distance = Math.hypot(clientX - x, clientY - y);
    if (distance < closestDistance) {
      closest = unit.unitId;
      closestDistance = distance;
    }
  }
  return closest;
}

canvas.addEventListener("contextmenu", (event) => event.preventDefault());
canvas.addEventListener("pointerdown", (event) => {
  canvas.setPointerCapture(event.pointerId);
  pointer = {
    id: event.pointerId,
    button: event.button,
    x: event.clientX,
    y: event.clientY,
    moved: false,
    focusX: cameraState.focus.x,
    focusZ: cameraState.focus.z
  };
});
canvas.addEventListener("pointermove", (event) => {
  if (!pointer || pointer.id !== event.pointerId) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  if (Math.hypot(dx, dy) > 3) pointer.moved = true;
  if (pointer.button === 2) {
    cameraState.yaw -= dx * 0.006;
    cameraState.pitch = Math.max(0.18, Math.min(1.35, cameraState.pitch + dy * 0.005));
    updateCamera();
  } else if (pointer.button === 1) {
    const scale = cameraState.distance * 0.0018;
    const rightX = Math.cos(cameraState.yaw);
    const rightZ = -Math.sin(cameraState.yaw);
    const forwardX = -Math.sin(cameraState.yaw);
    const forwardZ = -Math.cos(cameraState.yaw);
    cameraState.focus.x = pointer.focusX - rightX * dx * scale - forwardX * dy * scale;
    cameraState.focus.z = pointer.focusZ - rightZ * dx * scale - forwardZ * dy * scale;
    updateCamera();
  }
});
canvas.addEventListener("pointerup", (event) => {
  if (!pointer || pointer.id !== event.pointerId) return;
  if (!pointer.moved && pointer.button === 0) {
    const unitId = raycastUnit(event.clientX, event.clientY);
    selectUnit(unitId);
  }
  pointer = null;
});
canvas.addEventListener("pointercancel", () => {
  pointer = null;
});
canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  const scale = Math.exp(event.deltaY * 0.0012);
  cameraState.distance = Math.max(18, Math.min(175, cameraState.distance * scale));
  updateCamera();
}, { passive: false });

function resetCamera() {
  cameraState.focus.set(0, 0, 0);
  cameraState.yaw = -0.55;
  cameraState.pitch = 0.72;
  cameraState.distance = 88;
  updateCamera();
}
window.addEventListener("keydown", (event) => {
  if (event.code === "Space" && event.target === document.body) {
    event.preventDefault();
    togglePlay();
  } else if (event.code === "Home") {
    resetCamera();
  }
});

function renderCapabilities() {
  const target = $("capability-badges");
  clear(target);
  if (!appState.model) return;
  for (const capability of appState.model.manifest.capabilities || []) {
    const tone = capability === "partial_replay"
      ? "warning"
      : capability === "approximate_interpolation"
        ? "muted"
        : "accent";
    target.append(makeBadge(CAPABILITY_LABELS[capability] || capability, tone));
  }
}

function renderMatchHeading() {
  if (!appState.model) {
    $("match-title").textContent = "选择一场比赛";
    $("match-subtitle").textContent = "历史事件 · 采样状态 · 只读复盘";
    return;
  }
  const manifest = appState.model.manifest;
  $("match-title").textContent = `${manifest.playerStrategy} 对 ${manifest.enemyStrategy}`;
  $("match-subtitle").textContent =
    `${shortId(manifest.matchId, 16)} · 种子 ${manifest.seed} · ${manifest.actualDuration.toFixed(1)} 秒 · ${manifest.outcomeBasis || "结果"}`;
}

function renderFrameKind(frame) {
  const node = $("frame-kind");
  node.className = "frame-kind";
  if (!frame) {
    node.textContent = "未加载";
    return;
  }
  if (frame.source === "keyframe" && frame.exact) {
    node.textContent = `精确 Keyframe · ${frame.snapshotId?.slice(0, 8) || ""}`;
    node.classList.add("exact");
  } else if (frame.source === "interpolated_keyframes") {
    node.textContent = "近似插值 · 真实事件时间未改变";
    node.classList.add("approximate");
  } else if (frame.source === "partial_movement_samples") {
    node.textContent = "部分采样 · 未观测位置不显示";
    node.classList.add("partial");
  } else {
    node.textContent = frame.source || "历史状态";
  }
}

function renderTimeline() {
  if (!appState.controller) return;
  const controller = appState.controller;
  const duration = Math.max(0.001, controller.duration);
  $("replay-timeline").max = String(duration);
  $("replay-timeline").value = String(controller.time);
  $("replay-clock").textContent =
    `${formatTime(controller.time)} / ${formatTime(controller.duration)}`;
  $("replay-play").textContent = controller.playing ? "Ⅱ" : "▶";
  $("replay-play").setAttribute("aria-label", controller.playing ? "暂停" : "播放");
  $("event-markers").hidden = !appState.showMarkers;
}

function renderMarkers() {
  const target = $("event-markers");
  clear(target);
  if (!appState.model || !appState.controller) return;
  const events = filterEvents(appState.model.events, {
    type: appState.eventType || "",
    side: appState.eventSide || ""
  }).filter((event) => event.eventType !== "movement_sample");
  const duration = Math.max(0.001, appState.controller.duration);
  const bins = new Map();
  for (const event of events) {
    const bin = Math.floor((event.simTime / duration) * 160);
    if (!bins.has(bin)) bins.set(bin, []);
    bins.get(bin).push(event);
  }
  for (const [bin, group] of bins) {
    const marker = element("button", "event-marker");
    marker.type = "button";
    marker.style.left = `${Math.min(100, (bin / 160) * 100)}%`;
    marker.dataset.eventType = group[0].eventType;
    marker.title = `${formatTime(group[0].simTime)} · ${group.length} 个事件`;
    marker.addEventListener("click", () => {
      pause();
      seek(group[0].simTime);
      selectEvent(group[0]);
    });
    target.append(marker);
  }
}

function applyTime(time, { seekController = false } = {}) {
  if (!appState.replayState) return;
  if (seekController && appState.controller) {
    appState.controller.seek(time);
    time = appState.controller.time;
  }
  appState.time = time;
  appState.lastStateFrame = appState.replayState.stateAt(time);
  updateUnitScene(appState.lastStateFrame);
  drawTracks(appState.lastStateFrame);
  drawSelectedEventOverlay(appState.lastStateFrame);
  renderFrameKind(appState.lastStateFrame);
  renderTimeline();
  const now = performance.now();
  if (!appState.controller?.playing && now - appState.lastDetailRefresh > 80) {
    appState.lastDetailRefresh = now;
    renderDetailPanel();
  }
}

function pause() {
  if (!appState.controller) return;
  appState.controller.pause();
  renderTimeline();
}

function play() {
  if (!appState.controller) return;
  appState.controller.play();
  renderTimeline();
}

function togglePlay() {
  if (appState.controller?.playing) pause();
  else play();
}

function seek(time) {
  if (!appState.controller) return;
  appState.controller.pause();
  applyTime(time, { seekController: true });
}

function setSpeed(speed) {
  if (!appState.controller) return;
  appState.controller.setSpeed(Number(speed));
}

function lastEventFrame() {
  return performance.now();
}

function selectUnit(unitId) {
  appState.selectedUnitId = unitId == null ? null : Number(unitId);
  if (unitId != null) {
    appState.detailTab = "unit";
    activateTab("unit");
  }
  updateUnitScene(appState.lastStateFrame);
  drawTracks(appState.lastStateFrame);
  renderDetailPanel();
  lastEventFrame();
}

function selectEvent(event, { navigate = false } = {}) {
  appState.selectedEvent = event;
  if (event?.decisionId) appState.selectedDecisionId = event.decisionId;
  if (event?.commandId) appState.selectedCommandId = event.commandId;
  if (event && navigate) {
    if (event.eventType === "agent_decision") activateTab("decision");
    else if (event.eventType === "command") activateTab("decision");
    else if (event.eventType.startsWith("movement")) activateTab("movement");
    else if (event.eventType.startsWith("synergy_")) activateTab("synergy");
    else appState.detailTab = "events";
  }
  drawSelectedEventOverlay(appState.lastStateFrame);
  renderDetailPanel();
}

function activateTab(tab) {
  if (!TAB_LABELS[tab]) return;
  appState.detailTab = tab;
  for (const node of document.querySelectorAll("[data-tab]")) {
    node.classList.toggle("active", node.dataset.tab === tab);
  }
  renderDetailPanel();
}

function selectedDecision() {
  if (!appState.model?.decisions?.length) return null;
  if (appState.selectedDecisionId) {
    const selected = appState.model.decisions.find((decision) =>
      decision.decisionId === appState.selectedDecisionId
    );
    if (selected) return selected;
  }
  return [...appState.model.decisions]
    .reverse()
    .find((decision) => decision.simTime <= appState.time + 0.0001) ||
    appState.model.decisions[0];
}

function selectedUnitFrame() {
  return currentState()?.units.find((unit) => unit.unitId === appState.selectedUnitId) || null;
}

function selectedCommand(commandId = appState.selectedCommandId) {
  return appState.model?.commands.find((command) => command.commandId === commandId) || null;
}

function commandForDecision(decision) {
  if (!decision || !appState.model) return [];
  const ids = new Set(decision.commands || []);
  return appState.model.commands.filter((command) => ids.has(command.commandId));
}

function highlightCommand(command) {
  if (!command) return;
  appState.selectedCommandId = command.commandId;
  appState.selectedDecisionId = command.decisionId || appState.selectedDecisionId;
  appState.highlightedUnitIds = new Set(command.unitIds || []);
  updateUnitScene(appState.lastStateFrame);
  appState.detailTab = "decision";
  activateTab("decision");
}

function renderEventRows(container) {
  const filters = {
    type: appState.eventType,
    side: appState.eventSide
  };
  let events = filterEvents(appState.model.events, filters);
  if (!events.length) {
    container.append(makeEmpty("当前筛选条件下没有事件。"));
    return;
  }
  const page = pageEvents(events, { page: appState.eventPage, pageSize: PAGE_SIZE });
  appState.eventPage = page.page;
  const list = element("div", "event-list");
  for (const event of page.items) {
    const row = button("", "event-row", () => {
      pause();
      seek(event.simTime);
      selectEvent(event);
    });
    const time = element("span", "event-time", formatTime(event.simTime));
    const type = makeBadge(EVENT_LABELS[event.eventType] || event.eventType,
      `event-${event.sourceStream}`
    );
    const copy = element("span", "event-copy");
    copy.append(
      element("strong", "", eventSummary(event)),
      element("small", "", `${event.sourceStream} · ${shortId(event.replayEventId, 18)}`)
    );
    row.append(time, type, copy);
    if (Math.abs(event.simTime - appState.time) < 0.01) row.classList.add("current");
    list.append(row);
  }
  container.append(list, pager(
    events.length,
    page.page,
    (next) => {
      appState.eventPage = next;
      renderDetailPanel();
    }
  ));
}

function renderEventDetail(container, event) {
  if (!event) return;
  const card = element("div", "selected-card");
  card.append(
    element("span", "eyebrow", "SELECTED EVENT"),
    element("h3", "", EVENT_LABELS[event.eventType] || event.eventType),
    makeKV([
      ["模拟时间", `${event.simTime} 秒 · 步 ${event.simStep ?? "—"}`],
      ["来源", `${event.sourceStream} / ${event.rawEventType}`],
      ["原始序号", event.eventSequence ?? "—"],
      ["决策", shortId(event.decisionId)],
      ["命令", shortId(event.commandId)],
      ["单位", event.unitId ?? "—"],
      ["移动任务", shortId(event.movementTaskId)],
      ["协同事件", shortId(event.synergyEventId)]
    ])
  );
  if (event.eventType === "agent_decision" && event.decisionId) {
    card.append(button("打开决策详情", "primary-button", () => {
      appState.selectedDecisionId = event.decisionId;
      activateTab("decision");
    }));
  }
  if (event.eventType === "command" && (event.commandId || event.data?.commandId)) {
    card.append(button("打开命令详情", "primary-button", () => {
      highlightCommand(selectedCommand(event.commandId || event.data.commandId));
    }));
  }
  if (event.unitId != null) {
    card.append(button("选择相关单位", "secondary-button", () => selectUnit(event.unitId)));
  }
  const raw = element("details", "raw-detail");
  raw.append(element("summary", "", "查看原始记录字段"));
  const pre = element("pre", "", JSON.stringify(event.data, null, 2));
  raw.append(pre);
  card.append(raw);
  container.append(card);
}

function renderEventsPanel(container) {
  container.append(makeSection(
    "统一事件时间轴",
    element("p", "panel-note",
      "事件按模拟时间与模拟步排序；各来源序号保留原作用域，不强行推断同一步内的因果顺序。")
  ));
  renderEventDetail(container, appState.selectedEvent);
  renderEventRows(container);
}

function renderDecisionPanel(container) {
  const decisions = appState.model.decisions || [];
  if (!decisions.length) {
    container.append(makeEmpty("这场比赛没有记录到 Agent 决策。"));
    return;
  }
  const decision = selectedDecision();
  const index = decisions.indexOf(decision);
  const start = Math.max(0, index - 4);
  const nearby = decisions.slice(start, start + 10);
  const picker = element("div", "decision-strip");
  for (const candidate of nearby) {
    const node = button(
      `#${candidate.decisionNumber} ${candidate.tacticalState || "决策"}`,
      candidate.decisionId === decision.decisionId ? "active" : "",
      () => {
        appState.selectedDecisionId = candidate.decisionId;
        pause();
        seek(candidate.simTime);
        renderDetailPanel();
      }
    );
    node.title = `${formatTime(candidate.simTime)} · ${candidate.decisionId}`;
    picker.append(node);
  }
  container.append(makeSection("决策序列", picker));

  const before = decision.before || {};
  const summary = element("div", "decision-summary");
  for (const side of ["player", "enemy"]) {
    const sideState = before[side] || {};
    const card = element("div", `side-card ${side}`);
    card.append(
      element("strong", "", SIDE_LABELS[side]),
      element("b", "", `${sideState.alive ?? "—"} 人`),
      element("span", "", `HP ${Number(sideState.hp || 0).toFixed(0)}`)
    );
    summary.append(card);
  }
  container.append(makeSection("当时战场观察", summary));
  container.append(makeSection("决策身份与状态", makeKV([
    ["decisionId", decision.decisionId],
    ["Agent", decision.agentId],
    ["阵营", SIDE_LABELS[decision.side] || decision.side],
    ["模拟时间", `${decision.simTime} 秒 · 步 ${decision.simStep}`],
    ["战术状态", `${decision.previousTacticalState || "—"} → ${decision.tacticalState || "—"}`],
    ["变化类型", decision.changeType || "—"],
    ["触发原因", decision.triggerReason || "—"],
    ["目标", decision.target
      ? `(${Number(decision.target.x).toFixed(1)}, ${Number(decision.target.z).toFixed(1)})`
      : "—"]
  ])));

  const reasons = element("div", "reason-list");
  for (const reason of decision.reasonTrace || decision.reasons || []) {
    const card = element("article", "reason-card");
    card.append(
      element("strong", "", reason.code),
      element("p", "", Object.entries(reason.values || {})
        .map(([key, value]) => `${key}: ${typeof value === "object" ? JSON.stringify(value) : value}`)
        .join(" · ") || "无可展开字段")
    );
    reasons.append(card);
  }
  if (reasons.children.length) container.append(makeSection("真实记录的决策原因", reasons));

  const commands = commandForDecision(decision);
  const commandList = element("div", "command-list");
  for (const command of commands) {
    const row = button("", "command-row", () => highlightCommand(command));
    row.append(
      element("strong", "", `${command.type || "命令"} / ${command.action || "—"}`),
      element("span", "", command.squadId || shortId(command.commandId)),
      makeBadge(command.status || "unknown"),
      element("small", "", `${command.unitIds?.length || 0} 单位`)
    );
    commandList.append(row);
  }
  container.append(makeSection(
    `本决策命令 · ${commands.length}`,
    commandList.children.length ? commandList : makeEmpty("该决策没有关联命令。")
  ));

  const after = element("div", "after-grid");
  for (const snapshot of decision.afterSnapshots || []) {
    const card = element("div", "after-card");
    card.append(
      element("strong", "", `+${snapshot.afterSeconds}s`),
      element("span", "", `玄甲 ${snapshot.state?.player?.alive ?? "—"} · 赤烬 ${snapshot.state?.enemy?.alive ?? "—"}`),
      element("small", "", `HP ${Number(snapshot.state?.player?.hp || 0).toFixed(0)} / ${Number(snapshot.state?.enemy?.hp || 0).toFixed(0)}`)
    );
    after.append(card);
  }
  if (after.children.length) container.append(makeSection("决策后真实观测", after));
}

function renderCommandPanel(container, decision) {
  const commands = commandForDecision(decision);
  if (!commands.length) {
    container.append(makeEmpty("当前决策没有命令记录。"));
    return;
  }
  const page = pageEvents(commands, { page: appState.commandPage, pageSize: 30 });
  appState.commandPage = page.page;
  const list = element("div", "command-list detailed");
  for (const command of page.items) {
    const card = element("article", "command-card");
    const header = button("", "command-card-head", () => highlightCommand(command));
    header.append(
      element("strong", "", `${command.type || "命令"} / ${command.action || "—"}`),
      makeBadge(command.status || "unknown"),
      element("small", "", shortId(command.commandId, 14))
    );
    card.append(header, makeKV([
      ["决策", shortId(command.decisionId)],
      ["编队", command.squadId || "—"],
      ["单位数量", command.unitIds?.length || 0],
      ["创建时间", `${command.createdSimTime ?? "—"} 秒`],
      ["观测伤害", Number(command.observedDamage || 0).toFixed(1)],
      ["死亡成员", command.unitsDead || 0]
    ]));
    const lifecycle = element("div", "lifecycle");
    for (const event of command.history || []) {
      lifecycle.append(element(
        "span",
        `lifecycle-step ${event.status}`,
        `${event.status} · ${event.simTime ?? "—"}s`
      ));
    }
    card.append(lifecycle);
    card.append(button("高亮影响单位", "secondary-button", () => highlightCommand(command)));
    list.append(card);
  }
  container.append(
    makeSection("命令列表", list),
    pager(commands.length, page.page, (next) => {
      appState.commandPage = next;
      renderDetailPanel();
    }, 30)
  );
}

function unitStatusText(unit) {
  if (!unit) return "未选择单位";
  if (!unit.position) return "未观测位置";
  if (unit.dead) return "已阵亡";
  if (unit.stale) return `旧采样 · ${unit.sampledAt}s`;
  return unit.approximate ? "采样间近似位置" : `真实采样 · ${unit.sampledAt}s`;
}

function renderUnitPanel(container) {
  const frame = currentState();
  const unit = selectedUnitFrame();
  if (!unit) {
    container.append(makeSection(
      "选择一名士兵",
      element("p", "panel-note", "点击战场单位，或从下方列表选择。未观测位置的单位不会被放置到伪造坐标。")
    ));
    let units = [...(frame?.units || [])];
    const page = pageEvents(units, { page: appState.unitPage, pageSize: 30 });
    appState.unitPage = page.page;
    const list = element("div", "unit-list");
    for (const candidate of page.items) {
      const row = button("", "unit-row", () => selectUnit(candidate.unitId));
      row.append(
        makeBadge(SIDE_LABELS[candidate.side] || candidate.side || "未知", candidate.side || ""),
        element("strong", "", `${candidate.unitId} · ${TYPE_LABELS[candidate.type] || candidate.type}`),
        element("span", "", unitStatusText(candidate))
      );
      list.append(row);
    }
    container.append(list, pager(units.length, page.page, (next) => {
      appState.unitPage = next;
      renderDetailPanel();
    }));
    return;
  }

  const base = appState.model.units.find((candidate) => candidate.unitId === unit.unitId) || unit;
  container.append(makeSection("单位基础信息", makeKV([
    ["unitId", unit.unitId],
    ["阵营", SIDE_LABELS[unit.side] || unit.side || "—"],
    ["兵种", TYPE_LABELS[unit.type] || unit.type || "—"],
    ["编队", unit.formation || "—"],
    ["当前 HP", `${Number(unit.hp || 0).toFixed(1)} / ${Number(unit.maxHp || base.maxHp || 0).toFixed(1)}`],
    ["存活", unit.dead ? "否" : "是"],
    ["位置", unit.position
      ? `(${Number(unit.position.x).toFixed(2)}, ${Number(unit.position.z).toFixed(2)})`
      : "未观测"],
    ["状态来源", unitStatusText(unit)],
    ["当前命令", unit.currentOrder?.action || "—"],
    ["命令版本", unit.currentOrder?.version ?? "—"]
  ])));

  const command = unit.currentOrder || null;
  container.append(makeSection("当前可确认行动", command
    ? makeKV([
        ["动作", command.action],
        ["来源", command.source],
        ["目标", command.target ? JSON.stringify(command.target) : "—"],
        ["下达时间", command.issuedAt ?? "—"]
      ])
    : makeEmpty("当前时刻没有可确认的单位命令。")
  ));

  const history = eventsForUnit(appState.model.events, unit.unitId);
  const recent = history.slice(-50).reverse();
  const list = element("div", "event-list compact");
  for (const event of recent) {
    const row = button("", "event-row", () => {
      pause();
      seek(event.simTime);
      selectEvent(event, { navigate: true });
    });
    row.append(
      element("span", "event-time", formatTime(event.simTime)),
      makeBadge(EVENT_LABELS[event.eventType] || event.eventType),
      element("span", "event-copy", eventSummary(event))
    );
    list.append(row);
  }
  container.append(makeSection(
    `单位历史 · ${history.length} 条`,
    list.children.length ? list : makeEmpty("该单位没有关联的历史事件。")
  ));

  const tasks = appState.model.movementTasks.filter((task) => task.unitId === unit.unitId);
  const taskList = element("div", "task-list");
  for (const task of tasks.slice(-12).reverse()) {
    const card = element("button", "task-card", () => {
      pause();
      seek(task.createdSimTime);
      activateTab("movement");
    });
    card.type = "button";
    card.append(
      element("strong", "", `${task.action} · ${task.status}`),
      element("span", "", task.primaryDiagnosis || "无异常诊断"),
      element("small", "", `创建 ${task.createdSimTime}s · 路径 ${task.pathLength ?? "—"}m`)
    );
    taskList.append(card);
  }
  if (taskList.children.length) container.append(makeSection("移动任务", taskList));
}

function collectSquads(model) {
  const squads = new Map();
  for (const command of model.commands || []) {
    if (!command.squadId) continue;
    const key = `${command.decisionId || "unknown"}:${command.squadId}`;
    const existing = squads.get(key) || {
      key,
      squadId: command.squadId,
      commandIds: [],
      unitIds: new Set(),
      side: command.parameters?.side || null
    };
    existing.commandIds.push(command.commandId);
    for (const id of command.unitIds || []) existing.unitIds.add(id);
    squads.set(key, existing);
  }
  return [...squads.values()].map((squad) => ({
    ...squad,
    unitIds: [...squad.unitIds]
  }));
}

function renderFormationPanel(container) {
  const frame = currentState();
  const sides = {};
  for (const unit of frame?.units || []) {
    const side = sides[unit.side] ||= { total: 0, alive: 0, formations: {} };
    side.total += 1;
    if (!unit.dead) side.alive += 1;
    side.formations[unit.formation || "未编队"] =
      (side.formations[unit.formation || "未编队"] || 0) + 1;
  }
  const summary = element("div", "formation-summary");
  for (const [sideName, data] of Object.entries(sides)) {
    const card = element("article", `side-card ${sideName}`);
    card.append(
      element("strong", "", SIDE_LABELS[sideName] || sideName),
      element("b", "", `${data.alive} / ${data.total}`),
      element("span", "", Object.entries(data.formations)
        .map(([formation, count]) => `${formation} ${count}`)
        .join(" · "))
    );
    summary.append(card);
  }
  if (summary.children.length) container.append(makeSection("当前阵型分布", summary));

  const squads = collectSquads(appState.model);
  const list = element("div", "squad-list");
  for (const squad of squads) {
    const members = frame?.units.filter((unit) => squad.unitIds.includes(unit.unitId)) || [];
    const alive = members.filter((unit) => !unit.dead).length;
    const card = element("button", "squad-card", () => {
      appState.selectedUnitId = squad.unitIds.find((id) =>
        members.some((unit) => unit.unitId === id && !unit.dead)
      ) ?? squad.unitIds[0] ?? null;
      activateTab("unit");
    });
    card.type = "button";
    card.append(
      element("strong", "", squad.squadId),
      makeBadge(SIDE_LABELS[squad.side] || squad.side || "Agent 编队"),
      element("span", "", `当前存活 ${alive} / 记录成员 ${squad.unitIds.length}`),
      element("small", "", `${squad.commandIds.length} 条关联命令`)
    );
    list.append(card);
  }
  container.append(makeSection(
    "Agent / 命令编队",
    list.children.length ? list : makeEmpty("这场比赛没有可关联的命名编队。")
  ));
  if (appState.model.manifest.warnings?.length) {
    const warnings = element("ul", "warning-list");
    for (const warning of appState.model.manifest.warnings) {
      warnings.append(element("li", "", warning));
    }
    container.append(makeSection("数据能力警告", warnings));
  }
}

function renderMovementPanel(container) {
  const tasks = appState.selectedUnitId == null
    ? appState.model.movementTasks
    : appState.model.movementTasks.filter((task) => task.unitId === appState.selectedUnitId);
  if (!tasks.length) {
    container.append(makeEmpty("没有符合当前单位筛选的移动任务。"));
    return;
  }
  const sorted = [...tasks].sort((first, second) =>
    (first.createdSimTime || 0) - (second.createdSimTime || 0)
  );
  const page = pageEvents(sorted, { page: appState.movementPage, pageSize: 25 });
  appState.movementPage = page.page;
  const list = element("div", "task-list detailed");
  for (const task of page.items) {
    const card = element("article", "task-card");
    const header = button("", "task-card-head", () => {
      pause();
      seek(task.createdSimTime);
      appState.selectedUnitId = task.unitId;
      drawTracks(appState.lastStateFrame);
      renderDetailPanel();
    });
    header.append(
      element("strong", "", `单位 ${task.unitId} · ${task.action}`),
      makeBadge(task.status || "unknown"),
      makeBadge(task.primaryDiagnosis || "无异常", "muted")
    );
    card.append(header, makeKV([
      ["任务", task.unitMovementTaskId],
      ["命令", shortId(task.commandId)],
      ["决策", shortId(task.decisionId)],
      ["目标", task.currentTarget?.position
        ? `(${Number(task.currentTarget.position.x).toFixed(1)}, ${Number(task.currentTarget.position.z).toFixed(1)})`
        : task.initialTarget?.position
          ? `(${Number(task.initialTarget.position.x).toFixed(1)}, ${Number(task.initialTarget.position.z).toFixed(1)})`
          : "—"],
      ["创建", `${task.createdSimTime}s`],
      ["结束", task.endedSimTime == null ? "—" : `${task.endedSimTime}s`],
      ["终止原因", task.terminalReason || "—"],
      ["路径长度", `${task.pathLength ?? "—"} m`],
      ["净位移", `${task.netDisplacement ?? "—"} m`],
      ["碰撞证据", task.collisionSamples || 0]
    ]));
    card.append(button("查看该单位", "secondary-button", () => selectUnit(task.unitId)));
    list.append(card);
  }
  container.append(list, pager(sorted.length, page.page, (next) => {
    appState.movementPage = next;
    renderDetailPanel();
  }));
}

function renderSynergyPanel(container) {
  const interactions = appState.model.interactions || [];
  const opportunities = appState.model.opportunities || [];
  container.append(makeSection("协同概览", makeKV([
    ["协同机会", opportunities.length],
    ["真实互动", interactions.length],
    ["有效结果", interactions.filter((event) => event.effectiveOutcome).length],
    ["造成击杀", interactions.reduce((sum, event) => sum + (event.targetKills || 0), 0)]
  ])));
  const items = interactions.length ? interactions : opportunities;
  if (!items.length) {
    container.append(makeEmpty("这场比赛没有记录到兵种协同事件。"));
    return;
  }
  const page = pageEvents(items, { page: appState.synergyPage, pageSize: 20 });
  appState.synergyPage = page.page;
  const list = element("div", "synergy-list");
  for (const interaction of page.items) {
    const card = element("article", "synergy-card");
    const header = button("", "synergy-card-head", () => {
      const event = appState.model.events.find((candidate) =>
        candidate.synergyEventId === interaction.synergyEventId &&
        candidate.eventType.startsWith("synergy_")
      );
      pause();
      seek(interaction.startTime);
      if (event) selectEvent(event);
      renderDetailPanel();
    });
    header.append(
      element("strong", "", interaction.label || interaction.synergyType),
      makeBadge(interaction.level || "interaction"),
      element("span", "", `${formatTime(interaction.startTime)} - ${formatTime(interaction.endTime)}`)
    );
    card.append(header, makeKV([
      ["参与单位", (interaction.participatingUnitIds || []).join(", ") || "—"],
      ["参与编队", (interaction.participatingSquadIds || []).join(", ") || "—"],
      ["攻击 / 命中", `${interaction.attackCount ?? interaction.attacks?.length ?? 0} / ${interaction.hitCount ?? "—"}`],
      ["直接伤害", Number(interaction.directDamage || 0).toFixed(1)],
      ["目标击杀", interaction.targetKills ?? 0],
      ["结果", interaction.eventOutcome || interaction.eventOutcome || "—"],
      ["置信度", interaction.confidence || "—"]
    ]));
    const ids = interaction.participatingUnitIds || [];
    if (ids.length) {
      card.append(button("在战场中高亮协同单位", "secondary-button", () => {
        appState.selectedEvent = appState.model.events.find((candidate) =>
          candidate.synergyEventId === interaction.synergyEventId
        ) || null;
        appState.highlightedUnitIds = new Set(ids);
        updateUnitScene(appState.lastStateFrame);
        drawSelectedEventOverlay(appState.lastStateFrame);
      }));
    }
    list.append(card);
  }
  container.append(list, pager(items.length, page.page, (next) => {
    appState.synergyPage = next;
    renderDetailPanel();
  }));
}

function renderStatsPanel(container) {
  const manifest = appState.model.manifest;
  const counts = appState.model.integrity.counts;
  container.append(makeSection("比赛与回放", makeKV([
    ["matchId", manifest.matchId],
    ["replayId", manifest.replayId],
    ["attemptId", manifest.attemptId],
    ["实验", manifest.experimentId],
    ["双方策略", `${manifest.playerStrategy} 对 ${manifest.enemyStrategy}`],
    ["随机种子", manifest.seed],
    ["请求 / 实际时长", `${manifest.requestedDuration}s / ${manifest.actualDuration}s`],
    ["实际步数", manifest.actualSteps],
    ["结束原因", manifest.terminationReason],
    ["胜负", `${manifest.outcome} · ${manifest.outcomeBasis || "—"}`],
    ["生成时间", manifest.generatedAt || "原始数据未记录"]
  ])));
  container.append(makeSection("数据完整性", makeKV([
    ["单位", counts.units],
    ["Keyframe", counts.snapshots],
    ["归一化事件", counts.normalizedEvents],
    ["M2 决策流", counts.decisionEvents],
    ["M3 移动流", counts.movementEvents],
    ["M4 协同流", counts.synergyEvents],
    ["能力", (manifest.capabilities || []).join(", ")],
    ["全局校验", shortId(appState.model.integrity.checksum, 24)]
  ])));
  if (appState.comparison) {
    const baseline = appState.comparison;
    const comparison = element("div", "comparison-grid");
    const baselineCard = element("article", "side-card");
    baselineCard.append(
      element("strong", "", `基准 · ${shortId(baseline.matchId, 14)}`),
      element("b", "", `${baseline.playerStrategy} / ${baseline.enemyStrategy}`),
      element("span", "", `种子 ${baseline.seed} · ${baseline.outcome} · ${baseline.duration}s`),
      element("small", "", `${baseline.units} 单位 · ${baseline.snapshots} Keyframe · ${baseline.events} 事件`)
    );
    const currentCard = element("article", "side-card");
    currentCard.append(
      element("strong", "", `当前 · ${shortId(manifest.matchId, 14)}`),
      element("b", "", `${manifest.playerStrategy} / ${manifest.enemyStrategy}`),
      element("span", "", `种子 ${manifest.seed} · ${manifest.outcome} · ${manifest.actualDuration}s`),
      element("small", "", `${counts.units} 单位 · ${counts.snapshots} Keyframe · ${counts.normalizedEvents} 事件`)
    );
    comparison.append(baselineCard, currentCard);
    container.append(makeSection("历史比赛对比", comparison));
  }
  const controls = element("div", "display-controls");
  const tracks = element("label", "toggle-row");
  const tracksInput = element("input");
  tracksInput.type = "checkbox";
  tracksInput.checked = appState.showAllTracks;
  tracksInput.addEventListener("change", () => {
    appState.showAllTracks = tracksInput.checked;
    drawTracks(appState.lastStateFrame);
  });
  tracks.append(tracksInput, element("span", "", "显示全部真实移动采样轨迹"));

  const markers = element("label", "toggle-row");
  const markersInput = element("input");
  markersInput.type = "checkbox";
  markersInput.checked = appState.showMarkers;
  markersInput.addEventListener("change", () => {
    appState.showMarkers = markersInput.checked;
    renderTimeline();
  });
  markers.append(markersInput, element("span", "", "显示时间轴事件标记"));
  const eventOverlay = element("label", "toggle-row");
  const overlayInput = element("input");
  overlayInput.type = "checkbox";
  overlayInput.checked = appState.showEventOverlay;
  overlayInput.addEventListener("change", () => {
    appState.showEventOverlay = overlayInput.checked;
    drawSelectedEventOverlay(appState.lastStateFrame);
  });
  eventOverlay.append(
    overlayInput,
    element("span", "", "显示所选攻击 / 协同事件标记")
  );
  controls.append(
    tracks,
    markers,
    eventOverlay,
    button("重置镜头", "secondary-button", resetCamera)
  );
  container.append(makeSection("显示控制", controls));

  const results = appState.model.result;
  const resultList = element("div", "result-grid");
  for (const [key, value] of Object.entries(results || {})) {
    const card = element("div", "result-card");
    card.append(
      element("span", "", key),
      element("strong", "", typeof value === "object" ? JSON.stringify(value) : value)
    );
    resultList.append(card);
  }
  if (resultList.children.length) container.append(makeSection("比赛结果快照", resultList));

  if (manifest.warnings?.length) {
    const warning = element("div", "warning-box");
    for (const message of manifest.warnings) warning.append(element("p", "", message));
    container.append(makeSection("已知数据限制", warning));
  }
}

function renderDetailPanel() {
  if (!appState.model) {
    const body = $("detail-body");
    clear(body);
    body.append(makeEmpty("选择比赛后，此处显示复盘数据。"));
    return;
  }
  const body = $("detail-body");
  clear(body);
  const heading = element("div", "panel-heading");
  heading.append(
    element("span", "eyebrow", `REPLAY / ${TAB_LABELS[appState.detailTab].toUpperCase()}`),
    element("strong", "", TAB_LABELS[appState.detailTab])
  );
  body.append(heading);
  if (appState.detailTab === "events") renderEventsPanel(body);
  else if (appState.detailTab === "decision") {
    renderDecisionPanel(body);
    renderCommandPanel(body, selectedDecision());
  } else if (appState.detailTab === "unit") renderUnitPanel(body);
  else if (appState.detailTab === "formation") renderFormationPanel(body);
  else if (appState.detailTab === "movement") renderMovementPanel(body);
  else if (appState.detailTab === "synergy") renderSynergyPanel(body);
  else if (appState.detailTab === "stats") renderStatsPanel(body);
}

function populateStrategyFilter() {
  const select = $("strategy-filter");
  const current = select.value;
  const strategies = [...new Set(appState.matches.flatMap((match) =>
    [match.strategies?.player, match.strategies?.enemy].filter(Boolean)
  ))].sort();
  clear(select);
  select.append(element("option", "", "全部"));
  select.firstElementChild.value = "";
  for (const strategy of strategies) {
    const option = element("option", "", strategy);
    option.value = strategy;
    select.append(option);
  }
  select.value = strategies.includes(current) ? current : "";
}

function matchPassesFilters(match) {
  const strategy = $("strategy-filter").value;
  const outcome = $("outcome-filter").value;
  const duration = Number($("duration-filter").value);
  const capability = $("capability-filter").value;
  const seed = Number($("seed-filter").value);
  const reason = $("reason-filter").value.trim().toLowerCase();
  if (strategy && match.strategies?.player !== strategy && match.strategies?.enemy !== strategy) return false;
  if (outcome && match.outcome !== outcome) return false;
  if (duration && Number(match.requestedDuration) !== duration) return false;
  if (capability && match.replayCapability !== capability) return false;
  if ($("seed-filter").value && Number(match.seed) !== seed) return false;
  if (reason && !String(match.terminationReason || "").toLowerCase().includes(reason)) return false;
  return true;
}

function renderMatches() {
  const target = $("match-list");
  clear(target);
  const matches = appState.matches.filter(matchPassesFilters);
  if (!matches.length) {
    target.append(makeEmpty("当前筛选条件下没有比赛。"));
    return;
  }
  for (const match of matches) {
    const card = button(
      "",
      `match-card${match.matchId === appState.matchId ? " active" : ""}`,
      () => loadMatch(match.experimentId || appState.experimentId, match.matchId, match)
    );
    card.append(
      element("span", "match-id", shortId(match.matchId, 14)),
      element("strong", "", `${match.strategies?.player || "?"} 对 ${match.strategies?.enemy || "?"}`),
      element(
        "span",
        `match-result ${match.outcome || ""}`,
        `${match.outcome === "draw" ? "平局" : SIDE_LABELS[match.outcome] || match.outcome || "—"} · ${match.actualDuration ?? match.requestedDuration}s`
      ),
      element("small", "", `种子 ${match.seed} · ${match.terminationReason || "—"} · ${match.snapshotCount || 0} Keyframe`)
    );
    if (match.imported) card.prepend(makeBadge("导入", "warning"));
    if (match.replayCapability === "partial_replay") card.prepend(makeBadge("部分", "muted"));
    target.append(card);
  }
}

async function loadMatches(experimentId) {
  appState.experimentId = experimentId;
  appState.loading = true;
  status("正在读取比赛列表…");
  try {
    const payload = await jsonFetch(
      `/api/replay/experiments/${encodeURIComponent(experimentId)}/matches`
    );
    appState.matches = [
      ...appState.importedMatches.filter((match) => match.experimentId === experimentId),
      ...payload.matches
    ];
    populateStrategyFilter();
    renderMatches();
    status("");
    const requested = new URLSearchParams(location.search).get("matchId");
    const selected = appState.matches.find((match) => match.matchId === requested) ||
      appState.matches[0];
    if (selected) await loadMatch(experimentId, selected.matchId, selected);
  } finally {
    appState.loading = false;
  }
}

function populateExperiments(preferredId = null) {
  const select = $("experiment-select");
  clear(select);
  for (const experiment of appState.experiments) {
    const option = element(
      "option",
      "",
      `${experiment.experimentId} · ${experiment.completed}/${experiment.total}`
    );
    option.value = experiment.experimentId;
    select.append(option);
  }
  const fromQuery = new URLSearchParams(location.search).get("experimentId");
  const desired = preferredId || fromQuery;
  if (desired && appState.experiments.some((experiment) =>
    experiment.experimentId === desired
  )) {
    select.value = desired;
  } else if (appState.experiments.some((experiment) =>
    experiment.experimentId === "v0.6.0-m6-replay"
  )) {
    select.value = "v0.6.0-m6-replay";
  }
}

async function refreshExperiments() {
  status("正在读取实验目录…");
  try {
    const payload = await jsonFetch("/api/replay/experiments");
    appState.experiments = payload.experiments || [];
    populateExperiments(appState.experimentId);
    if (!appState.experiments.length) {
      status("没有找到可读取的实验目录。", "error");
      return;
    }
    await loadMatches($("experiment-select").value);
  } catch (error) {
    showError(error);
  }
}

async function loadMatch(experimentId, matchId, summary = null) {
  if (!experimentId || !matchId) return;
  appState.loading = true;
  status("正在加载比赛事件与全场状态…");
  try {
    let model;
    if (summary?.model) {
      model = summary.model;
    } else {
      const payload = await jsonFetch(
        `/api/replay/experiments/${encodeURIComponent(experimentId)}/matches/${encodeURIComponent(matchId)}`
      );
      model = payload.replay;
    }
    appState.experimentId = experimentId;
    appState.matchId = matchId;
    appState.model = model;
    appState.replayState = new ReplayState(model);
    appState.controller = new ReplayController({
      duration: model.manifest.actualDuration,
      events: model.events
    });
    appState.time = 0;
    appState.selectedEvent = null;
    appState.selectedDecisionId = null;
    appState.selectedCommandId = null;
    appState.selectedUnitId = null;
    appState.eventPage = 1;
    appState.commandPage = 1;
    appState.unitPage = 1;
    appState.movementPage = 1;
    appState.synergyPage = 1;
    appState.lastStateFrame = null;
    appState.highlightedUnitIds.clear();
    updateUnitScene(null);
    clearTrackLayer();
    clearOverlayLayer();
    resetCamera();
    renderMatchHeading();
    renderCapabilities();
    renderMarkers();
    applyTime(0);
    renderMatches();
    $("export-replay").disabled = false;
    $("compare-replay").disabled = false;
    status("");
  } catch (error) {
    showError(error);
  } finally {
    appState.loading = false;
  }
}

function validateImportedShape(model) {
  if (!model || typeof model !== "object" || Array.isArray(model)) {
    throw new Error("复盘文件必须是 JSON 对象");
  }
  if (model.format !== "snowfield-replay-v1") {
    throw new Error(`不兼容的复盘版本：${model.format || "缺失"}`);
  }
  for (const key of ["manifest", "units", "events", "snapshots"]) {
    if (!model[key]) throw new Error(`复盘文件缺少 ${key}`);
  }
  if (!Array.isArray(model.events) || !Array.isArray(model.units) ||
      !Array.isArray(model.snapshots)) {
    throw new Error("复盘核心数据必须是数组");
  }
}

async function importPackage(model, { validateWithServer = true } = {}) {
  validateImportedShape(model);
  if (validateWithServer) {
    await jsonFetch("/api/replay/validate", {
      method: "POST",
      body: JSON.stringify(model)
    });
  }
  const entry = {
    matchId: model.manifest.matchId,
    experimentId: model.manifest.experimentId || "imported",
    seed: model.manifest.seed,
    requestedDuration: model.manifest.requestedDuration,
    actualDuration: model.manifest.actualDuration,
    strategies: {
      player: model.manifest.playerStrategy,
      enemy: model.manifest.enemyStrategy
    },
    outcome: model.manifest.outcome,
    terminationReason: model.manifest.terminationReason,
    replayCapability: (model.manifest.capabilities || []).includes("partial_replay")
      ? "partial_replay"
      : "sampled_state",
    snapshotCount: model.snapshots.length,
    imported: true,
    model
  };
  appState.importedMatches = [
    entry,
    ...appState.importedMatches.filter((match) => match.matchId !== entry.matchId)
  ];
  if (entry.experimentId !== appState.experimentId) {
    appState.experiments.unshift({
      experimentId: entry.experimentId,
      completed: 1,
      total: 1,
      strategies: [entry.strategies.player, entry.strategies.enemy],
      generatedAt: new Date().toISOString(),
      replayEnabled: true
    });
    populateExperiments(entry.experimentId);
  }
  appState.experimentId = entry.experimentId;
  appState.matches = [
    entry,
    ...appState.matches.filter((match) => match.matchId !== entry.matchId)
  ];
  await loadMatch(entry.experimentId, entry.matchId, entry);
  status(`已导入 ${entry.matchId}；原始实验目录未被修改。`, "success");
  return entry;
}

async function importJsonText(text) {
  if (new Blob([text]).size > MAX_IMPORT_BYTES) {
    throw new Error("复盘文件超过 50 MB 限制");
  }
  let model;
  try {
    model = JSON.parse(text);
  } catch {
    throw new Error("复盘文件不是有效 JSON");
  }
  return importPackage(model);
}

async function exportCurrent() {
  if (!appState.model) throw new Error("当前没有可导出的比赛");
  if (appState.importedMatches.some((match) => match.matchId === appState.matchId && match.model)) {
    return JSON.stringify(appState.model);
  }
  const response = await fetch(
    `/api/replay/export/${encodeURIComponent(appState.experimentId)}/${encodeURIComponent(appState.matchId)}`,
    { cache: "no-store" }
  );
  if (!response.ok) throw new Error(`导出失败：${response.status}`);
  return response.text();
}

function downloadText(text, filename) {
  const blob = new Blob([text], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setupEvents() {
  $("refresh-experiments").addEventListener("click", refreshExperiments);
  $("experiment-select").addEventListener("change", (event) => {
    appState.importedMatches = appState.importedMatches.filter((match) =>
      match.experimentId !== event.target.value
    );
    loadMatches(event.target.value).catch(showError);
  });
  for (const id of [
    "strategy-filter",
    "outcome-filter",
    "duration-filter",
    "capability-filter"
  ]) {
    $(id).addEventListener("change", renderMatches);
  }
  for (const id of ["seed-filter", "reason-filter"]) {
    $(id).addEventListener("input", renderMatches);
  }
  $("detail-tabs").addEventListener("click", (event) => {
    const tab = event.target.closest("[data-tab]")?.dataset.tab;
    if (tab) activateTab(tab);
  });
  $("replay-play").addEventListener("click", togglePlay);
  $("replay-reset").addEventListener("click", () => {
    pause();
    appState.selectedEvent = null;
    seek(0);
  });
  $("replay-end").addEventListener("click", () => {
    pause();
    seek(appState.controller?.duration || 0);
  });
  $("replay-prev").addEventListener("click", () => {
    pause();
    const event = appState.controller?.stepEvent(-1);
    if (event) selectEvent(event);
    applyTime(appState.controller?.time || 0);
  });
  $("replay-next").addEventListener("click", () => {
    pause();
    const event = appState.controller?.stepEvent(1);
    if (event) selectEvent(event);
    applyTime(appState.controller?.time || 0);
  });
  $("replay-prev-key").addEventListener("click", () => {
    pause();
    const event = appState.controller?.stepEvent(-1, true);
    if (event) selectEvent(event, { navigate: true });
    applyTime(appState.controller?.time || 0);
  });
  $("replay-next-key").addEventListener("click", () => {
    pause();
    const event = appState.controller?.stepEvent(1, true);
    if (event) selectEvent(event, { navigate: true });
    applyTime(appState.controller?.time || 0);
  });
  $("replay-speed").addEventListener("change", (event) => setSpeed(event.target.value));
  $("replay-timeline").addEventListener("input", (event) => {
    const requestedTime = Number(event.target.value);
    pause();
    applyTime(requestedTime, { seekController: true });
  });
  $("event-type-filter").addEventListener("change", (event) => {
    appState.eventType = event.target.value;
    appState.eventPage = 1;
    renderMarkers();
    renderDetailPanel();
  });
  $("event-side-filter").addEventListener("change", (event) => {
    appState.eventSide = event.target.value;
    appState.eventPage = 1;
    renderMarkers();
    renderDetailPanel();
  });
  $("browser-toggle").addEventListener("click", () => {
    $("replay-browser").classList.toggle("open");
  });
  $("import-replay").addEventListener("click", () => $("import-replay-file").click());
  $("import-replay-file").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      status("导入失败：复盘文件超过 50 MB 限制。", "error");
      return;
    }
    status("正在验证并导入 Replay JSON…");
    try {
      const model = JSON.parse(await file.text());
      await importPackage(model);
    } catch (error) {
      showError(error);
    }
  });
  $("export-replay").addEventListener("click", async () => {
    try {
      status("正在生成独立 Replay JSON…");
      const text = await exportCurrent();
      downloadText(
        text,
        `${appState.experimentId}-${appState.matchId}.snowfield-replay.json`
      );
      status(`已导出 ${formatBytes(new Blob([text]).size)}。`, "success");
    } catch (error) {
      showError(error);
    }
  });
  $("compare-replay").addEventListener("click", () => {
    if (!appState.model) return;
    const manifest = appState.model.manifest;
    appState.comparison = {
      matchId: manifest.matchId,
      playerStrategy: manifest.playerStrategy,
      enemyStrategy: manifest.enemyStrategy,
      seed: manifest.seed,
      outcome: manifest.outcome,
      duration: manifest.actualDuration,
      units: appState.model.integrity.counts.units,
      snapshots: appState.model.integrity.counts.snapshots,
      events: appState.model.integrity.counts.normalizedEvents
    };
    $("clear-compare").hidden = false;
    status(`已设为对比基准：${manifest.matchId}`, "success");
    if (appState.detailTab === "stats") renderDetailPanel();
  });
  $("clear-compare").addEventListener("click", () => {
    appState.comparison = null;
    $("clear-compare").hidden = true;
    status("已清除对比基准。");
    if (appState.detailTab === "stats") renderDetailPanel();
  });
}

let lastAnimationTime = performance.now();
function animate(timestamp) {
  const delta = Math.min(0.12, Math.max(0, (timestamp - lastAnimationTime) / 1000));
  lastAnimationTime = timestamp;
  if (appState.controller?.playing) {
    const time = appState.controller.tick(delta);
    applyTime(time);
  }
  renderScene();
  requestAnimationFrame(animate);
}

window.addEventListener("error", (event) => {
  appState.fatalErrors.push(String(event.error?.stack || event.message));
});
window.addEventListener("unhandledrejection", (event) => {
  appState.fatalErrors.push(String(event.reason?.stack || event.reason));
});

window.SnowfieldReplay = {
  loadExperiment: loadMatches,
  loadMatch,
  seek,
  play,
  pause,
  setSpeed,
  selectUnit,
  selectEvent,
  activateTab,
  resetCamera,
  exportCurrent,
  importJsonText,
  getModel: () => appState.model,
  getState: () => ({
    ready: appState.ready,
    loading: appState.loading,
    experimentId: appState.experimentId,
    matchId: appState.matchId,
    time: appState.time,
    duration: appState.controller?.duration || 0,
    playing: Boolean(appState.controller?.playing),
    speed: appState.controller?.speed || 1,
    tab: appState.detailTab,
    selectedUnitId: appState.selectedUnitId,
    selectedEventId: appState.selectedEvent?.replayEventId || null,
    capabilities: appState.model?.manifest?.capabilities || [],
    frame: appState.lastStateFrame
      ? {
          source: appState.lastStateFrame.source,
          exact: appState.lastStateFrame.exact,
          approximate: appState.lastStateFrame.approximate,
          observedUnits: appState.lastStateFrame.units.filter((unit) => unit.position).length,
          totalUnits: appState.lastStateFrame.units.length
        }
      : null,
    fatalErrors: [...appState.fatalErrors]
  }),
  _test: {
    camera: () => ({
      focus: { x: cameraState.focus.x, z: cameraState.focus.z },
      yaw: cameraState.yaw,
      pitch: cameraState.pitch,
      distance: cameraState.distance
    }),
    selectedDetailText: () => $("detail-body").textContent,
    eventRowCount: () => document.querySelectorAll(".event-row").length,
    importedSeen: () => appState.importedMatches.length,
    highlightedUnitIds: () => [...appState.highlightedUnitIds],
    overlayCount: () => overlayLayer.children.length,
    frameCost: (iterations = 10) => {
      const started = performance.now();
      for (let index = 0; index < iterations; index += 1) {
        const frame = appState.replayState.stateAt(
          Math.min(appState.time + index * 0.001, appState.controller.duration)
        );
        updateUnitScene(frame);
        renderScene();
      }
      return {
        iterations,
        elapsedMs: performance.now() - started
      };
    }
  }
};

setupEvents();
resizeRenderer();
requestAnimationFrame(animate);
status("正在初始化复盘页面…");
refreshExperiments()
  .then(() => {
    appState.ready = true;
  })
  .catch(showError);
