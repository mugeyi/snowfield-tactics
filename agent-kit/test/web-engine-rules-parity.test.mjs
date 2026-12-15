// D2.1 charge-cooldown and D2.2 terminal-rule parity for the user-facing
// docs/index.html inline engine vs the headless engine.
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

test('D2.2 web and headless checkBattleEnd functions are identical', () => {
  assert.equal(functionText(web, 'checkBattleEnd'), functionText(headless, 'checkBattleEnd'));
});

test('D2.2 both terminal functions add the neutral mutual-wipe draw before single-army outcomes', () => {
  const branch = 'else if(enemyAlive===0&&playerAlive===0)endBattle("draw","两军士卒尽没，双方主帅各自收兵，此战不分胜负。");';
  for (const [label, text] of [['headless', headless], ['web', web]]) {
    const fn = functionText(text, 'checkBattleEnd');
    assert.equal((fn.match(/enemyAlive===0&&playerAlive===0/g) || []).length, 1, `${label} single combined branch`);
    const combined = fn.indexOf(branch);
    const enemyWin = fn.indexOf('else if(enemyAlive===0)endBattle("victory"');
    const playerLoss = fn.indexOf('else if(playerAlive===0)endBattle("defeat"');
    const bothCommanders = fn.indexOf('if(playerCommander.dead&&enemyCommander.dead)');
    const onlyPlayerCommander = fn.indexOf('else if(playerCommander.dead)');
    const onlyEnemyCommander = fn.indexOf('else if(enemyCommander.dead)');
    assert.ok(combined > 0, `${label} combined branch present verbatim`);
    assert.ok(bothCommanders >= 0 && bothCommanders < onlyPlayerCommander && onlyPlayerCommander < onlyEnemyCommander && onlyEnemyCommander < combined && combined < enemyWin && enemyWin < playerLoss, `${label} terminal priority order`);
  }
});

test('D2.2 English translation dictionary covers the mutual-wipe terminal reason verbatim', () => {
  const zh = '两军士卒尽没，双方主帅各自收兵，此战不分胜负。';
  const en = 'Both armies are wiped out. Both Commanders withdraw, and the battle ends in a draw.';
  assert.ok(web.includes(`"${zh}":"${en}",`));
  assert.equal(functionText(web, 'checkBattleEnd').includes(`endBattle("draw","${zh}")`), true);
});
