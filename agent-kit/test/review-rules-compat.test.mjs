// Compatibility-focused tests for the D2.2 web battle-record guard.
// The pure browser helper is a CommonJS-compatible UMD module, so the same
// file used by docs/index.html is required directly here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { RULES_VERSION, ENGINE_VERSION, RULES_BASELINE_TAG } from '../sim/evaluator.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const api = require(path.join(REPO, 'docs', 'assets', 'review-rules-compat.js'));
const html = fs.readFileSync(path.join(REPO, 'docs', 'index.html'), 'utf8');

test('war-record rules identity matches the D2.2 evaluator rules identity', () => {
  assert.deepEqual(api.CURRENT_IDENTITY, {
    id: 'snowfield-tactics-headless',
    version: RULES_VERSION,
    engineVersion: ENGINE_VERSION,
    baselineTag: RULES_BASELINE_TAG,
  });
  assert.equal(api.CURRENT_IDENTITY.version, 'd2.2-m02');
  assert.equal(api.CURRENT_IDENTITY.engineVersion, 'd2.2');
  assert.equal(api.CURRENT_IDENTITY.baselineTag, 'stable-2026-12-15-d2.1');
  assert.ok(Object.isFrozen(api.CURRENT_IDENTITY));
  assert.ok(Object.isFrozen(api));
  const copy = api.currentIdentity();
  assert.deepEqual(copy, api.CURRENT_IDENTITY);
  assert.notEqual(copy, api.CURRENT_IDENTITY);
});

test('war-record identity classifier distinguishes current, unknown and incompatible', () => {
  const current = api.currentIdentity();
  assert.deepEqual(api.classify(current), { status: 'current', compatible: true });
  assert.deepEqual(api.classifyRecord({ rulesIdentity: current }), { status: 'current', compatible: true });

  for (const identity of [undefined, null, {}, [], { id: 'snowfield-tactics-headless' }, { id: '', version: 'd2.1-m01' }, { id: 'snowfield-tactics-headless', version: '' }]) {
    assert.deepEqual(api.classify(identity), { status: 'unknown', compatible: false }, JSON.stringify(identity));
  }
  for (const key of ['id', 'version', 'engineVersion', 'baselineTag']) {
    const bad = { ...current, [key]: 'not-' + key };
    assert.deepEqual(api.classify(bad), { status: 'incompatible', compatible: false }, key);
  }
  // id/version present but no engine/baseline fields is an incomplete identity,
  // not something to silently treat as current.
  assert.deepEqual(api.classify({ id: current.id, version: current.version }), { status: 'incompatible', compatible: false });
  // D2.1 records remain their own historical identity and are never upgraded
  // or rewritten into D2.2. Deterministic replay of them is blocked.
  const d21 = { id: 'snowfield-tactics-headless', version: 'd2.1-m01', engineVersion: 'd2.1', baselineTag: 'stable-2026-12-15-b-c-d1' };
  assert.deepEqual(api.classifyRecord({ rulesIdentity: d21, outcome: 'victory', ledger: { kept: true } }), { status: 'incompatible', compatible: false });

  const legacy = { id: 'legacy-record', schemaVersion: 'snowfield-review/1.0', result: { hp: 123 }, hpSeries: [1, 2, 3], ledger: { damage: 42 } };
  const before = JSON.stringify(legacy);
  assert.deepEqual(api.classifyRecord(legacy), { status: 'unknown', compatible: false });
  assert.equal(JSON.stringify(legacy), before, 'classification never mutates legacy records');
  assert.deepEqual(api.classifyRecord({ rulesIdentity: null }), { status: 'unknown', compatible: false });
  assert.deepEqual(api.classifyRecord(null), { status: 'unknown', compatible: false });
});

test('web review code stamps new records/exports and blocks replay for unknown/incompatible identity', () => {
  // The page wiring is intentionally checked here without a browser DOM; a
  // browser smoke test separately exercises the rendered UI in Chrome.
  assert.match(html, /<script src="assets\/review-rules-compat\.js"><\/script>/);
  assert.ok(html.includes('rulesIdentity:reviewRulesCurrentIdentity(),'));
  assert.ok(html.includes('rulesIdentity:record&&record.rulesIdentity?reviewClone(record.rulesIdentity):null,'));
  assert.ok(html.includes('rulesIdentity:"本战录的战斗规则身份'));
  assert.ok(html.includes('规则身份未知：这是一条未记录战斗规则版本的旧战录。'));
  assert.ok(html.includes('var versionTag=(identity.engineVersion||"").replace(/^d/i,"");'));
  assert.ok(!html.includes('当前 D2.1 规则'), 'current-rule warnings must not hard-code D2.1 after D2.2');
  assert.ok(html.includes('var rulesState=reviewRulesCompatibility(record);'));
  assert.ok(html.includes('if(!rulesState.compatible){'));
  assert.ok(html.includes('rulesState.compatible?"":" disabled"'));
  // Legacy records stay loadable by schema alone: no new required rules field.
  assert.ok(html.includes('record&&record.id&&record.schemaVersion===REVIEW_SCHEMA_VERSION'));
});
