// D2.1: the user-facing docs/index.html contains the current inline engine.
// These checks ensure the three charge-cooldown rule functions stayed
// byte-identical (after line-ending normalization) to the headless engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const headless = fs.readFileSync(path.join(REPO, 'agent-kit', 'sim', 'game.js'), 'utf8').replace(/\r\n/g, '\n');
const web = fs.readFileSync(path.join(REPO, 'docs', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const functionText = (text, name) => {
  const match = text.match(new RegExp(`function ${name}\\([^\\n]*\\)\\{[\\s\\S]*?\\n\\}`, 'm'));
  assert.ok(match, `missing function ${name}`);
  return match[0];
};

test('D2.1 web and headless charge state machine functions are identical', () => {
  for (const name of ['advanceChargeState', 'completeChargeImpact', 'updateUnitCombat']) {
    assert.equal(functionText(web, name), functionText(headless, name), name);
  }
});

test('D2.1 both rule copies have exactly one cooldown decrement and no legacy duplicate line', () => {
  for (const [label, text] of [['headless', headless], ['web', web]]) {
    assert.equal((text.match(/unit\.chargeCooldown=Math\.max\(0,unit\.chargeCooldown-dt\);/g) || []).length, 1, `${label} single decrement`);
    assert.equal((text.match(/unit\.chargeCooldown<1e-9\)unit\.chargeCooldown=0;/g) || []).length, 1, `${label} float-boundary snap`);
    assert.equal((text.match(/unit\.chargeCooldown=Math\.max\(0,\(unit\.chargeCooldown\|\|0\)-dt\);/g) || []).length, 0, `${label} no updateUnitCombat decrement`);
    assert.equal((text.match(/unit\.chargeCooldown=5\.5;/g) || []).length, 1, `${label} one impact assignment`);
  }
});
