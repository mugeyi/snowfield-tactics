// Freeze the C experiment before any C match is run. The generated manifest is
// checked by the runner via the adjacent SHA-256 file.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAGE = path.resolve(HERE, '..');
const manifestDir = path.join(STAGE, 'manifest');
const preflightFile = path.join(manifestDir, 'preflight.json');
const preflight = JSON.parse(fs.readFileSync(preflightFile, 'utf8'));
if (!preflight.passed) throw new Error('preflight did not pass');
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const experimentId = 'C-small-trusted-baseline-20261214';
const blocks = [
  {
    block: 'C1', title: '精确60秒标准阵容', seeds: Array.from({ length: 10 }, (_, i) => 992100 + i),
    mode: 'cutoff', maxTicks: 1800, safetyTicks: null, rosterName: 'standard',
    purpose: '精确60秒强度基线；每种子红蓝互换；两个固定对手。',
  },
  {
    block: 'C2', title: '原生规则标准阵容', seeds: Array.from({ length: 5 }, (_, i) => 992100 + i),
    mode: 'native', maxTicks: null, safetyTicks: 9000, rosterName: 'standard',
    purpose: '运行至引擎自身正常结束；与C1前5种子同对手同边配对。',
  },
  {
    block: 'C3', title: '精确60秒小型阵容', seeds: Array.from({ length: 5 }, (_, i) => 992100 + i),
    mode: 'cutoff', maxTicks: 1800, safetyTicks: null, rosterName: 'small',
    purpose: '小型阵容60秒；与C1前5种子同对手同边配对。',
  },
];
const opponents = [
  { key: 'minimax-2.0.0', version: '2.0.0', file: 'agent-kit/strategies/minimax-v2-agent-2.0.0.mjs', label: 'MiniMax 2.0.0' },
  { key: 'muse-0.7.1', version: '0.7.1', file: 'agent-kit/strategies/muse-v2-agent-0.7.1.mjs', label: 'Muse 0.7.1' },
];
const apexFile = 'agent-kit/strategies/chatgpt-apex-4.0.0.mjs';
const candidateSides = ['player', 'enemy'];
const cases = [];
let order = 1;
for (const block of blocks) {
  const roster = preflight.rosterSpecs[block.rosterName];
  for (const opponent of opponents) {
    for (const seed of block.seeds) {
      for (const candidateSide of candidateSides) {
        const playerFile = candidateSide === 'player' ? apexFile : opponent.file;
        const enemyFile = candidateSide === 'enemy' ? apexFile : opponent.file;
        cases.push({
          order,
          caseId: `${block.block}-${opponent.key}-${seed}-${candidateSide}`,
          block: block.block,
          opponentKey: opponent.key,
          opponentLabel: opponent.label,
          opponentFile: opponent.file,
          candidateFile: apexFile,
          candidateSide,
          seed,
          mode: block.mode,
          maxTicks: block.maxTicks,
          safetyTicks: block.safetyTicks,
          rosterName: block.rosterName,
          roster: roster.counts,
          enemyRoster: roster.counts,
          formations: preflight.formations,
          enemyFormations: preflight.formations,
          playerFile,
          enemyFile,
          pairingKey: `${opponent.key}|${seed}|${candidateSide}`,
        });
        order++;
      }
    }
  }
}
const byKey = new Map();
for (const c of cases) {
  if (c.block === 'C1') byKey.set(c.pairingKey, c.caseId);
}
for (const c of cases) {
  if (c.block !== 'C1') c.pairedC1CaseId = byKey.get(c.pairingKey) || null;
  else c.pairedC1CaseId = c.caseId;
}
const expectedCounts = { C1: 40, C2: 20, C3: 20 };
const counts = Object.fromEntries(Object.keys(expectedCounts).map((b) => [b, cases.filter((c) => c.block === b).length]));
if (JSON.stringify(counts) !== JSON.stringify(expectedCounts)) throw new Error('unexpected case counts');
if (cases.length !== 80) throw new Error('total cases must be 80');
if (new Set(cases.map((c) => c.caseId)).size !== 80) throw new Error('duplicate caseId');
if (new Set(cases.map((c) => c.pairingKey)).size !== 40) throw new Error('pairing key uniqueness wrong');
for (const c of cases) {
  if (c.block !== 'C1' && !c.pairedC1CaseId) throw new Error('missing C1 pair for ' + c.caseId);
}
for (const b of ['C2', 'C3']) {
  const blockCases = cases.filter((c) => c.block === b);
  const keys = [...new Set(blockCases.map((c) => c.pairingKey))];
  if (keys.length !== 20) throw new Error(`${b} should have 20 distinct pairing keys`);
  if (!keys.every((key) => byKey.has(key))) throw new Error(`${b} pairs missing from C1`);
}

const manifest = {
  manifestVersion: 'snowfield-c-small-baseline-manifest/1',
  experimentId,
  createdAt: new Date().toISOString(),
  status: 'LOCKED_BEFORE_FIRST_C_MATCH',
  preflight: { file: 'manifest/preflight.json', sha256: sha256(preflightFile), passed: preflight.passed },
  frozenInputs: {
    repo: 'repo',
    branch: preflight.git.branch,
    head: preflight.git.head,
    main: preflight.git.main,
    evaluator: preflight.frozen.evaluator,
    rules: preflight.frozen.rules,
    strategies: preflight.frozen.strategies,
    unitStats: preflight.unitStats,
    typeOrder: preflight.typeOrder,
    formations: preflight.formations,
    rosters: preflight.rosterSpecs,
  },
  experimentMatrix: {
    blocks: blocks.map((b) => ({
      block: b.block, title: b.title, seeds: b.seeds, opponents: opponents.map((o) => o.key),
      mode: b.mode, maxTicks: b.maxTicks, safetyTicks: b.safetyTicks,
      rosterName: b.rosterName, cases: counts[b.block], bothSides: true, purpose: b.purpose,
    })),
    opponents,
    candidate: { key: 'apex-4.0.0', file: apexFile },
  },
  counts,
  totalCases: 80,
  seedHistory: preflight.seedHistory,
  pairing: {
    keyFields: ['opponentKey', 'seed', 'candidateSide'],
    C2WithC1: 'first 5 seeds of C1 (992100–992104) per opponent and side',
    C3WithC1: 'first 5 seeds of C1 (992100–992104) per opponent and side',
    C3WithC2: 'not a formal interaction block; same seeds but different roster; report by triple if useful',
    note: '80 matches are not 80 independent samples; seeds/sides/opponents are clustered and paired.',
  },
  formalMeasurement: {
    launch: 'runMatch from frozen repo/agent-kit/sim/evaluator.mjs (snowfield-tick-exact v1.0.0)',
    onTickMutation: 'FORBIDDEN for formal measurement. The C runner only attaches a read-only diagnostic probe: it reads game state and never writes game.',
    resultStorage: 'each case returned by runMatch is written verbatim as one JSON object per line: results/C1.jsonl, C2.jsonl, C3.jsonl; no extracted-only substitution.',
    diagnosticStorage: 'additional read-only snapshots are stored separately under diagnostics/; they are not part of the formal evaluator result.',
    stopOnAnomaly: 'runner writes result, records validation anomaly, stops that block and later blocks until inspected.',
  },
  analysisConventions: {
    primaryOutcome: 'result.outcome.winner (existing evaluator primary; engineResult and evaluatorResult kept separately). A conflict is reported separately and is not silently unified.',
    score: '(wins + 0.5 * draws) / eligible matches; abnormal/incomplete matches excluded and reported.',
    rawHp: 'finalState.hpRaw = raw FP sum of living non-commander units; display-rounded HP is not used for adjudication or advantage.',
    remainingHpFraction: 'finalState.hpRaw[side] / that roster initial non-commander HP (standard 5567, small 2230).',
    standardizedHpAdvantage: '(Apex raw HP - opponent raw HP) / single-side initial non-commander HP.',
    sideSplit: 'report candidateSide=player and candidateSide=enemy separately; never treat both sides of a seed as independent.',
    endCause: 'primary categories from outcome.endReason: commander-dead (including both), army-wiped, hp-threshold. For native C2, hp-threshold with termination.source=engine is the engine time rule. Raw engineResult cause is reported separately.',
    C2After60s: 'for C2 matches still in battle at tick 1800, compare read-only tick-1800 standardized advantage to final; only those matches have an after-60s change.',
    C2NoEffectiveDamage: 'read-only timeline sampled at 30-tick intervals (1 s). Effective damage = decrease in total living non-commander raw HP or commander raw HP between consecutive samples. Long no-effective-damage interval is flagged at >=30 s; first/last damage times and largest gap reported. This is a descriptive screen, not causal diagnosis.',
    perTypeContribution: 'available proxy: final living count and raw HP by type, HP loss by type (initial HP minus final living HP), survival fraction, and ranged ammo spent; this measures survival/attrition, not attribution of damage dealt. Direct per-type damage attribution is not exposed by the frozen evaluator and must be registered as unresolved.',
    pairing: 'preserve opponent + seed + candidateSide keys for C1/C2/C3 comparisons; report paired differences and paired changes, not independent-group claims.',
  },
  probeDefinitions: {
    C1: 'read-only final per-type snapshot; no state-changing onTick',
    C2: 'read-only compact HP/commander timeline every 30 ticks (1 s) and final; per-type final snapshot; no state-changing onTick',
    C3: 'read-only final per-type snapshot; no state-changing onTick',
  },
  cases,
};
const manifestFile = path.join(manifestDir, 'experiment-manifest.json');
fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
const hash = sha256(manifestFile);
fs.writeFileSync(path.join(manifestDir, 'experiment-manifest.sha256'), `${hash}  experiment-manifest.json\n`);
console.log(JSON.stringify({
  manifest: 'manifest/experiment-manifest.json', sha256: hash, totalCases: 80, counts,
  first: cases[0], last: cases[cases.length - 1],
}, null, 2));
