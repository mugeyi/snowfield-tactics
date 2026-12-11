import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  summarizeSynergyTrace,
  SYNERGY_DEFINITIONS,
  validateSynergyTrace
} from "./synergy-trace.js";

function csv(rows) {
  if (rows.length === 0) return "\n";
  const keys = Object.keys(rows[0]);
  return `${[
    keys.join(","),
    ...rows.map((row) =>
      keys.map((key) => JSON.stringify(row[key] ?? "")).join(",")
    )
  ].join("\n")}\n`;
}

export function reconstructSynergyTrace(events, {
  matchId,
  agentId = null,
  controlledSide = null,
  interactionWindowSeconds = 3,
  outcomeWindowSeconds = 2
} = {}) {
  const trace = {
    version: "snowfield-synergy-trace-v1",
    matchId: matchId || events[0]?.matchId || null,
    agentId: agentId || events[0]?.agentId || null,
    controlledSide,
    interactionWindowSeconds,
    outcomeWindowSeconds,
    events,
    combatAttacks: [],
    chargeStarts: [],
    unitDeaths: [],
    opportunities: [],
    interactions: []
  };
  const opportunities = new Map();
  for (const event of events) {
    if (event.eventType === "combat_attack") {
      trace.combatAttacks.push(event.data);
    } else if (event.eventType === "charge_started") {
      trace.chargeStarts.push(event.data);
    } else if (event.eventType === "unit_death") {
      trace.unitDeaths.push(event.data);
    } else if (event.eventType === "synergy_opportunity_start") {
      const opportunity = { ...event.data };
      trace.opportunities.push(opportunity);
      opportunities.set(opportunity.synergyEventId, opportunity);
    } else if (event.eventType === "synergy_opportunity_end") {
      const opportunity = opportunities.get(event.data.synergyEventId);
      if (opportunity) {
        opportunity.endTime = event.data.endTime;
        opportunity.eventOutcome = event.data.eventOutcome;
      }
    } else if (event.eventType === "synergy_interaction") {
      trace.interactions.push(event.data);
    }
  }
  trace.summary = summarizeSynergyTrace(trace);
  trace.integrity = validateSynergyTrace(trace);
  return trace;
}

export async function readSynergyTraceArtifacts(directory) {
  const synergyDirectory = join(directory, "synergy-traces");
  const files = (await readdir(synergyDirectory))
    .filter((file) => file.endsWith(".synergy-events.jsonl"))
    .sort();
  const records = [];
  for (const file of files) {
    const events = (await readFile(
      join(synergyDirectory, file),
      "utf8"
    )).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const matchId = file.replace(".synergy-events.jsonl", "");
    let stored = null;
    try {
      stored = JSON.parse(await readFile(
        join(synergyDirectory, `${matchId}.synergy-summary.json`),
        "utf8"
      ));
    } catch {
      // Raw events are sufficient to rebuild the trace.
    }
    const trace = reconstructSynergyTrace(events, {
      matchId,
      agentId: stored?.agentId || null,
      controlledSide: stored?.controlledSide || null,
      interactionWindowSeconds: stored?.interactionWindowSeconds || 3,
      outcomeWindowSeconds: stored?.outcomeWindowSeconds || 2
    });
    records.push({ trace, stored });
  }
  return records;
}

function emptyTypeAggregate(definition) {
  return {
    synergyType: definition.id,
    label: definition.label,
    opportunityCount: 0,
    interactionCount: 0,
    effectiveOutcomeCount: 0,
    ineffectiveOutcomeCount: 0,
    unknownOutcomeCount: 0,
    participatingUnitCount: 0,
    participatingSquadCount: 0,
    targetCount: 0,
    totalInteractionDurationSeconds: 0,
    averageDurationSeconds: 0,
    directDamage: 0,
    rangedDamage: 0,
    chargeDamage: 0,
    attackCount: 0,
    hitCount: 0,
    blockedCount: 0,
    targetKills: 0,
    participantLosses: 0
  };
}

function markdown(analysis) {
  const rows = Object.values(analysis.byType).map((entry) =>
    `| ${entry.synergyType} | ${entry.opportunityCount} | ${entry.interactionCount} | ${entry.effectiveOutcomeCount} | ${entry.directDamage} | ${entry.targetKills} |`
  );
  return [
    "# Snowfield V0.6.0 M4 Synergy Analysis",
    "",
    "Generated from raw `synergy-events.jsonl` records.",
    "",
    `- Matches: ${analysis.matchCount}`,
    `- Combat attacks: ${analysis.combatAttackCount}`,
    `- Opportunities: ${analysis.opportunityCount}`,
    `- Interactions: ${analysis.interactionCount}`,
    `- Effective outcomes: ${analysis.effectiveOutcomeCount}`,
    "",
    "| Type | Opportunities | Interactions | Effective outcomes | Direct damage | Kills |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...rows,
    "",
    "An interaction requires different unit types to attack the same enemy target",
    "within the type-specific window. Spatial coexistence alone is only an opportunity.",
    ""
  ].join("\n");
}

export async function analyzeSynergyDirectory(directory) {
  const records = await readSynergyTraceArtifacts(directory);
  const byType = Object.fromEntries(SYNERGY_DEFINITIONS.map((definition) => [
    definition.id,
    emptyTypeAggregate(definition)
  ]));
  const eventRows = [];
  const opportunityRows = [];
  for (const { trace } of records) {
    for (const [type, entry] of Object.entries(trace.summary.byType)) {
      const target = byType[type];
      target.opportunityCount += entry.opportunityCount;
      target.interactionCount += entry.interactionCount;
      target.effectiveOutcomeCount += entry.effectiveOutcomeCount;
      target.ineffectiveOutcomeCount += entry.ineffectiveOutcomeCount;
      target.unknownOutcomeCount += entry.unknownOutcomeCount;
      target.participatingUnitCount += entry.participatingUnitCount;
      target.participatingSquadCount += entry.participatingSquadCount;
      target.targetCount += entry.targetCount;
      target.totalInteractionDurationSeconds += entry.totalInteractionDurationSeconds;
      target.averageDurationSeconds += entry.averageDurationSeconds;
      target.directDamage += entry.directDamage;
      target.rangedDamage += entry.rangedDamage;
      target.chargeDamage += entry.chargeDamage;
      target.attackCount += entry.attackCount;
      target.hitCount += entry.hitCount;
      target.blockedCount += entry.blockedCount;
      target.targetKills += entry.targetKills;
      target.participantLosses += entry.participantLosses;
    }
    for (const interaction of trace.interactions) {
      eventRows.push({
        matchId: trace.matchId,
        synergyEventId: interaction.synergyEventId,
        synergyType: interaction.synergyType,
        opportunityId: interaction.opportunityId,
        startTime: interaction.startTime,
        endTime: interaction.endTime,
        durationSeconds: interaction.durationSeconds,
        participatingUnitIds: interaction.participatingUnitIds.join("|"),
        participatingUnitTypes: interaction.participatingUnitTypes.join("|"),
        participatingSquadIds: interaction.participatingSquadIds.join("|"),
        primaryTargetId: interaction.primaryTargetId,
        primaryTargetType: interaction.primaryTargetType,
        eventOutcome: interaction.eventOutcome,
        directDamage: interaction.directDamage,
        rangedDamage: interaction.rangedDamage,
        chargeDamage: interaction.chargeDamage,
        hitCount: interaction.hitCount,
        blockedCount: interaction.blockedCount,
        targetKills: interaction.targetKills,
        participantLosses: interaction.participantLosses,
        commandIds: interaction.evidence.commandIds.join("|"),
        movementTaskIds: interaction.evidence.movementTaskIds.join("|"),
        attackEventIds: interaction.attackEventIds.join("|"),
        confidence: interaction.confidence
      });
    }
    for (const opportunity of trace.opportunities) {
      opportunityRows.push({
        matchId: trace.matchId,
        synergyEventId: opportunity.synergyEventId,
        synergyType: opportunity.synergyType,
        startTime: opportunity.startTime,
        endTime: opportunity.endTime,
        eventOutcome: opportunity.eventOutcome,
        participatingUnitIds: opportunity.participatingUnitIds.join("|"),
        participatingUnitTypes: opportunity.participatingUnitTypes.join("|"),
        primaryTargetId: opportunity.primaryTargetId,
        primaryTargetType: opportunity.primaryTargetType,
        confidence: opportunity.confidence
      });
    }
  }
  for (const entry of Object.values(byType)) {
    entry.averageDurationSeconds = entry.interactionCount > 0
      ? Number((
          entry.totalInteractionDurationSeconds / entry.interactionCount
        ).toFixed(3))
      : 0;
    entry.directDamage = Number(entry.directDamage.toFixed(3));
    entry.rangedDamage = Number(entry.rangedDamage.toFixed(3));
    entry.chargeDamage = Number(entry.chargeDamage.toFixed(3));
    entry.interactionsPerOpportunity = entry.opportunityCount > 0
      ? Number((entry.interactionCount / entry.opportunityCount).toFixed(4))
      : null;
  }
  const matchCount = records.length;
  const summary = {
    version: "snowfield-synergy-analysis-v1",
    generatedAt: new Date().toISOString(),
    matchCount,
    combatAttackCount: records.reduce((sum, record) =>
      sum + record.trace.combatAttacks.length, 0
    ),
    chargeStartCount: records.reduce((sum, record) =>
      sum + record.trace.chargeStarts.length, 0
    ),
    unitDeathCount: records.reduce((sum, record) =>
      sum + record.trace.unitDeaths.length, 0
    ),
    opportunityCount: records.reduce((sum, record) =>
      sum + record.trace.opportunities.length, 0
    ),
    interactionCount: records.reduce((sum, record) =>
      sum + record.trace.interactions.length, 0
    ),
    effectiveOutcomeCount: records.reduce((sum, record) =>
      sum + record.trace.interactions.filter((interaction) =>
        interaction.effectiveOutcome
      ).length, 0
    ),
    byType,
    matches: records.map((record) => record.trace.summary),
    caveat: "Interactions are same-target attack associations; they do not prove causal benefit."
  };
  return { summary, eventRows, opportunityRows, records };
}

export async function writeSynergyAnalysis(directory) {
  const analysis = await analyzeSynergyDirectory(directory);
  await writeFile(
    join(directory, "v0.6.0-synergy-summary.json"),
    `${JSON.stringify(analysis.summary, null, 2)}\n`,
    "utf8"
  );
  await writeFile(
    join(directory, "v0.6.0-synergy-events.csv"),
    csv(analysis.eventRows),
    "utf8"
  );
  await writeFile(
    join(directory, "v0.6.0-synergy-opportunities.csv"),
    csv(analysis.opportunityRows),
    "utf8"
  );
  await writeFile(
    join(directory, "v0.6.0-synergy-analysis.md"),
    markdown(analysis.summary),
    "utf8"
  );
  return analysis;
}
