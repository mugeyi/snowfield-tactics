const $ = (id) => document.getElementById(id);
const MAX_LOG_CHARACTERS = 260_000;
const SELECTED_INSTANCE_KEY = "snowfield:agent-admin:selected-instance";

const state = {
  managementKey: null,
  strategies: [],
  instances: [],
  bindings: { player: null, enemy: null },
  selectedInstanceId: sessionStorage.getItem(SELECTED_INSTANCE_KEY) || null,
  logCursor: 0,
  logText: "",
  pollTimer: null,
  refreshing: false,
  replaceStrategyId: null,
  agentIdTouched: false
};

function createElement(tag, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function formatDate(value) {
  if (!value) return "尚无";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "未知";
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });
}

function formatBytes(value) {
  if (value === null || value === undefined) return "内置";
  if (value < 1024) return `${value} B`;
  return `${(value / 1024).toFixed(1)} KB`;
}

function setStatus(message, error = false) {
  const status = $("agent-center-status");
  status.textContent = message;
  status.classList.toggle("error", error);
}

function setBusy(button, busy, label = null) {
  if (!button) return;
  if (busy) {
    button.dataset.previousText = button.textContent;
    button.textContent = label || "处理中…";
    button.disabled = true;
  } else {
    button.textContent = button.dataset.previousText || label || "完成";
    button.disabled = false;
    delete button.dataset.previousText;
  }
}

async function refreshManagementKey() {
  const response = await fetch("/api/capabilities", { cache: "no-store" });
  const payload = await response.json();
  if (!response.ok || !payload.managementKey) {
    throw new Error(payload.error || "本地管理服务不可用");
  }
  state.managementKey = payload.managementKey;
}

async function adminApi(path, {
  method = "GET",
  body = undefined,
  retryAuth = true
} = {}) {
  if (!state.managementKey) await refreshManagementKey();
  const response = await fetch(path, {
    method,
    cache: "no-store",
    headers: {
      ...(method === "GET" ? {} : { "content-type": "application/json" }),
      "x-snowfield-admin-key": state.managementKey,
      ...(method === "GET" ? {} : { "x-snowfield-protocol": "1" })
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { error: text };
  }
  if (response.status === 401 && retryAuth) {
    state.managementKey = null;
    await refreshManagementKey();
    return adminApi(path, { method, body, retryAuth: false });
  }
  if (!response.ok) {
    const error = new Error(payload.error || `管理请求失败 (${response.status})`);
    error.code = payload.code;
    error.status = response.status;
    throw error;
  }
  return payload;
}

function strategyById(id) {
  return state.strategies.find((strategy) => strategy.id === id) || null;
}

function instanceById(id) {
  return state.instances.find((instance) => instance.instanceId === id) || null;
}

function defaultAgentId(strategy, side) {
  const base = strategy?.strategyKey ||
    strategy?.fileName?.replace(/\.mjs$/i, "") ||
    "custom-agent";
  const safeBase = String(base)
    .replace(/[^A-Za-z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "custom-agent";
  return `${safeBase}-${side}`;
}

function renderStrategies() {
  const list = $("strategy-list");
  list.replaceChildren();
  if (state.strategies.length === 0) {
    list.append(createElement("p", "text-muted", "策略库为空。"));
    return;
  }
  for (const strategy of state.strategies) {
    const row = createElement("article", "strategy-row");
    row.dataset.strategyId = strategy.id;
    const main = createElement("div", "strategy-row-main");
    const title = createElement("div", "strategy-row-title");
    const kind = createElement(
      "span",
      `strategy-kind${strategy.builtin ? "" : " custom"}`,
      strategy.builtin ? "内置" : "自定义"
    );
    title.append(createElement("strong", "", strategy.name), kind);
    const meta = createElement("div", "strategy-row-meta");
    const facts = [
      strategy.fileName,
      `v${strategy.version}`,
      `P${strategy.protocolVersion || 1}`,
      formatBytes(strategy.size),
      strategy.builtin ? "随版本内置" : `上传 ${formatDate(strategy.uploadedAt)}`
    ];
    if (!strategy.canStart) facts.push("不可启动");
    for (const fact of facts) meta.append(createElement("span", "", fact));
    main.append(title, meta);
    const actions = createElement("div", "strategy-row-actions");
    const choose = createElement("button", "row-action", "选择");
    choose.type = "button";
    choose.dataset.strategyAction = "choose";
    choose.dataset.strategyId = strategy.id;
    actions.append(choose);
    if (!strategy.builtin) {
      const replace = createElement("button", "row-action", "替换");
      replace.type = "button";
      replace.dataset.strategyAction = "replace";
      replace.dataset.strategyId = strategy.id;
      const remove = createElement("button", "row-action danger", "删除");
      remove.type = "button";
      remove.dataset.strategyAction = "delete";
      remove.dataset.strategyId = strategy.id;
      actions.append(replace, remove);
    }
    row.append(main, actions);
    list.append(row);
  }
}

function renderStrategySelect() {
  const select = $("agent-strategy-select");
  const previous = select.value;
  select.replaceChildren();
  for (const strategy of state.strategies.filter((candidate) => candidate.canStart)) {
    select.add(new Option(
      `${strategy.name} · v${strategy.version} · P${strategy.protocolVersion || 1}` +
      `${strategy.builtin ? "" : " · 自定义"}`,
      strategy.id
    ));
  }
  if (previous && state.strategies.some((strategy) =>
    strategy.id === previous && strategy.canStart
  )) {
    select.value = previous;
  }
  if (!state.agentIdTouched || !$("agent-id-input").value) {
    const strategy = strategyById(select.value);
    $("agent-id-input").value = defaultAgentId(
      strategy,
      $("agent-side-select").value
    );
  }
}

function displayStatus(instance) {
  if (instance.status === "running" && instance.waitingForBattle) return "waiting";
  return instance.status;
}

function renderInstances() {
  const list = $("agent-instance-list");
  list.replaceChildren();
  const aliveCount = state.instances.filter((instance) => instance.alive).length;
  $("agent-instance-count").textContent = `${aliveCount} 运行中`;
  if (state.instances.length === 0) {
    list.append(createElement("p", "text-muted", "尚未启动 Agent。"));
    renderBindings();
    return;
  }

  for (const instance of state.instances) {
    const row = createElement(
      "article",
      `instance-row${instance.instanceId === state.selectedInstanceId ? " selected" : ""}`
    );
    row.dataset.instanceId = instance.instanceId;
    const heading = createElement("div", "instance-heading");
    const identity = createElement("div");
    identity.append(
      createElement("strong", "", instance.strategyName),
      createElement("code", "", `${instance.agentId} · P${instance.protocolVersion || 1}`)
    );
    heading.append(
      identity,
      createElement("span", `instance-status ${displayStatus(instance)}`, displayStatus(instance))
    );

    const metrics = createElement("div", "instance-metrics");
    const metricFacts = [
      ["阵营", instance.side === "player" ? "我方" : "敌方"],
      ["PID", instance.pid || "—"],
      ["心跳", formatDate(instance.lastHeartbeatAt)],
      ["决策", `${instance.decisions || 0} 次`],
      ["最近决策", formatDate(instance.lastDecisionAt)],
      ["决策耗时", Number.isFinite(instance.lastDecisionMs)
        ? `${instance.lastDecisionMs.toFixed(0)} ms`
        : "—"],
      ["策略版本", `v${instance.strategyVersion}`],
      ["协议", `V${instance.protocolVersion || 1}`],
      ["启动时间", formatDate(instance.startedAt)]
    ];
    for (const [label, value] of metricFacts) {
      const metric = createElement("div", "instance-metric");
      metric.append(
        createElement("span", "", label),
        createElement("small", "", String(value))
      );
      metrics.append(metric);
    }

    const footer = createElement("div", "instance-footer");
    const error = createElement(
      "span",
      "instance-error",
      instance.lastError || (instance.registered ? "已连接注册服务" : "等待注册")
    );
    if (instance.lastError) error.title = instance.lastError;
    const actions = createElement("div", "instance-actions");
    const logs = createElement("button", "row-action", "日志");
    logs.type = "button";
    logs.dataset.instanceAction = "logs";
    logs.dataset.instanceId = instance.instanceId;
    const stop = createElement("button", "row-action danger", "停止");
    stop.type = "button";
    stop.dataset.instanceAction = "stop";
    stop.dataset.instanceId = instance.instanceId;
    stop.disabled = !instance.alive;
    const restart = createElement("button", "row-action", "重启");
    restart.type = "button";
    restart.dataset.instanceAction = "restart";
    restart.dataset.instanceId = instance.instanceId;
    actions.append(logs, stop, restart);
    footer.append(error, actions);
    row.append(heading, metrics, footer);
    list.append(row);
  }
  renderBindings();
}

function renderBindings() {
  for (const side of ["player", "enemy"]) {
    const select = $(`${side}-admin-agent-select`);
    const previous = select.value;
    const boundAgentId = state.bindings[side] || "";
    const candidates = state.instances.filter((instance) =>
      instance.side === side && instance.alive
    );
    select.replaceChildren(new Option("选择运行中的 Agent", ""));
    for (const instance of candidates) {
      select.add(new Option(
        `${instance.strategyName} · ${instance.agentId}`,
        instance.agentId
      ));
    }
    const preferred = candidates.some((instance) => instance.agentId === previous)
      ? previous
      : candidates.some((instance) => instance.agentId === boundAgentId)
        ? boundAgentId
        : "";
    select.value = preferred;
    $(`${side}-binding-current`).textContent = boundAgentId
      ? `当前绑定：${boundAgentId}`
      : "当前未绑定";
  }
}

function formatLog(entry) {
  const time = new Date(entry.timestamp).toLocaleTimeString("zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
  const prefix = `[${time}] ${entry.stream.padEnd(6)}`;
  if (!entry.message.startsWith("SF_EVENT ")) {
    return `${prefix} ${entry.message}`;
  }
  try {
    const event = JSON.parse(entry.message.slice("SF_EVENT ".length));
    const details = [];
    if (event.decisionNumber) details.push(`decision #${event.decisionNumber}`);
    if (event.accepted !== undefined) {
      details.push(`accepted=${event.accepted} rejected=${event.rejected}`);
    }
    if (event.durationMs !== undefined) details.push(`${event.durationMs} ms`);
    if (event.message) details.push(event.message);
    return `${prefix} ${event.type}${details.length ? ` · ${details.join(" · ")}` : ""}`;
  } catch {
    return `${prefix} ${entry.message}`;
  }
}

function appendLogs(entries) {
  if (!entries.length) return;
  const lines = entries.map(formatLog).join("\n");
  state.logText = `${state.logText}${state.logText ? "\n" : ""}${lines}`;
  if (state.logText.length > MAX_LOG_CHARACTERS) {
    state.logText = state.logText.slice(-MAX_LOG_CHARACTERS);
  }
  const output = $("agent-log-output");
  output.textContent = state.logText;
  output.scrollTop = output.scrollHeight;
}

async function loadSelectedLogs() {
  if (!state.selectedInstanceId) return;
  const instance = instanceById(state.selectedInstanceId);
  if (!instance) {
    state.selectedInstanceId = null;
    state.logText = "";
    sessionStorage.removeItem(SELECTED_INSTANCE_KEY);
    $("agent-log-instance").textContent = "未选择实例";
    $("agent-log-output").textContent = "从实例卡片选择“日志”开始查看。";
    return;
  }
  $("agent-log-instance").textContent = `${instance.strategyName} · ${instance.agentId}`;
  const payload = await adminApi(
    `/api/admin/agents/instances/${encodeURIComponent(instance.instanceId)}/logs` +
    `?after=${state.logCursor}&limit=200`
  );
  appendLogs(payload.logs || []);
  state.logCursor = payload.cursor;
}

async function refreshAll({ quiet = false } = {}) {
  if (state.refreshing) return;
  state.refreshing = true;
  try {
    const [strategyPayload, instancePayload] = await Promise.all([
      adminApi("/api/admin/agents/strategies"),
      adminApi("/api/admin/agents/instances")
    ]);
    state.strategies = strategyPayload.strategies || [];
    state.instances = instancePayload.instances || [];
    state.bindings = instancePayload.bindings || { player: null, enemy: null };
    renderStrategies();
    renderStrategySelect();
    renderInstances();
    if (state.selectedInstanceId) await loadSelectedLogs();
    if (!quiet) {
      const alive = state.instances.filter((instance) => instance.alive).length;
      setStatus(`本地管理服务已连接 · ${state.strategies.length} 个策略 · ${alive} 个 Agent 运行中`);
    }
  } catch (error) {
    setStatus(`管理中心连接失败：${error.message}`, true);
  } finally {
    state.refreshing = false;
  }
}

function openCenter() {
  $("agent-center").hidden = false;
  setStatus("正在读取策略与 Agent 进程状态…");
  refreshAll();
  if (!state.pollTimer) {
    state.pollTimer = window.setInterval(() => {
      if (!$("agent-center").hidden) refreshAll({ quiet: true });
    }, 1500);
  }
}

function closeCenter() {
  $("agent-center").hidden = true;
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

async function uploadStrategy(file, replaceId = null) {
  if (!file) throw new Error("请选择 .mjs 文件");
  if (!file.name.toLowerCase().endsWith(".mjs")) {
    throw new Error("只接受 .mjs 策略文件");
  }
  if (file.size > 512 * 1024) {
    throw new Error("策略文件不能超过 512 KB");
  }
  const content = await file.text();
  const payload = await adminApi(
    replaceId
      ? `/api/admin/agents/strategies/${encodeURIComponent(replaceId)}`
      : "/api/admin/agents/strategies",
    {
      method: replaceId ? "PUT" : "POST",
      body: {
        fileName: file.name,
        content,
        ...(replaceId
          ? {}
          : {
              protocolVersion: Number(
                $("strategy-protocol-version").value || 1
              )
            })
      }
    }
  );
  await refreshAll({ quiet: true });
  return payload.strategy;
}

async function startAgent() {
  const strategy = strategyById($("agent-strategy-select").value);
  const agentId = $("agent-id-input").value.trim();
  const side = $("agent-side-select").value;
  if (!strategy) throw new Error("请选择策略");
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(agentId)) {
    throw new Error("Agent ID 只能包含字母、数字、点、下划线和连字符");
  }
  let confirmCustomExecution = false;
  if (!strategy.builtin) {
    const confirmationKey =
      `snowfield:custom-execution-confirmed:${strategy.id}:${strategy.version}`;
    if (localStorage.getItem(confirmationKey) !== "yes") {
      const confirmed = window.confirm(
        "执行风险提示\n\n" +
        "自定义 JavaScript 将以当前本机用户的 Node.js 权限运行，" +
        "可以读取文件、访问网络或执行系统操作，并不是安全沙箱。\n\n" +
        "只应启动你信任来源的策略。是否确认首次执行？"
      );
      if (!confirmed) throw new Error("已取消自定义策略首次执行确认");
      localStorage.setItem(confirmationKey, "yes");
    }
    confirmCustomExecution = true;
  }
  const payload = await adminApi("/api/admin/agents/instances", {
    method: "POST",
    body: {
      strategyId: strategy.id,
      agentId,
      side,
      decisionMs: Number($("agent-decision-select").value),
      confirmCustomExecution
    }
  });
  state.selectedInstanceId = payload.instance.instanceId;
  state.logCursor = 0;
  state.logText = "";
  sessionStorage.setItem(SELECTED_INSTANCE_KEY, state.selectedInstanceId);
  await refreshAll({ quiet: true });
  return payload.instance;
}

async function bindAgentSide(side) {
  const agentId = $(`${side}-admin-agent-select`).value;
  if (!agentId) throw new Error("请选择一个运行中的 Agent");
  const current = state.bindings[side];
  if (current === agentId) {
    setStatus(`${side === "player" ? "我方" : "敌方"}已经绑定 ${agentId}`);
    return;
  }
  let battleActive = false;
  try {
    battleActive = window.Snowfield?.getState?.().phase === "battle";
  } catch {
    // Binding remains available outside a battle.
  }
  if (
    battleActive &&
    current &&
    !window.confirm(
      `${side === "player" ? "我方" : "敌方"}正在战斗中，绑定将从 ${current} ` +
      `切换到 ${agentId}。是否继续？`
    )
  ) {
    throw new Error("已取消阵营切换");
  }
  await adminApi("/api/admin/agents/bind", {
    method: "POST",
    body: { side, agentId }
  });
  window.Snowfield?.setControl?.(side, "external");
  window.Snowfield?.refreshAgentSessions?.(true);
  await refreshAll({ quiet: true });
  setStatus(`${side === "player" ? "我方" : "敌方"}已绑定 ${agentId} 并切换为外部控制`);
}

async function instanceAction(instanceId, action) {
  const instance = instanceById(instanceId);
  if (!instance) throw new Error("Agent 实例不存在");
  if (action === "logs") {
    state.selectedInstanceId = instanceId;
    state.logCursor = 0;
    state.logText = "";
    sessionStorage.setItem(SELECTED_INSTANCE_KEY, instanceId);
    $("agent-log-output").textContent = "";
    renderInstances();
    await loadSelectedLogs();
    return;
  }
  if (action === "stop" && !window.confirm(`停止 ${instance.agentId}？`)) return;
  if (action === "restart" && !window.confirm(`重启 ${instance.agentId}？`)) return;
  const payload = await adminApi(
    `/api/admin/agents/instances/${encodeURIComponent(instanceId)}/${action}`,
    { method: "POST", body: {} }
  );
  if (action === "restart") {
    state.selectedInstanceId = payload.instance.instanceId;
    state.logCursor = 0;
    state.logText = "";
    sessionStorage.setItem(SELECTED_INSTANCE_KEY, state.selectedInstanceId);
  }
  await refreshAll({ quiet: true });
  setStatus(`${instance.agentId} 已${action === "restart" ? "重启" : "停止"}`);
}

async function deleteStrategy(strategyId) {
  const strategy = strategyById(strategyId);
  if (!strategy) return;
  if (!window.confirm(`从策略库删除 ${strategy.name}？运行中的策略不能删除。`)) return;
  await adminApi(
    `/api/admin/agents/strategies/${encodeURIComponent(strategyId)}`,
    { method: "DELETE", body: {} }
  );
  await refreshAll({ quiet: true });
  setStatus(`已删除策略 ${strategy.name}`);
}

function initializeEvents() {
  $("agent-center-button").addEventListener("click", openCenter);
  $("close-agent-center").addEventListener("click", closeCenter);
  $("agent-center").addEventListener("click", (event) => {
    if (event.target === $("agent-center")) closeCenter();
  });
  $("refresh-agent-center").addEventListener("click", () => refreshAll());

  $("strategy-upload-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector("button[type=submit]");
    const file = $("strategy-file").files?.[0];
    setBusy(button, true, "上传中…");
    try {
      const strategy = await uploadStrategy(file);
      event.currentTarget.reset();
      setStatus(`策略 ${strategy.name} 已上传；未自动执行`);
    } catch (error) {
      setStatus(`上传失败：${error.message}`, true);
    } finally {
      setBusy(button, false, "上传到策略库");
    }
  });

  $("strategy-list").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-strategy-action]");
    if (!button) return;
    const strategyId = button.dataset.strategyId;
    const action = button.dataset.strategyAction;
    if (action === "choose") {
      $("agent-strategy-select").value = strategyId;
      state.agentIdTouched = false;
      renderStrategySelect();
      $("agent-start-form").scrollIntoView({ block: "nearest", behavior: "smooth" });
      return;
    }
    if (action === "replace") {
      state.replaceStrategyId = strategyId;
      $("replace-strategy-file").value = "";
      $("replace-strategy-file").click();
      return;
    }
    if (action === "delete") {
      try {
        await deleteStrategy(strategyId);
      } catch (error) {
        setStatus(`删除失败：${error.message}`, true);
      }
    }
  });

  $("replace-strategy-file").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    const strategyId = state.replaceStrategyId;
    if (!file || !strategyId) return;
    if (!window.confirm(`替换策略文件 ${file.name}？当前运行实例不会自动重启。`)) return;
    setStatus("正在验证并替换策略文件…");
    try {
      const strategy = await uploadStrategy(file, strategyId);
      setStatus(`策略 ${strategy.name} 已替换为 v${strategy.version}`);
    } catch (error) {
      setStatus(`替换失败：${error.message}`, true);
    }
  });

  $("agent-strategy-select").addEventListener("change", () => {
    state.agentIdTouched = false;
    renderStrategySelect();
  });
  $("agent-side-select").addEventListener("change", () => {
    if (!state.agentIdTouched) {
      $("agent-id-input").value = defaultAgentId(
        strategyById($("agent-strategy-select").value),
        $("agent-side-select").value
      );
    }
  });
  $("agent-id-input").addEventListener("input", () => {
    state.agentIdTouched = true;
  });

  $("agent-start-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector("button[type=submit]");
    setBusy(button, true, "启动中…");
    try {
      const instance = await startAgent();
      setStatus(`Agent ${instance.agentId} 已启动，PID ${instance.pid}`);
    } catch (error) {
      setStatus(`启动失败：${error.message}`, true);
    } finally {
      setBusy(button, false, "启动 Agent");
    }
  });

  $("agent-instance-list").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-instance-action]");
    if (!button) return;
    button.disabled = true;
    try {
      await instanceAction(button.dataset.instanceId, button.dataset.instanceAction);
    } catch (error) {
      setStatus(`实例操作失败：${error.message}`, true);
      button.disabled = false;
    }
  });

  document.querySelectorAll("[data-bind-agent]").forEach((button) => {
    button.addEventListener("click", async () => {
      const side = button.dataset.bindAgent;
      button.disabled = true;
      try {
        await bindAgentSide(side);
      } catch (error) {
        setStatus(`阵营绑定失败：${error.message}`, true);
      } finally {
        button.disabled = false;
      }
    });
  });

  $("clear-agent-log").addEventListener("click", () => {
    state.logText = "";
    $("agent-log-output").textContent = "显示已清空；服务器中的进程与战斗历史未删除。";
  });

  window.addEventListener("keydown", (event) => {
    if (event.code === "Escape" && !$("agent-center").hidden) {
      event.preventDefault();
      closeCenter();
    }
  });
}

initializeEvents();

if (new URLSearchParams(window.location.search).has("test")) {
  window.SnowfieldAgentAdmin = {
    open: openCenter,
    close: closeCenter,
    refresh: () => refreshAll(),
    upload: uploadStrategy,
    start: startAgent,
    bind: bindAgentSide,
    instanceAction,
    deleteStrategy,
    getState() {
      return {
        strategies: state.strategies.map((strategy) => ({ ...strategy })),
        instances: state.instances.map((instance) => ({ ...instance })),
        bindings: { ...state.bindings },
        selectedInstanceId: state.selectedInstanceId,
        logCursor: state.logCursor,
        logText: state.logText,
        hasManagementKey: Boolean(state.managementKey)
      };
    }
  };
}
