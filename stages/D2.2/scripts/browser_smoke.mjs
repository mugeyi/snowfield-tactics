// Real-browser smoke test for the D2.2 static web page (normal battle,
// D2.2/D2.1/unknown battle records and the new M-02 terminal draw).
// Requires Node 22+ (global WebSocket/fetch), Chrome/Chromium, and no npm deps.
// Usage: node stages/D2.2/scripts/browser_smoke.mjs [outDir]
// A fresh temporary Chrome profile + ephemeral local HTTP server are used; the
// user's browser profile is never touched. The whole run takes ~20-40 seconds.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const DOCS = path.join(REPO, 'docs');
const OUT = path.resolve(process.argv[2] || path.join(HERE, '..', 'browser-smoke'));
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = { startedAt: new Date().toISOString(), browser: null, checks: [], steps: {}, screenshots: [], browserErrors: null };
let ws = null, proc = null, server = null, profile = null, chromeErr = null;
let failure = null;

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    process.platform === 'win32' ? path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe') : null,
    process.platform === 'win32' ? path.join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Google/Chrome/Application/chrome.exe') : null,
    process.platform === 'win32' && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe') : null,
    process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : null,
    process.platform === 'linux' ? '/usr/bin/google-chrome' : null,
    process.platform === 'linux' ? '/usr/bin/chromium' : null,
  ].filter(Boolean);
  const hit = candidates.find((candidate) => fs.existsSync(candidate));
  if (!hit) throw new Error('Chrome not found; set CHROME_PATH');
  return hit;
}
function check(name, condition, detail) {
  const ok = !!condition;
  results.checks.push({ name, pass: ok, ...(detail === undefined ? {} : { detail }) });
  if (!ok) throw new Error('smoke assertion failed: ' + name + (detail === undefined ? '' : ' — ' + JSON.stringify(detail)));
}
async function main() {
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png' };
  server = http.createServer((req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.resolve(DOCS, '.' + p);
      if (!file.toLowerCase().startsWith(DOCS.toLowerCase() + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end('missing'); return; }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const pagePort = server.address().port;
  const debugPort = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'snowfield-d2.2-smoke-'));
  chromeErr = fs.openSync(path.join(OUT, 'chrome-stderr.log'), 'w');
  proc = spawn(findChrome(), ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--remote-allow-origins=*', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--window-size=1440,1000', 'about:blank'], { stdio: ['ignore', 'ignore', chromeErr] });
  let target = null;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
    } catch {}
    if (!target) await sleep(200);
  }
  if (!target) throw new Error('Chrome DevTools page target did not appear');
  const version = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
  results.browser = { product: version.Browser, userAgent: version['User-Agent'], protocolVersion: version['Protocol-Version'], mode: 'headless=new via CDP', localUrl: `http://127.0.0.1:${pagePort}/index.html` };
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await once(ws, 'open');
  let nextId = 0;
  const pending = new Map(), events = [];
  ws.addEventListener('message', (event) => {
    const m = JSON.parse(event.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      if (m.error) p.reject(new Error(JSON.stringify(m.error))); else p.resolve(m.result);
    } else if (m.method) events.push(m);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async (expression, awaitPromise = true) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const waitFor = async (expression, timeoutMs, interval = 150) => {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) { if (await evalJs(expression)) return true; await sleep(interval); }
    throw new Error('timeout waiting for: ' + expression);
  };
  const screenshot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
    results.screenshots.push(name);
  };
  const state = async () => JSON.parse(await evalJs(`JSON.stringify((()=>{const g=window.__snowfield.game;const pl=g.units.filter(u=>u.side==='player'&&u.type==='lancer');return {phase:g.phase,paused:g.paused,speed:g.speed,elapsed:g.elapsed,tick:g.tick,seed:g.seed,roster:g.roster,enemyRoster:g.enemyRoster,control:g.control,reviewId:g.reviewRecord&&g.reviewRecord.id,reviewFinished:g.reviewRecord&&g.reviewRecord.finished,rules:g.reviewRecord&&g.reviewRecord.rulesIdentity,playerLancers:pl.length,playerAttempts:pl.reduce((n,u)=>n+(u.chargeAttempts||0),0),playerImpacts:pl.reduce((n,u)=>n+(u.chargeImpacts||0),0),flankRoles:pl.filter(u=>u.quick&&u.quick.role==='flankLancer').length};})())`));
  await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable'); await send('Network.enable');
  await send('Page.navigate', { url: results.browser.localUrl });
  await waitFor(`document.readyState==='complete'&&!!window.__snowfield&&document.getElementById('loading-veil').hidden`, 20000);
  const loaded = JSON.parse(await evalJs(`JSON.stringify({title:document.title,hasApi:!!window.__snowfield,rulesModule:window.SnowfieldReviewRules&&window.SnowfieldReviewRules.CURRENT_IDENTITY,veilHidden:document.getElementById('loading-veil').hidden,phase:window.__snowfield.game.phase,staleCurrentRuleWording:document.body.innerText.includes('当前 D2.1 规则')})`));
  results.steps.load = loaded;
  check('normal page load: title, API and D2.2 rules-identity module present; no stale current-rule text', loaded.hasApi && loaded.veilHidden && loaded.phase === 'deploy' && loaded.title.includes('雪原兵符') && loaded.rulesModule?.version === 'd2.2-m02' && loaded.rulesModule?.engineVersion === 'd2.2' && !loaded.staleCurrentRuleWording, loaded);
  await evalJs(`window.__snowfield.setSeed(20261215, {regenerateEnemy:true}); true`);
  const beforeEdit = await state();
  const edited = JSON.parse(await evalJs(`JSON.stringify((()=>{for(const t of ['spear','sword','archer','horsearcher']){const b=document.querySelector('#player-roster [data-unit-type="'+t+'"] [data-step="-1"]');for(let i=0;i<40;i++)b.click();}const plus=document.querySelector('#player-roster [data-unit-type="lancer"] [data-step="1"]');for(let i=0;i<6;i++)plus.click();return {roster:window.__snowfield.game.roster,startDisabled:document.getElementById('start-battle').disabled};})())`));
  results.steps.rosterEdit = { before: { roster: beforeEdit.roster, enemyRoster: beforeEdit.enemyRoster, seed: beforeEdit.seed }, after: edited, method: 'DOM clicks on player roster stepper buttons' };
  check('army editing via DOM steppers: eight lancers, battle start enabled', edited.roster.lancer === 8 && edited.roster.spear === 0 && edited.roster.sword === 0 && edited.roster.archer === 0 && edited.roster.horsearcher === 0 && !edited.startDisabled, edited);
  await screenshot('01-deploy-edited.png');
  await evalJs(`document.getElementById('start-battle').click(); true`);
  await waitFor(`window.__snowfield.game.phase==='battle'`, 8000);
  await sleep(300);
  const started = await state();
  results.steps.battleStart = started;
  check('battle starts and creates a new-record D2.2 rules identity', started.phase === 'battle' && started.reviewId && started.rules && started.rules.version === 'd2.2-m02' && started.rules.engineVersion === 'd2.2' && started.rules.id === 'snowfield-tactics-headless' && started.rules.baselineTag === 'stable-2026-12-15-d2.1', started.rules);
  const newId = started.reviewId;
  await evalJs(`document.getElementById('pause-button').click(); true`);
  await sleep(200);
  const paused = await state();
  await sleep(600);
  const pausedLater = await state();
  results.steps.pause = { pausedAt: { paused: paused.paused, tick: paused.tick, elapsed: paused.elapsed }, after600ms: { paused: pausedLater.paused, tick: pausedLater.tick, elapsed: pausedLater.elapsed } };
  check('pause stops simulation time', paused.paused && pausedLater.paused && paused.tick === pausedLater.tick && paused.elapsed === pausedLater.elapsed);
  await evalJs(`document.getElementById('pause-button').click(); true`);
  await sleep(200);
  await evalJs(`document.querySelector('#speed-switch button[data-speed="4"]').click(); true`);
  await sleep(200);
  const fast = await state();
  results.steps.speed = { requested: 4, observed: fast.speed, activeButton: await evalJs(`document.querySelector('#speed-switch button.active')?.textContent||null`) };
  check('4x speed button changes simulation speed', fast.speed === 4 && fast.phase === 'battle');
  const command = JSON.parse(await evalJs(`JSON.stringify((()=>{const b=document.querySelector('#command-dock button[data-intent="4"]');const text=b.textContent.trim();b.click();return {text};})())`));
  await sleep(200);
  const commanded = await state();
  results.steps.command = { clicked: command.text, ...commanded };
  check('command-dock order is accepted and assigns lancer flank role', commanded.playerLancers === 8 && commanded.flankRoles > 0);
  let seenAttempt = false, seenImpact = false, midShot = false;
  const until = Date.now() + 110000;
  let s = commanded;
  while (Date.now() < until) {
    await sleep(250);
    s = await state();
    if (!seenAttempt && s.playerAttempts > 0) { seenAttempt = true; results.steps.firstPlayerChargeAttempt = { tick: s.tick, elapsed: s.elapsed, attempts: s.playerAttempts, units: s.flankRoles }; }
    if (!seenImpact && s.playerImpacts > 0) { seenImpact = true; results.steps.firstPlayerChargeImpact = { tick: s.tick, elapsed: s.elapsed, impacts: s.playerImpacts }; }
    if (seenAttempt && !midShot) { await screenshot('02-battle-charge.png'); midShot = true; }
    if (s.phase !== 'battle') break;
  }
  check('lancers actually accelerate and land a charge in the browser battle', seenAttempt && seenImpact, { attempts: s.playerAttempts, impacts: s.playerImpacts });
  check('battle reaches normal result phase within 110s wall clock', s.phase === 'result');
  await sleep(300);
  const finalState = JSON.parse(await evalJs(`JSON.stringify((()=>{const g=window.__snowfield.game,r=g.reviewRecord;return {phase:g.phase,paused:g.paused,elapsed:g.elapsed,tick:g.tick,outcome:r&&r.outcome,outcomeLabel:r&&r.outcomeLabel,reason:r&&r.reason,durationTicks:r&&r.durationTicks,finished:r&&r.finished,rules:r&&r.rulesIdentity,playersAlive:g.units.filter(u=>u.side==='player'&&!u.dead).length,enemiesAlive:g.units.filter(u=>u.side==='enemy'&&!u.dead).length,historyHasNew:g.reviewHistory.some(x=>x.id===r.id),storedHasNew:JSON.parse(localStorage.getItem('snowfield.reviewHistory.v1')||'[]').some(x=>x.id===r.id),replayEventCount:r&&r.replay.events.length,hpSeries:r&&r.hpSeries.length,ledgerRows:r&&Object.keys(r.ledger.damageByMethod.player).length};})())`));
  results.steps.battleEnd = finalState;
  check('battle ended normally and new record contains D2.2 identity, ledger and replay data', finalState.finished && finalState.historyHasNew && finalState.storedHasNew && finalState.rules?.version === 'd2.2-m02' && finalState.durationTicks > 0 && finalState.replayEventCount > 0 && finalState.hpSeries > 1, finalState);
  await screenshot('03-result.png');
  await evalJs(`document.getElementById('open-review-result').click(); true`);
  await sleep(350);
  const reviewUi = JSON.parse(await evalJs(`JSON.stringify((()=>{const r=window.__snowfield.game.reviewRecord;const b=document.querySelector('#review-center [data-review-action="replay"]');const all=document.querySelector('#review-center .review-actions');return {centerOpen:!document.getElementById('review-center').hidden,compat:window.__snowfield.reviewRulesCompatibility(r),replayDisabled:b&&b.disabled,note:all&&all.querySelector('.review-note')?.textContent||'',subtitle:document.getElementById('review-subtitle').textContent};})())`));
  results.steps.newRecordReviewUi = reviewUi;
  check('new D2.2 record is compatible and replay button is enabled', reviewUi.centerOpen && reviewUi.compat?.status === 'current' && reviewUi.compat.compatible && reviewUi.replayDisabled === false && reviewUi.note.includes('确定性重跑') && reviewUi.subtitle.includes('D2.2 规则 · d2.2-m02'), reviewUi);
  const exportedNew = JSON.parse(await evalJs(`JSON.stringify((()=>{const r=window.__snowfield.game.reviewRecord;const e=window.__snowfield.reviewExportData(r);return {topRules:e.rulesIdentity,battleRules:e.battle.rulesIdentity,noteText:e.fieldNotes.rulesIdentity,noteReplay:e.fieldNotes.replay};})())`));
  results.steps.newRecordExport = exportedNew;
  check('new record export explicitly carries the D2.2 rules identity', exportedNew.topRules?.version === 'd2.2-m02' && exportedNew.battleRules?.version === 'd2.2-m02' && exportedNew.topRules.engineVersion === 'd2.2' && exportedNew.topRules.baselineTag === 'stable-2026-12-15-d2.1');
  await screenshot('04-new-record-review.png');
  await evalJs(`document.querySelector('#review-center [data-review-action="replay"]').click(); true`);
  await waitFor(`window.__snowfield.game.replayActive===true`, 5000);
  const replayStart = JSON.parse(await evalJs(`JSON.stringify((()=>{const g=window.__snowfield.game;return {active:g.replayActive,id:g.replayRecord.id,speed:g.speed,phase:g.phase};})())`));
  results.steps.newRecordReplayStart = replayStart;
  check('new record enters normal visual replay through the review button', replayStart.active && replayStart.id === newId);
  const seeked = await evalJs(`window.__snowfield.seekReplay(window.__snowfield.game.replayRecord.duration); true`);
  await sleep(250);
  const replayEnd = JSON.parse(await evalJs(`JSON.stringify((()=>{const g=window.__snowfield.game,r=g.replayRecord;return {seeked:g.replayActive===true,replayEnded:g.replayEnded,replayId:r.id,verified:window.__snowfield.verifyReplay(r),status:document.getElementById('replay-status').textContent,phase:g.phase};})())`));
  results.steps.newRecordReplayEnd = replayEnd;
  check('new record replay reaches the end and verifies against the original', replayEnd.replayEnded && replayEnd.verified && replayEnd.status.includes('重演校验通过'), replayEnd);
  await screenshot('05-new-record-replay-end.png');
  await evalJs(`window.__snowfield.exitReplay(); true`);
  await sleep(250);
  const storedOriginal = await evalJs(`localStorage.getItem('snowfield.reviewHistory.v1')`);
  check('new record was persisted in localStorage', typeof storedOriginal === 'string' && storedOriginal.includes(newId));
  const prepared = await evalJs(`(()=>{const key='snowfield.reviewHistory.v1';const original=JSON.parse(localStorage.getItem(key));const fresh=original.find(r=>r.id===${JSON.stringify(newId)});const legacy=JSON.parse(JSON.stringify(fresh));legacy.id='smoke-legacy-unknown';legacy.finishedAt='2026-12-14T12:00:00.000Z';delete legacy.rulesIdentity;const old=JSON.parse(JSON.stringify(fresh));old.id='smoke-incompatible';old.finishedAt='2026-12-14T12:05:00.000Z';old.rulesIdentity={...fresh.rulesIdentity,version:'d2.1-m01',engineVersion:'d2.1',baselineTag:'stable-2026-12-15-b-c-d1'};const all=[fresh,legacy,old];localStorage.setItem(key,JSON.stringify(all));return {ids:all.map(x=>x.id),legacyStats:{outcome:legacy.outcome,durationTicks:legacy.durationTicks,hpSeries:legacy.hpSeries.length,damageRows:Object.keys(legacy.ledger.damageByMethod.player).length,timeline:legacy.timeline.length},storedLength:localStorage.getItem(key).length};})()`);
  results.steps.compatFixtures = prepared;
  const storedPrepared = await evalJs(`localStorage.getItem('snowfield.reviewHistory.v1')`);
  const legacyExpected = JSON.parse(storedPrepared)[1], incompatibleExpected = JSON.parse(storedPrepared)[2];
  const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
  await evalJs(`window.__smokeReloadMarker=1; true`);
  await send('Page.reload', { ignoreCache: true });
  await sleep(800);
  await waitFor(`document.readyState==='complete'&&!!window.__snowfield&&document.getElementById('loading-veil').hidden&&typeof window.__smokeReloadMarker==='undefined'`, 20000);
  const afterReload = JSON.parse(await evalJs(`JSON.stringify({history:window.__snowfield.game.reviewHistory.map(r=>({id:r.id,status:window.__snowfield.reviewRulesCompatibility(r).status,compatible:window.__snowfield.reviewRulesCompatibility(r).compatible})),selected:window.__snowfield.game.selectedReviewId,storedUnchanged:true})`));
  results.steps.afterReload = afterReload;
  check('after reload the three records remain, including legacy stats and new current record', afterReload.history.length === 3 && afterReload.history.find(x=>x.id===newId)?.status === 'current' && afterReload.history.find(x=>x.id==='smoke-legacy-unknown')?.status === 'unknown' && afterReload.history.find(x=>x.id==='smoke-incompatible')?.status === 'incompatible', afterReload.history);
  await evalJs(`window.__snowfield.openReviewCenter(); true`);
  await sleep(300);
  const reloadedNew = await evalJs(`JSON.stringify(window.__snowfield.game.reviewHistory.find(r=>r.id===${JSON.stringify(newId)}))`);
  const reloadedLegacy = await evalJs(`JSON.stringify(window.__snowfield.game.reviewHistory.find(r=>r.id==='smoke-legacy-unknown'))`);
  const reloadedIncompatible = await evalJs(`JSON.stringify(window.__snowfield.game.reviewHistory.find(r=>r.id==='smoke-incompatible'))`);
  check('legacy and incompatible records are preserved byte-for-byte after load/navigation (no silent rewrite)', reloadedLegacy === JSON.stringify(legacyExpected) && reloadedIncompatible === JSON.stringify(incompatibleExpected), { legacyHash: hash(reloadedLegacy), originalLegacyHash: hash(JSON.stringify(legacyExpected)) });
  check('localStorage is not overwritten just by loading or selecting legacy records', (await evalJs(`localStorage.getItem('snowfield.reviewHistory.v1')`)) === storedPrepared);
  const legacyUi = await (async () => {
    await evalJs(`document.querySelector('[data-review-action="view"][data-review-id="smoke-legacy-unknown"]').click(); true`);
    await sleep(250);
    const ui = JSON.parse(await evalJs(`JSON.stringify((()=>{const r=window.__snowfield.game.reviewHistory.find(x=>x.id==='smoke-legacy-unknown');const b=document.querySelector('#review-center [data-review-action="replay"]');const note=document.querySelector('#review-center .review-actions .review-note')?.textContent||'';const blocked=window.__snowfield.startReplay(r,0,true);const out={status:window.__snowfield.reviewRulesCompatibility(r).status,subtitle:document.getElementById('review-subtitle').textContent,note,replayDisabled:b&&b.disabled,disabledSeekButtons:document.querySelectorAll('#review-center [data-review-seek]:disabled').length,totalSeekButtons:document.querySelectorAll('#review-center [data-review-seek]').length,startReplayReturn:blocked,replayActive:window.__snowfield.game.replayActive,toast:document.getElementById('toast').textContent};return out;})())`));
    return ui;
  })();
  results.steps.legacyRecordUi = legacyUi;
  check('unknown/legacy record shows an explicit rules-identity warning before replay', legacyUi.status === 'unknown' && legacyUi.note.includes('规则身份未知') && legacyUi.subtitle.includes('规则身份未知') && legacyUi.replayDisabled === true, legacyUi);
  check('unknown/legacy record cannot enter deterministic replay; toast explains the block', legacyUi.startReplayReturn === false && legacyUi.replayActive === false && legacyUi.toast.includes('确定性重演') && legacyUi.disabledSeekButtons === legacyUi.totalSeekButtons && legacyUi.totalSeekButtons > 0, legacyUi);
  await screenshot('06-legacy-record-warning.png');
  const legacyExport = JSON.parse(await evalJs(`JSON.stringify((()=>{const r=window.__snowfield.game.reviewHistory.find(x=>x.id==='smoke-legacy-unknown');const e=window.__snowfield.reviewExportData(r);return {topRules:e.rulesIdentity,battleHasRules:Object.prototype.hasOwnProperty.call(e.battle,'rulesIdentity'),ledgerIntact:e.battle.ledger.damageByMethod.player.arrow===r.ledger.damageByMethod.player.arrow,hpSeries:e.battle.hpSeries.length===r.hpSeries.length,outcome:e.battle.outcome===r.outcome};})())`));
  results.steps.legacyRecordExport = legacyExport;
  check('legacy export has explicit null rules identity and preserves original stats', legacyExport.topRules === null && legacyExport.battleHasRules === false && legacyExport.ledgerIntact && legacyExport.hpSeries && legacyExport.outcome);
  const incompatibleUi = await (async () => {
    await evalJs(`document.querySelector('[data-review-action="view"][data-review-id="smoke-incompatible"]').click(); true`);
    await sleep(250);
    const ui = JSON.parse(await evalJs(`JSON.stringify((()=>{const r=window.__snowfield.game.reviewHistory.find(x=>x.id==='smoke-incompatible');const b=document.querySelector('#review-center [data-review-action="replay"]');const note=document.querySelector('#review-center .review-actions .review-note')?.textContent||'';const blocked=window.__snowfield.startReplay(r,0,true);const e=window.__snowfield.reviewExportData(r);return {status:window.__snowfield.reviewRulesCompatibility(r).status,note,replayDisabled:b&&b.disabled,startReplayReturn:blocked,replayActive:window.__snowfield.game.replayActive,toast:document.getElementById('toast').textContent,exportedRules:e.rulesIdentity,currentIdentity:window.SnowfieldReviewRules.CURRENT_IDENTITY};})())`));
    return ui;
  })();
  results.steps.incompatibleRecordUi = incompatibleUi;
  check('D2.1 incompatible record warns clearly with both versions and is blocked', incompatibleUi.status === 'incompatible' && incompatibleUi.note.includes('规则不兼容') && incompatibleUi.note.includes('d2.1-m01') && incompatibleUi.note.includes('d2.2-m02') && !incompatibleUi.note.includes('当前 D2.1 规则') && incompatibleUi.replayDisabled === true && incompatibleUi.startReplayReturn === false && incompatibleUi.replayActive === false && incompatibleUi.toast.includes('不兼容'), incompatibleUi);
  check('D2.1 record export keeps its recorded identity, never relabelled D2.2', incompatibleUi.exportedRules?.version === 'd2.1-m01' && incompatibleUi.exportedRules?.engineVersion === 'd2.1' && incompatibleUi.exportedRules?.baselineTag === 'stable-2026-12-15-b-c-d1' && incompatibleUi.currentIdentity.version === 'd2.2-m02' && incompatibleUi.currentIdentity.engineVersion === 'd2.2');
  await screenshot('07-incompatible-record-warning.png');
  const storedAfter = await evalJs(`localStorage.getItem('snowfield.reviewHistory.v1')`);
  check('browsing old/incompatible records never rewrites/deletes the stored history', storedAfter === storedPrepared);
  // Exercise a new-rule record again after a full page reload (storage roundtrip).
  await evalJs(`document.querySelector('[data-review-action="view"][data-review-id="smoke-legacy-unknown"]').click(); true`);
  await evalJs(`document.querySelector('[data-review-action="view"][data-review-id=${JSON.stringify(newId)}]').click(); true`);
  await sleep(250);
  const newAfterReload = JSON.parse(await evalJs(`JSON.stringify((()=>{const r=window.__snowfield.game.reviewHistory.find(x=>x.id===${JSON.stringify(newId)});return {status:window.__snowfield.reviewRulesCompatibility(r).status,replayDisabled:document.querySelector('#review-center [data-review-action="replay"]').disabled,subtitle:document.getElementById('review-subtitle').textContent};})())`));
  results.steps.newRecordAfterReloadUi = newAfterReload;
  check('current D2.2 record stays replayable after reload; legacy stays unmarked', newAfterReload.status === 'current' && newAfterReload.replayDisabled === false && newAfterReload.subtitle.includes('D2.2 规则 · d2.2-m02'));
  await evalJs(`document.querySelector('#review-center [data-review-action="replay"]').click(); true`);
  await waitFor(`window.__snowfield.game.replayActive===true`, 5000);
  await evalJs(`window.__snowfield.seekReplay(window.__snowfield.game.replayRecord.duration); true`);
  await sleep(250);
  const newReplayAfterReload = JSON.parse(await evalJs(`JSON.stringify((()=>{const g=window.__snowfield.game,r=g.replayRecord;return {replayActive:g.replayActive,replayEnded:g.replayEnded,replayId:r.id,verified:window.__snowfield.verifyReplay(r),status:document.getElementById('replay-status').textContent};})())`));
  results.steps.newRecordReplayAfterReload = newReplayAfterReload;
  check('current record replays successfully again after a full reload', newReplayAfterReload.replayEnded && newReplayAfterReload.verified && newReplayAfterReload.replayId === newId && newReplayAfterReload.status.includes('重演校验通过'), newReplayAfterReload);
  await evalJs(`window.__snowfield.exitReplay(); true`);
  await sleep(200);

  // Controlled D2.2 M-02 browser scenario: real arrows, real animation loop.
  // The test sets up two last archers just as in the evaluator scenario. It
  // does not edit phase/outcome/result fields; engine damage and endBattle run.
  await evalJs(`window.__m02ReloadMarker=1; true`);
  await send('Page.reload', { ignoreCache: true });
  await sleep(800);
  await waitFor(`document.readyState==='complete'&&!!window.__snowfield&&document.getElementById('loading-veil').hidden&&typeof window.__m02ReloadMarker==='undefined'`, 20000);
  const m02Setup = JSON.parse(await evalJs(`JSON.stringify((()=>{const api=window.__snowfield,g=api.game;g.control.player='manual';g.control.enemy='manual';g.roster={spear:0,sword:0,archer:1,lancer:0,horsearcher:0};g.enemyRoster={spear:0,sword:0,archer:1,lancer:0,horsearcher:0};g.formations=Object.assign({},g.formations,{archer:'line'});g.enemyFormations=Object.assign({},g.enemyFormations,{archer:'line'});g.seed=12345;api.startBattle();const archers=g.units.filter(u=>u.type==='archer');for(const u of archers){u.hp=1;u.pos.x=0;u.pos.z=u.side==='player'?20:-20;if(u.formationTarget){u.formationTarget.x=0;u.formationTarget.z=u.pos.z;}if(u.home){u.home.x=0;u.home.z=u.pos.z;}u.attackTimer=0;u.targetTimer=0;}return {phase:g.phase,tick:g.tick,seed:g.seed,roster:g.roster,archers:archers.map(u=>({side:u.side,hp:u.hp,tick:g.tick})),reviewId:g.reviewRecord&&g.reviewRecord.id,rules:g.reviewRecord&&g.reviewRecord.rulesIdentity,commandersAlive:[!g.commanders.player.dead,!g.commanders.enemy.dead]};})())`));
  results.steps.m02BrowserSetup = m02Setup;
  check('M-02 browser fixture starts a real D2.2 battle with two archers at 1 HP and both commanders alive', m02Setup.phase === 'battle' && m02Setup.tick === 0 && m02Setup.archers.length === 2 && m02Setup.archers.every(u => u.hp === 1) && m02Setup.commandersAlive.every(Boolean) && m02Setup.rules?.version === 'd2.2-m02');
  await waitFor(`window.__snowfield.game.phase==='result'`, 12000);
  await sleep(350);
  const m02Result = JSON.parse(await evalJs(`JSON.stringify((()=>{const g=window.__snowfield.game,r=g.reviewRecord;const archers=g.units.filter(u=>u.type==='archer');return {phase:g.phase,tick:g.tick,elapsed:g.elapsed,paused:g.paused,outcome:r&&r.outcome,outcomeLabel:r&&r.outcomeLabel,reason:r&&r.reason,durationTicks:r&&r.durationTicks,reviewId:r&&r.id,rules:r&&r.rulesIdentity,survivors:{player:g.units.filter(u=>u.side==='player'&&u.type!=='commander'&&!u.dead).length,enemy:g.units.filter(u=>u.side==='enemy'&&u.type!=='commander'&&!u.dead).length},hpRaw:{player:g.units.filter(u=>u.side==='player'&&u.type!=='commander'&&!u.dead).reduce((n,u)=>n+u.hp,0),enemy:g.units.filter(u=>u.side==='enemy'&&u.type!=='commander'&&!u.dead).reduce((n,u)=>n+u.hp,0)},commandersAlive:[!g.commanders.player.dead,!g.commanders.enemy.dead],archers:archers.map(u=>({side:u.side,dead:u.dead,hp:u.hp})),shots:[g.combatStats.player.shots,g.combatStats.enemy.shots],hits:[g.combatStats.player.hits,g.combatStats.enemy.hits],projectiles:g.projectiles.length,titleText:document.getElementById('result-title').textContent,subtitleText:document.getElementById('result-subtitle').textContent,eyebrowText:document.getElementById('result-eyebrow').textContent,controllersText:document.getElementById('result-controllers').textContent,resultVisible:!document.getElementById('result-screen').hidden,ledgerRows:r&&Object.keys(r.ledger.damageByMethod.player).length,hpSeries:r&&r.hpSeries.length,replayEvents:r&&r.replay.events.length};})())`));
  results.steps.m02BrowserResult = m02Result;
  check('D2.2 browser mutual-arrow wipe ends normally as neutral draw with explicit wording', m02Result.phase === 'result' && m02Result.outcome === 'draw' && m02Result.outcomeLabel === '平局' && m02Result.reason === '两军士卒尽没，双方主帅各自收兵，此战不分胜负。' && m02Result.subtitleText === m02Result.reason && m02Result.titleText === '和' && m02Result.resultVisible === true && !m02Result.controllersText.includes('蓝方胜') && !m02Result.controllersText.includes('红方胜') && m02Result.controllersText.includes('平局'), m02Result);
  check('D2.2 browser mutual wipe happened by real arrows inside one tick with both commanders alive and no waiting', m02Result.tick === 25 && m02Result.durationTicks === 25 && m02Result.archers.every(u => u.dead) && m02Result.shots[0] === 1 && m02Result.shots[1] === 1 && m02Result.hits[0] === 1 && m02Result.hits[1] === 1 && m02Result.projectiles === 0 && m02Result.commandersAlive.every(Boolean) && m02Result.survivors.player === 0 && m02Result.survivors.enemy === 0 && m02Result.hpRaw.player === 0 && m02Result.hpRaw.enemy === 0, m02Result);
  check('D2.2 browser draw record has D2.2 identity, ledger, HP samples and replay data', m02Result.rules?.version === 'd2.2-m02' && m02Result.rules?.engineVersion === 'd2.2' && m02Result.rules?.baselineTag === 'stable-2026-12-15-d2.1' && m02Result.ledgerRows > 0 && m02Result.hpSeries > 1 && m02Result.replayEvents === 0, m02Result);
  await screenshot('08-m02-draw-result.png');
  const m02Compat = JSON.parse(await evalJs(`JSON.stringify((()=>{const g=window.__snowfield.game,r=g.reviewRecord;const e=window.__snowfield.reviewExportData(r);return {status:window.__snowfield.reviewRulesCompatibility(r).status,exportedTop:e.rulesIdentity,exportedBattle:e.battle.rulesIdentity,outcome:e.battle.outcome,reason:e.battle.reason,resultLabel:e.battle.outcomeLabel,replayButtonVisible:!document.getElementById('open-review-result').hidden};})())`));
  results.steps.m02BrowserRecordCompatibility = m02Compat;
  check('D2.2 draw record is current-compatible and export carries D2.2 identity', m02Compat.status === 'current' && m02Compat.exportedTop?.version === 'd2.2-m02' && m02Compat.exportedBattle?.version === 'd2.2-m02' && m02Compat.exportedTop.engineVersion === 'd2.2' && m02Compat.exportedTop.baselineTag === 'stable-2026-12-15-d2.1' && m02Compat.outcome === 'draw' && m02Compat.reason === '两军士卒尽没，双方主帅各自收兵，此战不分胜负。', m02Compat);
  await evalJs(`document.getElementById('open-review-result').click(); true`);
  await sleep(350);
  const m02Review = JSON.parse(await evalJs(`JSON.stringify((()=>{const g=window.__snowfield.game;const b=document.querySelector('#review-center [data-review-action="replay"]');return {centerOpen:!document.getElementById('review-center').hidden,subtitle:document.getElementById('review-subtitle').textContent,replayDisabled:b&&b.disabled,replayVisible:!!b,outcomeText:document.querySelector('#review-center .review-summary')?.textContent||''};})())`));
  results.steps.m02BrowserReviewUi = m02Review;
  check('D2.2 draw record review shows draw, D2.2 rules and an enabled replay entry', m02Review.centerOpen && m02Review.replayVisible && m02Review.replayDisabled === false && m02Review.subtitle.includes('D2.2 规则 · d2.2-m02') && m02Review.subtitle.includes('平局') && m02Review.outcomeText.includes('平局'), m02Review);
  await screenshot('09-m02-draw-review.png');
  const errors = {
    exceptions: events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text),
    consoleErrors: events.filter(e => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error').map(e => e.params.args.map(a => a.value ?? a.description).join(' ')),
    logErrors: events.filter(e => e.method === 'Log.entryAdded' && e.params.entry.level === 'error').map(e => e.params.entry.text),
    networkFailures: events.filter(e => e.method === 'Network.loadingFailed').map(e => e.params.errorText),
  };
  results.browserErrors = errors;
  check('no blocking browser errors (no uncaught exceptions, console errors, error logs or failed resources)', Object.values(errors).every(a => a.length === 0), errors);
  results.finishedAt = new Date().toISOString();
}
try { await main(); }
catch (error) { failure = error; results.failure = { message: error.message, stack: error.stack }; }
finally {
  try { if (ws && ws.readyState === 1) await Promise.race([new Promise((resolve) => { const timer = setTimeout(resolve, 1000); try { ws.send(JSON.stringify({ id: 999999, method: 'Browser.close' })); } catch {} }), sleep(1000)]); } catch {}
  try { if (proc && proc.exitCode === null) proc.kill(); } catch {}
  try { if (server) server.close(); } catch {}
  try { if (chromeErr !== null) fs.closeSync(chromeErr); } catch {}
  try { if (profile) fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  try { ws?.close(); } catch {}
  fs.writeFileSync(path.join(OUT, 'browser-smoke-results.json'), JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify({ out: OUT, passed: results.checks.filter(c => c.pass).length, checks: results.checks.length, browser: results.browser, screenshots: results.screenshots, failure: results.failure?.message || null }, null, 2));
  if (failure) process.exitCode = 1;
}
