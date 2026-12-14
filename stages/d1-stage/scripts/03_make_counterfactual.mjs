// Creates a TEMPORARY, non-submission counterfactual copy of Apex 4.0.0.
// Single generic probe: once Apex has no surviving ranged ammunition and its
// remaining non-commander HP is >1.5x the opponents', order all surviving
// non-commander units to charge instead of holding the defensive posts.
// We emit the unit_order directly, bypassing the strategy's snapshot-cached
// order() helper (attempt 1 used that helper and it alternated charge/defence
// every 36 ticks; archived separately as attempt1).
// This is NOT an engine change, NOT an official strategy, and NOT tuned.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const D1 = path.resolve(HERE, '..');
const REVIEW = path.resolve(D1, '..');
const original = path.join(REVIEW, 'repo', 'agent-kit', 'strategies', 'chatgpt-apex-4.0.0.mjs');
const target = path.join(D1, 'counterfactual', 'apex-4.0.0-d1-mindry-push.mjs');
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
let src = fs.readFileSync(original, 'utf8');
const replacements = [
  [/id: "chatgpt-apex-agent-v40"/, 'id: "d1-counterfactual-apex-mindry-push"'],
  [/name: "ChatGPT Apex"/, 'name: "D1 counterfactual — NOT a contender"'],
  [/version: "4\.0\.0"/, 'version: "4.0.0-d1-counterfactual"'],
  [/description: "纵深设防，横移避箭，近域反冲，射程内优先压制敌弓。"/,
    'description: "TEMPORARY D1 counterfactual only: + mindry + ahead -> all-unit charge. NOT a strategy submission."'],
];
for (const [from, to] of replacements) {
  if (!from.test(src)) throw new Error('meta replacement failed: ' + from);
  src = src.replace(from, to);
}
const probe = [
  '',
  '  // D1 TEMPORARY COUNTERFACTUAL ONLY (not for league / not a proposed strategy).',
  '  // Single "no-ammo + ahead -> push" probe applied uniformly to all cases.',
  '  // Emit directly (not via the snapshot-cached order() helper) so the push',
  '  // command is sent every decision while the condition holds. It adds no',
  '  // new targeting, positioning, or tuning parameters.',
  '  const allOwn = [...own.spear, ...own.sword, ...own.archer, ...own.lancer, ...own.horsearcher];',
  '  const ownHp = allOwn.reduce((sum, u) => sum + (Number(u.hp) || 0), 0);',
  '  const enemyHp = enemy.reduce((sum, u) => sum + (Number(u.hp) || 0), 0);',
  '  const anyOwnAmmo = [...own.archer, ...own.horsearcher].some(u => Number(u.ammo) > 0);',
  '  if (allOwn.length && enemyHp > 0 && !anyOwnAmmo && ownHp > enemyHp * 1.5) {',
  '    const limit = Math.max(1, Math.min(500, capabilities?.maxUnitsPerCommand || 500));',
  '    for (let i = 0; i < allOwn.length && commands.length < 40; i += limit) {',
  '      emit({ type: "unit_order", unitIds: allOwn.slice(i, i + limit).map(u => u.id), action: "charge" });',
  '    }',
  '  }',
  '',
].join('\n');
const marker = '  return result;';
const at = src.lastIndexOf(marker);
if (at < 0) throw new Error('return marker not found');
src = src.slice(0, at) + probe + src.slice(at);
fs.writeFileSync(target, src);
const manifest = {
  manifestVersion: 'snowfield-d1-counterfactual/1',
  experimentId: 'D1-counterfactual-mindry-push-20261215',
  createdAt: new Date().toISOString(),
  status: 'TEMPORARY, NON-SUBMISSION COUNTERFACTUAL — never a new competitor strategy; not included in official results or strength rankings',
  purpose: 'Test whether a generic active-push instruction after all own ranged ammunition is gone, with a numeric advantage, can resolve the three frozen tails; and verify the control normal wipe.',
  originalApex: 'repo/agent-kit/strategies/chatgpt-apex-4.0.0.mjs',
  originalApexSha256: sha(original),
  copy: 'd1-stage/counterfactual/apex-4.0.0-d1-mindry-push.mjs',
  copySha256: sha(target),
  rule: 'After Apex builds its normal defensive commands, if all surviving own archer+horsearcher units have ammo<=0, own non-commander HP > 1.5 * enemy non-commander HP, and enemyHp>0, directly emit unit_order charge for every surviving own non-commander unit. The appended order overrides Apex defensive orders for this decision (last accepted order wins) and is re-emitted every decision while the trigger holds. No other strategy or engine code changed.',
  changes: ['meta id/name/version/description', 'one appended direct charge unit_order condition as above (attempt 2; attempt 1 used the cached order helper and was discarded)'],
  notChanged: ['engine', 'evaluator', 'MiniMax 2.0.0', 'Muse 0.7.1', 'original Apex file in repo'],
  cases: [
    { counterfactualId: 'D1-cf-001', fromDiagnostic: 'D1-diag-001', originalCaseId: 'C2-minimax-2.0.0-992101-enemy', role: 'tail' },
    { counterfactualId: 'D1-cf-002', fromDiagnostic: 'D1-diag-002', originalCaseId: 'C2-minimax-2.0.0-992103-player', role: 'tail' },
    { counterfactualId: 'D1-cf-003', fromDiagnostic: 'D1-diag-003', originalCaseId: 'C2-muse-0.7.1-992103-player', role: 'tail' },
    { counterfactualId: 'D1-cf-004', fromDiagnostic: 'D1-diag-004', originalCaseId: 'C2-minimax-2.0.0-992100-player', role: 'control-normal-army-wipe' },
  ],
};
fs.writeFileSync(path.join(D1, 'counterfactual', 'counterfactual-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ target, copySha256: manifest.copySha256, manifest: 'd1-stage/counterfactual/counterfactual-manifest.json', lines: src.split(/\r?\n/).length }, null, 2));
