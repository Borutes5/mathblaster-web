// BoopBoom v0.29 domain rules. No DOM / Three.js — safe to import from Node tests.
export const VERSION = 'v0.29';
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
  if (row === 0 && wave <= 2) return ARCH.STANDARD;
  if (u < rates.rusher && state.rushers < rates.rusherCap) {
    state.rushers++;
    return ARCH.RUSHER;
  }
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
