import fs from 'node:fs';
const root='D:/workspace/_snowfield_review_20261214/evidence/runs/';
function csv(rows){ return rows.map(r=>r.map(v=>{ const s=String(v??''); return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s; }).join(',')).join('\n')+'\n'; }
// RERUN-01
{
 const lines=fs.readFileSync(root+'RERUN-01-apex60/matches.jsonl','utf8').trim().split('\n').map(JSON.parse);
 const header=['match_seq','opponent_key','seed','candidate_side','winner_abs','candidate_result','end_reason','actual_tick','actual_elapsed_s','hp_player','hp_enemy','candidate_hp_diff','candidate_rejected_batches','candidate_errors','opponent_rejected_batches','opponent_errors'];
 const rows=[header,...lines.map(m=>[m.match_seq,m.opponent_key,m.seed,m.candidate_side,m.winner_abs,m.candidate_result,m.end_reason,m.actual_tick,m.actual_elapsed_s,m.non_commander_hp.player,m.non_commander_hp.enemy,m.candidate_hp_diff,m.candidate_runtime.rejectedBatches,m.candidate_runtime.errors,m.opponent_runtime.rejectedBatches,m.opponent_runtime.errors])];
 fs.writeFileSync(root+'RERUN-01-apex60/matches.csv',csv(rows));
 const md=['| # | 对手 | 种子 | Apex 边 | 结果 | 结束原因 | tick | 实测时长(s) | 蓝生命 | 红生命 | Apex−对手生命 | Apex拒/错 | 对手拒/错 |','|---:|---|---:|---|---|---|---:|---:|---:|---:|---:|---|---|'];
 for(const m of lines) md.push(`| ${m.match_seq} | ${m.opponent_key} | ${m.seed} | ${m.candidate_side} | ${m.candidate_result} | ${m.end_reason} | ${m.actual_tick} | ${m.actual_elapsed_s} | ${m.non_commander_hp.player} | ${m.non_commander_hp.enemy} | ${m.candidate_hp_diff} | ${m.candidate_runtime.rejectedBatches}/${m.candidate_runtime.errors} | ${m.opponent_runtime.rejectedBatches}/${m.opponent_runtime.errors} |`);
 fs.writeFileSync(root+'RERUN-01-apex60/matches.md',md.join('\n')+'\n');
}
// RERUN-02
{
 const lines=fs.readFileSync(root+'RERUN-02-timing/iterations.jsonl','utf8').trim().split('\n').map(JSON.parse);
 const header=['iteration','actual_tick','actual_elapsed_s','simulation_accumulator_after_match','hp_player','hp_enemy','hp_enemy_minus_player','winner_abs','end_reason','Apex_decisions','Muse_decisions'];
 const rows=[header,...lines.map(m=>[m.iteration,m.actual_tick,m.actual_elapsed_s,m.simulation_accumulator_after_match,m.hp_player,m.hp_enemy,m.hp_enemy_minus_player,m.winner_abs,m.end_reason,m.runtime_enemy?.decisions,m.runtime_player?.decisions])];
 fs.writeFileSync(root+'RERUN-02-timing/iterations.csv',csv(rows));
}
// RERUN-03
{
 const lines=fs.readFileSync(root+'RERUN-03-exact-tick/combinations.jsonl','utf8').trim().split('\n').map(JSON.parse);
 const header=['trajectory_id','opponent','candidate_side','cutoff_seconds','cutoff_ticks','winner_candidate_perspective','phase_after_stop','stopped_by','ticks_executed','early_engine_end_tick','elapsed_s_after_stop','hp_player','hp_enemy','hp_diff_player_minus_enemy','early_end_before_cutoff'];
 const rows=[header,...lines.map(m=>[m.trajectory_id,m.opponent,m.candidate_side,m.cutoff_seconds,m.cutoff_ticks,m.winner_candidate_perspective,m.phase_after_stop,m.stopped_by,m.ticks_executed,m.early_engine_end_tick,m.elapsed_s_after_stop,m.hp.player,m.hp.enemy,m.hp_diff_player_minus_enemy,m.stopped_by==='early_engine_end'])];
 fs.writeFileSync(root+'RERUN-03-exact-tick/combinations.csv',csv(rows));
 const md=['| 对手 | Apex边 | 截止(s) | tick执行 | 结束方式 | tick | 用时(s) | 蓝生命 | 红生命 | 蓝−红 | Apex结果 |','|---|---|---:|---:|---|---:|---:|---:|---:|---:|---|'];
 for(const m of lines) md.push(`| ${m.opponent} | ${m.candidate_side} | ${m.cutoff_seconds} | ${m.cutoff_ticks} | ${m.stopped_by} | ${m.ticks_executed} | ${m.elapsed_s_after_stop} | ${m.hp.player} | ${m.hp.enemy} | ${m.hp_diff_player_minus_enemy} | ${m.winner_candidate_perspective} |`);
 fs.writeFileSync(root+'RERUN-03-exact-tick/combinations.md',md.join('\n')+'\n');
}
console.log('tables written');
