const API = process.env.SNOWFIELD_API || "http://127.0.0.1:4173/api";
const SIDE = process.env.SNOWFIELD_SIDE || "enemy";

let lastOrderAt = 0;
let attacked = false;
let battleId = null;
let controlKey = null;

async function request(path, options) {
  const response = await fetch(`${API}${path}`, options);
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return response.json();
}

async function post(order) {
  if (!controlKey) {
    const capabilities = await request("/capabilities");
    controlKey = capabilities.controlKey;
  }
  await request("/orders", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-snowfield-control-key": controlKey
    },
    body: JSON.stringify(order)
  });
}

function summarize(state) {
  const groups = {};
  for (const unit of state?.units || []) {
    if (unit.side !== SIDE || unit.dead) continue;
    groups[unit.group] = (groups[unit.group] || 0) + 1;
  }
  return groups;
}

async function decide() {
  const payload = await request("/state");
  const state = payload.state;
  if (!state || state.phase !== "battle") return;
  if (state.battleId && state.battleId !== battleId) {
    battleId = state.battleId;
    attacked = false;
    lastOrderAt = 0;
    await post({ type: "setcontrol", side: SIDE, mode: "external" });
  }

  const now = Date.now();
  if (now - lastOrderAt < 2500) return;
  lastOrderAt = now;

  const groups = summarize(state);
  const enemyDistance = Number(state.nearestEnemyDistance || Infinity);

  if (!attacked && enemyDistance < 115) {
    attacked = true;
    await post({
      type: "order",
      side: SIDE,
      group: "archer",
      action: "volley",
      target: { priority: "archer" }
    });
    await post({ type: "order", side: SIDE, group: "horsearcher", action: "skirmish" });
    return;
  }

  if (enemyDistance < 70) {
    await post({ type: "order", side: SIDE, group: "infantry", action: "charge" });
    await post({ type: "order", side: SIDE, group: "cavalry", action: "flank" });
    return;
  }

  if (groups.archer <= 1 && groups.infantry > 0) {
    await post({ type: "order", side: SIDE, group: "infantry", action: "charge" });
  }
}

await post({ type: "setcontrol", side: SIDE, mode: "external" });
console.log(`Snowfield external agent controlling ${SIDE}; API: ${API}`);

while (true) {
  try {
    await decide();
  } catch (error) {
    console.error("Agent loop:", error.message);
  }
  await new Promise((resolve) => setTimeout(resolve, 700));
}
