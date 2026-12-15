// D2.2 release-only check: Chinese/English toggle on the real mutual-wipe draw result.
// Fresh temp Chrome profile + ephemeral localhost static server; does not touch
// the accepted browser-smoke evidence directory.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const DOCS = path.join(REPO, 'docs');
const OUT = path.join(HERE, '..', 'release-evidence');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ZH = '两军士卒尽没，双方主帅各自收兵，此战不分胜负。';
const EN = 'Both armies are wiped out. Both Commanders withdraw, and the battle ends in a draw.';
const results = { startedAt: new Date().toISOString(), checks: [] };
let ws = null, proc = null, server = null, profile = null, chromeErr = null, failure = null;
function check(name, ok, detail) {
  results.checks.push({ name, pass: !!ok, ...(detail === undefined ? {} : { detail }) });
  if (!ok) throw new Error('release translation check failed: ' + name + (detail === undefined ? '' : ' ' + JSON.stringify(detail)));
}
function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    process.platform === 'win32' && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe') : null,
    process.platform === 'win32' ? path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe') : null,
    process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : null,
    process.platform === 'linux' ? '/usr/bin/google-chrome' : null,
  ].filter(Boolean);
  const hit = candidates.find((p) => fs.existsSync(p));
  if (!hit) throw new Error('Chrome not found; set CHROME_PATH');
  return hit;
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
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const debugPort = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'snowfield-d2.2-release-i18n-'));
  chromeErr = fs.openSync(path.join(OUT, 'chrome-stderr.log'), 'w');
  proc = spawn(findChrome(), ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--remote-allow-origins=*', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--window-size=1440,1000', 'about:blank'], { stdio: ['ignore', 'ignore', chromeErr] });
  let target = null;
  for (let i = 0; i < 100 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} if (!target) await sleep(200); }
  if (!target) throw new Error('Chrome page target did not appear');
  results.browser = (await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json());
  ws = new WebSocket(target.webSocketDebuggerUrl); await once(ws, 'open');
  let nextId = 0; const pending = new Map(), events = [];
  ws.addEventListener('message', (event) => {
    const m = JSON.parse(event.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
    else if (m.method) events.push(m);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const read = async () => JSON.parse(await evalJs(`JSON.stringify({lang:document.documentElement.lang,title:document.getElementById('result-title').textContent,subtitle:document.getElementById('result-subtitle').textContent,controllers:document.getElementById('result-controllers').textContent,resultVisible:!document.getElementById('result-screen').hidden,reviewSubtitle:document.getElementById('review-subtitle').textContent,reviewOpen:!document.getElementById('review-center').hidden})`));
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64')); results.screenshots = [...(results.screenshots || []), name]; };
  await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable'); await send('Network.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html` });
  const until = Date.now() + 20000;
  while (Date.now() < until) { if (await evalJs(`document.readyState==='complete'&&!!window.__snowfield&&document.getElementById('loading-veil').hidden`)) break; await sleep(200); }
  const setup = JSON.parse(await evalJs(`JSON.stringify((()=>{const api=window.__snowfield,g=api.game;g.control.player='manual';g.control.enemy='manual';g.roster={spear:0,sword:0,archer:1,lancer:0,horsearcher:0};g.enemyRoster={spear:0,sword:0,archer:1,lancer:0,horsearcher:0};g.formations=Object.assign({},g.formations,{archer:'line'});g.enemyFormations=Object.assign({},g.enemyFormations,{archer:'line'});g.seed=12345;api.startBattle();const archers=g.units.filter(u=>u.type==='archer');for(const u of archers){u.hp=1;u.pos.x=0;u.pos.z=u.side==='player'?20:-20;if(u.formationTarget){u.formationTarget.x=0;u.formationTarget.z=u.pos.z;}if(u.home){u.home.x=0;u.home.z=u.pos.z;}u.attackTimer=0;u.targetTimer=0;}return {phase:g.phase,tick:g.tick};})())`));
  check('controlled mutual-wipe scenario starts', setup.phase === 'battle' && setup.tick === 0, setup);
  while (Date.now() < until) { if (await evalJs(`window.__snowfield.game.phase==='result'`)) break; await sleep(200); }
  await sleep(250);
  const zh = await read();
  results.chinese = zh;
  check('Chinese mutual-wipe result displays original phrase', zh.lang === 'zh-CN' && zh.resultVisible && zh.title === '和' && zh.subtitle === ZH && zh.controllers.includes('平局'), zh);
  await shot('zh-m02-draw-result.png');
  await evalJs(`document.getElementById('lang-toggle').click(); true`); await sleep(350);
  const en = await read();
  results.english = en;
  check('English toggle translates the mutual-wipe result phrase exactly', en.lang === 'en' && en.subtitle === EN && en.resultVisible, en);
  await shot('en-m02-draw-result.png');
  await evalJs(`document.getElementById('open-review-result').click(); true`); await sleep(350);
  const enReview = await read();
  results.englishReview = enReview;
  check('English mutual-wipe review contains the translated phrase', enReview.reviewOpen && enReview.reviewSubtitle.includes(EN) && !enReview.reviewSubtitle.includes(ZH), enReview);
  await shot('en-m02-draw-review.png');
  await evalJs(`document.getElementById('lang-toggle').click(); true`); await sleep(350);
  const backZh = await read();
  results.chineseAgain = backZh;
  check('toggle back restores original Chinese mutual-wipe phrase', backZh.lang === 'zh-CN' && backZh.reviewSubtitle.includes(ZH) && !backZh.reviewSubtitle.includes(EN), backZh);
  const errors = {
    exceptions: events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text),
    consoleErrors: events.filter(e => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error').map(e => e.params.args.map(a => a.value ?? a.description).join(' ')),
    logErrors: events.filter(e => e.method === 'Log.entryAdded' && e.params.entry.level === 'error').map(e => e.params.entry.text),
    networkFailures: events.filter(e => e.method === 'Network.loadingFailed').map(e => e.params.errorText),
  };
  results.browserErrors = errors;
  check('no browser errors in translation check', Object.values(errors).every((a) => a.length === 0), errors);
  results.finishedAt = new Date().toISOString();
}
try { await main(); } catch (error) { failure = error; results.failure = { message: error.message, stack: error.stack }; }
finally {
  try { if (ws && ws.readyState === 1) { ws.send(JSON.stringify({ id: 999999, method: 'Browser.close' })); await sleep(500); } } catch {}
  try { if (proc && proc.exitCode === null) proc.kill(); } catch {}
  try { if (server) server.close(); } catch {}
  try { if (chromeErr !== null) fs.closeSync(chromeErr); } catch {}
  try { if (profile) fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  try { ws?.close(); } catch {}
  fs.writeFileSync(path.join(OUT, 'translation-check-results.json'), JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify({ passed: results.checks.filter((c) => c.pass).length, checks: results.checks.length, screenshots: results.screenshots || [], failure: results.failure?.message || null }, null, 2));
  if (failure) process.exitCode = 1;
}
