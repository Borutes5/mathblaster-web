// BoopBoom v0.30 domain rules. No DOM / Three.js — safe to import from Node tests.
export const VERSION = 'v0.30';
export const BEST_WAVE_KEY = 'mathblaster-best-wave';
export const BEST_SCORE_KEY = 'mathblaster-best-score';
export const LEVEL_DMG = [1, 2, 4];
export const TIER_HP = [1, 3, 8, 40];
export const TIER_R = [0.3, 0.4, 0.72, 1.48];
export const TIER_LEAK = [5, 10, 25, 40];
export const TIER_SLOW = [1, 1, 0.78, 0.55];

export const ARCH = {
  STANDARD: 0,
  ARMORED: 1,
  RUSHER: 2,
  BOSS: 3,
};

export const RUSHER_SPEED = 1.62;
export const RUSHER_SCALE = 0.7;
export const RUSHER_LEAK = 8;
export const ARMORED_HP_BASE = [8, 12, 16];
export const BOSS_HP_BASE = 56;
export const BOSS_SEGMENTS = 8;
export const WAVE_BANNER_SEC = 1.35;

export function boltDamage(level) {
  const i = Math.max(0, Math.min(2, (level | 0) - 1));
  return LEVEL_DMG[i];
}

export function hitsToKill(hp, level) {
  const dmg = boltDamage(level);
  return Math.ceil(Math.max(0, hp) / Math.max(1, dmg));
}

export function isBossWave(wave, bossWaves = true) {
  const w = wave | 0;
  return !!(bossWaves && w >= 3 && w % 3 === 0);
}

export function waveBannerText(wave, bossWaves = true) {
  const w = Math.max(1, wave | 0);
  return isBossWave(w, bossWaves) ? ('WAVE ' + w + ' — BOSS') : ('WAVE ' + w);
}

export function hpScaleFor(wave, hpRamp = 0.12) {
  return 1 + Math.max(0, (wave | 0) - 1) * hpRamp;
}

export function squadMul(shooters) {
  return 1 + Math.max(0, (shooters | 0) - 1) * 0.3;
}

export function enemyMaxHp(arch, tier, wave, hpRamp = 0.12, shooters = 1) {
  const waveMul = hpScaleFor(wave, hpRamp);
  const sq = squadMul(shooters);
  const t = Math.max(0, Math.min(3, tier | 0));
  if (arch === ARCH.BOSS || t === 3) return Math.max(36, Math.ceil(BOSS_HP_BASE * waveMul));
  if (arch === ARCH.ARMORED) {
    const base = ARMORED_HP_BASE[Math.min(2, t)];
    return Math.max(6, Math.ceil(base * waveMul * sq));
  }
  if (arch === ARCH.RUSHER) return Math.max(1, Math.ceil(1 * waveMul * sq * 0.85));
  if (t <= 1) return Math.max(1, Math.ceil(TIER_HP[t] * waveMul * sq));
  if (t === 2) return Math.max(4, Math.ceil(TIER_HP[0] * waveMul * sq * 4.5));
  return Math.max(8, Math.ceil(40 * waveMul));
}

export function armorCrackStage(hp, maxHp) {
  if (!(maxHp > 0) || hp >= maxHp) return 0;
  const ratio = hp / maxHp;
  if (ratio > 2 / 3) return 0;
  if (ratio > 1 / 3) return 1;
  return 2;
}

export function applyBoltDamage(hp, dmg) {
  return Math.max(0, (hp | 0) - Math.max(0, dmg | 0));
}

export function balloonRadius(arch, tier, hp, maxHp) {
  const shrink = 0.7 + 0.3 * ((maxHp > 0 ? hp / maxHp : 1));
  let r = TIER_R[Math.max(0, Math.min(3, tier | 0))] * shrink;
  if (arch === ARCH.RUSHER) r *= RUSHER_SCALE;
  if (arch === ARCH.BOSS) r = Math.max(r, TIER_R[3] * shrink);
  return r;
}

export function balloonSpeedMul(arch, spdMul) {
  const base = spdMul == null ? 1 : spdMul;
  if (arch === ARCH.RUSHER) return base * RUSHER_SPEED;
  if (arch === ARCH.BOSS) return base * 0.72;
  return base;
}

export function leakDamage(arch, tier) {
  if (arch === ARCH.BOSS) return TIER_LEAK[3];
  if (arch === ARCH.RUSHER) return RUSHER_LEAK;
  if (arch === ARCH.ARMORED) return TIER_LEAK[Math.max(1, Math.min(2, tier | 0))];
  return TIER_LEAK[Math.max(0, Math.min(3, tier | 0))];
}

export function hordePlan(w, hordeDensity = 1, bossWaves = true) {
  const d = hordeDensity;
  const wave = Math.max(1, w | 0);
  const boss = isBossWave(wave, bossWaves);
  if (wave <= 1) return { count: Math.max(24, Math.round(40 * d)), eliteP: 0.04, eliteCap: 2, boss, cols: 5, gap: 2.05 };
  if (wave === 2) return { count: Math.round(55 * d), eliteP: 0.17, eliteCap: Math.max(1, Math.round(55 * d * 0.18)), boss, cols: 6, gap: 1.7 };
  if (wave === 3) return { count: Math.round(70 * d), eliteP: 0.24, eliteCap: 40, boss, cols: 6, gap: 1.45 };
  if (wave === 4) return { count: Math.round(82 * d), eliteP: 0.3, eliteCap: 50, boss, cols: 7, gap: 1.25 };
  return {
    count: Math.min(150, Math.round((90 + (wave - 4) * 5) * d)),
    eliteP: 0.28,
    eliteCap: 60,
    boss,
    cols: 7,
    gap: 1.15,
  };
}

export function archetypeRates(wave) {
  const w = Math.max(1, wave | 0);
  if (w <= 1) return { armored: 0, rusher: 0.08, armoredCap: 0, rusherCap: 3 };
  if (w === 2) return { armored: 0.16, rusher: 0.14, armoredCap: 8, rusherCap: 8 };
  const t = Math.min(1, (w - 2) / 10);
  return {
    armored: 0.16 + 0.12 * t,
    rusher: 0.12 + 0.08 * t,
    armoredCap: 8 + Math.floor(w * 1.5),
    rusherCap: 6 + w,
  };
}

export function mixAt(w) {
  const t = Math.min(1, Math.max(0, ((w | 0) - 1) / 14));
  return { s: 0.78 + (0.55 - 0.78) * t, m: 0.14 + (0.25 - 0.14) * t, l: 0.08 + 0.12 * t };
}

export function pickStandardTier(wave, row, rows, u, plan, elites, laneMode) {
  let tier = 0;
  if (laneMode) {
    if (u < plan.eliteP && elites < plan.eliteCap && row > 0) tier = 2;
    else if (u < plan.eliteP + 0.12) tier = 1;
  } else {
    const mix = mixAt(wave);
    if (row < rows * 0.4) {
      const smallCut = Math.min(0.96, mix.s + 0.12);
      if (u > smallCut + mix.m * 0.65) tier = 2;
      else if (u > smallCut) tier = 1;
    } else if (u > mix.s + mix.m) tier = 2;
    else if (u > mix.s) tier = 1;
  }
  return tier;
}

export function pickArchetype(wave, row, u, state) {
  const rates = archetypeRates(wave);
  if (u < rates.rusher && state.rushers < rates.rusherCap) {
    state.rushers++;
    return ARCH.RUSHER;
  }
  if (row === 0 && wave <= 2) return ARCH.STANDARD;
  if (u < rates.rusher + rates.armored && state.armored < rates.armoredCap && row > 0) {
    state.armored++;
    return ARCH.ARMORED;
  }
  return ARCH.STANDARD;
}

export function makeWaveRng(wave) {
  let a = ((wave | 0) * 9973 + 17) >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

export function planWaveSpawns(wave, opts = {}) {
  const hordeDensity = opts.hordeDensity == null ? 1 : opts.hordeDensity;
  const bossWaves = opts.bossWaves !== false;
  const laneMode = opts.laneMode !== false;
  const hpRamp = opts.hpRamp == null ? 0.12 : opts.hpRamp;
  const shooters = opts.shooters == null ? 1 : opts.shooters;
  const plan = hordePlan(wave, hordeDensity, bossWaves);
  const rows = laneMode ? Math.ceil(plan.count / plan.cols) : Math.min(8, 6 + Math.floor((wave - 1) / 5));
  const rnd = makeWaveRng(wave);
  const state = { armored: 0, rushers: 0 };
  const spawns = [];
  let elites = 0;
  let n = 0;
  for (let r = 0; r < rows; r++) {
    const rowN = laneMode ? Math.min(plan.cols, plan.count - n) : ((r % 2 === 1) ? 5 : 6);
    for (let i = 0; i < rowN && n < plan.count + 1; i++) {
      const uTier = rnd();
      let tier = pickStandardTier(wave, r, rows, uTier, plan, elites, laneMode);
      if (tier === 2) elites++;
      const uArch = rnd();
      const arch = pickArchetype(wave, r, uArch, state);
      if (arch === ARCH.RUSHER) tier = 0;
      if (arch === ARCH.ARMORED && tier < 1) tier = 1;
      const maxHp = enemyMaxHp(arch, tier, wave, hpRamp, shooters);
      spawns.push({ arch, tier, maxHp, hp: maxHp, row: r, col: i });
      n++;
    }
  }
  if (plan.boss) {
    const maxHp = enemyMaxHp(ARCH.BOSS, 3, wave, hpRamp, shooters);
    spawns.push({ arch: ARCH.BOSS, tier: 3, maxHp, hp: maxHp, row: rows, col: 0, boss: true });
  }
  return { plan, rows, spawns, armored: state.armored, rushers: state.rushers };
}

export function countArchetypes(spawns) {
  const out = { standard: 0, armored: 0, rusher: 0, boss: 0 };
  for (let i = 0; i < spawns.length; i++) {
    const a = spawns[i].arch;
    if (a === ARCH.ARMORED) out.armored++;
    else if (a === ARCH.RUSHER) out.rusher++;
    else if (a === ARCH.BOSS) out.boss++;
    else out.standard++;
  }
  return out;
}

export function waveClearBonus(wave, bossDefeated) {
  const w = Math.max(1, wave | 0);
  return bossDefeated ? (25 + w * 5) : (4 + w);
}

export function bossSegmentFill(hp, maxHp, segments = BOSS_SEGMENTS) {
  const n = Math.max(1, segments | 0);
  const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 0;
  const filled = [];
  for (let i = 0; i < n; i++) {
    const lo = i / n;
    const hi = (i + 1) / n;
    if (ratio >= hi) filled.push(1);
    else if (ratio <= lo) filled.push(0);
    else filled.push((ratio - lo) / (hi - lo));
  }
  return filled;
}

function readInt(storage, key) {
  try {
    return Math.max(0, parseInt((storage && storage.getItem(key)) || '0', 10) || 0);
  } catch (_) {
    return 0;
  }
}

export function loadBests(storage) {
  return {
    bestWave: readInt(storage, BEST_WAVE_KEY),
    bestScore: readInt(storage, BEST_SCORE_KEY),
  };
}

export function noteBest(storage, wave, score, prev) {
  const cur = prev || loadBests(storage);
  let bestWave = cur.bestWave | 0;
  let bestScore = cur.bestScore | 0;
  const w = Math.max(0, wave | 0);
  const s = Math.max(0, score | 0);
  if (w > bestWave) {
    bestWave = w;
    try { if (storage) storage.setItem(BEST_WAVE_KEY, String(bestWave)); } catch (_) {}
  }
  if (s > bestScore) {
    bestScore = s;
    try { if (storage) storage.setItem(BEST_SCORE_KEY, String(bestScore)); } catch (_) {}
  }
  return { bestWave, bestScore };
}

export const POWER = {
  OVERDRIVE: 'overdrive',
  PIERCE: 'pierce',
  CRYO: 'cryo',
};

export const POWER_DURATION = {
  overdrive: 6,
  pierce: 5,
  cryo: 4,
};

export const POWER_LABEL = {
  overdrive: 'OVERDRIVE',
  pierce: 'PIERCE',
  cryo: 'CRYO',
};

export const OVERDRIVE_RATE = 1.85;
export const PIERCE_PASSES = 2;
export const CRYO_SPEED = 0.42;
export const COMBO_WINDOW = 0.4;
export const COMBO_CAP = 18;
export const PICKUP_RADIUS = 1.55;
export const PICKUP_COLLECT_Z = 2.35;
export const PICKUP_TAP_PX = 56;
export const LANE_COUNT = 3;
export const LANE_CENTERS = [-2.4, 0, 2.4];
export const LANE_SPLIT = 1.33;

export function isPowerKind(kind) {
  return kind === POWER.OVERDRIVE || kind === POWER.PIERCE || kind === POWER.CRYO;
}

export function makePowerState() {
  return { kind: null, left: 0 };
}

export function activatePower(state, kind) {
  const next = state || makePowerState();
  if (!isPowerKind(kind)) return next;
  next.kind = kind;
  next.left = POWER_DURATION[kind];
  return next;
}

export function tickPower(state, dt) {
  if (!state || !state.kind) return state || makePowerState();
  state.left = Math.max(0, (state.left || 0) - Math.max(0, dt || 0));
  if (state.left <= 0) {
    state.kind = null;
    state.left = 0;
  }
  return state;
}

export function powerIsActive(state, kind) {
  return !!(state && state.kind && state.left > 0 && (!kind || state.kind === kind));
}

export function fireRateMul(state) {
  return powerIsActive(state, POWER.OVERDRIVE) ? OVERDRIVE_RATE : 1;
}

export function balloonChillMul(state) {
  return powerIsActive(state, POWER.CRYO) ? CRYO_SPEED : 1;
}

export function piercePasses(state) {
  return powerIsActive(state, POWER.PIERCE) ? PIERCE_PASSES : 0;
}

export function powerHudText(state) {
  if (!powerIsActive(state)) return '';
  return POWER_LABEL[state.kind] + ' ' + state.left.toFixed(1) + 's';
}

export function comboMultiplier(streak) {
  const s = streak | 0;
  if (s >= 10) return 4;
  if (s >= 6) return 3;
  if (s >= 3) return 2;
  return 1;
}

export function nextComboStreak(prev, gapSec) {
  const p = Math.max(0, prev | 0);
  if (!(gapSec <= COMBO_WINDOW) || p <= 0) return 1;
  return Math.min(COMBO_CAP, p + 1);
}

export function comboScoreGain(base, streak) {
  return Math.max(0, base | 0) * comboMultiplier(streak);
}

export function comboHarmonicPitch(streak) {
  return 1 + Math.min(0.42, Math.max(0, (streak | 0) - 1) * 0.035);
}

export function armoredPowerDrop(u) {
  const n = Number(u);
  if (!(n >= 0) || n >= 0.42) return null;
  if (n < 0.14) return POWER.OVERDRIVE;
  if (n < 0.28) return POWER.PIERCE;
  return POWER.CRYO;
}

export function bossPowerDrop(u) {
  const n = Number(u);
  if (!(n >= 0) || n >= 1) return POWER.PIERCE;
  if (n < 0.34) return POWER.OVERDRIVE;
  if (n < 0.67) return POWER.PIERCE;
  return POWER.CRYO;
}

export function comboMilestoneDrop(prevStreak, nextStreak) {
  const a = prevStreak | 0;
  const b = nextStreak | 0;
  if (a < 5 && b >= 5) return POWER.OVERDRIVE;
  if (a < 10 && b >= 10) return POWER.PIERCE;
  if (a < 15 && b >= 15) return POWER.CRYO;
  return null;
}

export function choosePowerDrop(arch, prevStreak, nextStreak, u) {
  const milestone = comboMilestoneDrop(prevStreak, nextStreak);
  if (milestone) return milestone;
  if (arch === ARCH.BOSS) return bossPowerDrop(u);
  if (arch === ARCH.ARMORED) return armoredPowerDrop(u);
  return null;
}

export function pickupCollects(cannonX, pickupX, pickupZ, radius = PICKUP_RADIUS) {
  if (!(pickupZ <= PICKUP_COLLECT_Z)) return false;
  const dx = (cannonX || 0) - (pickupX || 0);
  const r = radius > 0 ? radius : PICKUP_RADIUS;
  return dx * dx <= r * r;
}

export function pickupTapHits(tapX, tapY, pickupScreenX, pickupScreenY, radiusPx = PICKUP_TAP_PX) {
  const dx = (tapX || 0) - (pickupScreenX || 0);
  const dy = (tapY || 0) - (pickupScreenY || 0);
  const r = radiusPx > 0 ? radiusPx : PICKUP_TAP_PX;
  return dx * dx + dy * dy <= r * r;
}

export function laneFromX(x) {
  const n = Number(x) || 0;
  if (n < -LANE_SPLIT) return 0;
  if (n > LANE_SPLIT) return 2;
  return 1;
}

export function laneCenter(lane) {
  const i = Math.max(0, Math.min(LANE_COUNT - 1, lane | 0));
  return LANE_CENTERS[i];
}

export function screenXToLane(clientX, width) {
  const w = width > 0 ? width : 1;
  const t = Math.max(0, Math.min(1, (clientX || 0) / w));
  if (t < 1 / 3) return 0;
  if (t > 2 / 3) return 2;
  return 1;
}

export function canvasPixelRatio(dpr) {
  const n = Number(dpr);
  if (!(n > 0)) return 1;
  return Math.min(3, n);
}
