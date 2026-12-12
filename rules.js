(function (root) {
  "use strict";

  const target = 11;
  const shotPoints = {jump: 2, layup: 2, dunk: 2, three: 3};
  const timingWidths = {
    jump: [0.15, 0.21],
    layup: [0.18, 0.25],
    dunk: [0.08, 0.12],
    three: [0.11, 0.17],
    ft: [0.26, 0.33],
    dunkFreeThrow: [0.12, 0.16]
  };
  const baseTimingDuration = {
    jump: 1250, layup: 1320, dunk: 1320, three: 1180, ft: 1400,
    dunkFreeThrow: 1400, dunkSecondFreeThrow: 1100
  };

  // 機率用 0 到 1 表示，例如 0.10 是 10%。
  const foulChance = 0.10;
  // 玩家投籃、上籃、三分在目標區外按停時，每次出手遭封阻的機率。
  const playerBlockChance = {open: 0.55, tight: 0.75};
  const cpuDriveChance = 0.62;
  const cpuDriveFinishChance = {dunk: 0.10, jump: 0.30};
  // 防守失敗時，依序設定普通命中、普通未中、命中且犯規、未中且犯規。單位為千分比。
  const cpuShotWeights = {
    jump: {made: 690, miss: 205, "foul-made": 70, "foul-miss": 35},
    three: {made: 583, miss: 315, "foul-made": 65, "foul-miss": 37}
  };
  const cpuLayupMakeChance = 0.78;
  const cpuFreeThrowChance = 0.68;
  const cpuDunkFreeThrowChance = 0.25;

  function sampleTimingZone(type, random = Math.random) {
    const [minimum, maximum] = timingWidths[type];
    const width = minimum + (maximum - minimum) * random();
    const center = 0.40 + 0.36 * random();
    return {width, center};
  }

  function sampleTimingDuration(type, streak, random = Math.random) {
    const streakBonus = Math.min(streak, 4) * 0.12;
    const speedVariation = (random() - 0.5) * 0.08;
    return baseTimingDuration[type] / (1 + streakBonus + speedVariation);
  }

  function sampleDefenseTiming(streak, random = Math.random) {
    const fast = random() < 0.18;
    const duration = 920 + Math.min(streak, 5) * 145 - (fast ? 130 : 0);
    const width = 0.115 + 0.065 * random();
    const center = 0.40 + 0.32 * random();
    return {fast, duration, width, center};
  }

  function meterPosition(elapsedPasses, passes) {
    const progress = Math.min(passes, Math.max(0, elapsedPasses));
    return progress > 1 ? 2 - progress : progress;
  }

  function pickCpuShot(random = Math.random) {
    if (random() >= cpuDriveChance) return "three";

    const roll = random();
    if (roll < cpuDriveFinishChance.dunk) return "dunk";
    if (roll < cpuDriveFinishChance.dunk + cpuDriveFinishChance.jump) return "jump";
    return "layup";
  }

  function resultWithFoul(made, foul) {
    if (foul) return made ? "foul-made" : "foul-miss";
    return made ? "made" : "miss";
  }

  // 出手偏早或偏晚時的命中機率（含玩家罰球）。
  const offTimingMakeChance = 0.30;
  function playerTimingMade({expired, perfect, withinZone}, random = Math.random) {
    if (expired || !withinZone) return false;
    return perfect || random() < offTimingMakeChance;
  }

  function playerShotResult(type, onTarget, timing, pressure, random = Math.random) {
    if (timing === true || timing.expired) return type === "dunk" ? "foul-miss" : "miss";
    if (type === "dunk" && !onTarget) return "foul-miss";

    const roll = random();
    if (roll < foulChance) return resultWithFoul(onTarget, true);
    const blockChance = playerBlockChance[pressure] ?? playerBlockChance.open;
    if (!onTarget && !timing.withinZone && roll < foulChance + blockChance) return "blocked";
    return resultWithFoul(onTarget, false);
  }

  function cpuShotResult(type, defended, random = Math.random) {
    if (defended) return type === "dunk" ? "foul-miss" : "blocked";

    const weights = cpuShotWeights[type];
    if (weights) {
      let roll = random() * 1000;
      for (const [outcome, weight] of Object.entries(weights)) {
        if (roll < weight) return outcome;
        roll -= weight;
      }
    }

    const made = type === "dunk" || random() < cpuLayupMakeChance;
    return resultWithFoul(made, random() < foulChance);
  }

  function cpuFreeThrowMade(shot, random = Math.random) {
    const chance = shot === "dunk" ? cpuDunkFreeThrowChance : cpuFreeThrowChance;
    return random() < chance;
  }

  function scoreShot(type, result) {
    const made = result === "made" || result === "foul-made";
    const foul = result === "foul-made" || result === "foul-miss";
    return {points: made ? shotPoints[type] : 0, freeThrows: foul ? (made ? 1 : shotPoints[type]) : 0, keepsBall: made};
  }

  function nextOwner(owner, made) {
    return made ? owner : owner === "player" ? "cpu" : "player";
  }

  const rules = {
    target, shotPoints, offTimingMakeChance, sampleTimingZone, sampleTimingDuration, sampleDefenseTiming, meterPosition,
    pickCpuShot, playerTimingMade, playerShotResult, cpuShotResult, cpuFreeThrowMade, scoreShot, nextOwner
  };
  if (typeof module !== "undefined") module.exports = rules;
  else root.gameRules = rules;
})(globalThis);
