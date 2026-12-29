import assert from 'node:assert/strict';
import {
  ARCH,
  BEST_SCORE_KEY,
  BEST_WAVE_KEY,
  LEVEL_DMG,
  VERSION,
  applyBoltDamage,
  armorCrackStage,
  balloonSpeedMul,
  boltDamage,
  countArchetypes,
  enemyMaxHp,
  hitsToKill,
  hordePlan,
  isBossWave,
  loadBests,
  noteBest,
  planWaveSpawns,
  waveBannerText,
  waveClearBonus,
} from '../domain.js';

function memStore(init = {}) {
  const data = { ...init };
  return {
    getItem(k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem(k, v) { data[k] = String(v); },
    data,
  };
}

assert.equal(VERSION, 'v0.30');
assert.deepEqual(LEVEL_DMG, [1, 2, 4]);
assert.equal(boltDamage(1), 1);
assert.equal(boltDamage(2), 2);
assert.equal(boltDamage(3), 4);

assert.equal(isBossWave(1), false);
assert.equal(isBossWave(2), false);
assert.equal(isBossWave(3), true);
assert.equal(isBossWave(4), false);
assert.equal(isBossWave(5), false);
assert.equal(isBossWave(6), true);
assert.equal(isBossWave(9), true);
assert.equal(isBossWave(3, false), false);
assert.equal(waveBannerText(1), 'WAVE 1');
assert.equal(waveBannerText(2), 'WAVE 2');
assert.equal(waveBannerText(3), 'WAVE 3 — BOSS');
assert.equal(waveBannerText(6), 'WAVE 6 — BOSS');
assert.equal(hordePlan(3).boss, true);
assert.equal(hordePlan(5).boss, false);
assert.equal(hordePlan(1).boss, false);

const w1 = planWaveSpawns(1);
const c1 = countArchetypes(w1.spawns);
assert.ok(c1.standard > 0, 'wave 1 has standard balloons');
assert.equal(c1.armored, 0, 'wave 1 has no armored balloons');
assert.ok(c1.rusher >= 1, 'wave 1 introduces rushers');
assert.equal(c1.boss, 0, 'wave 1 has no boss');

const w2 = planWaveSpawns(2);
const c2 = countArchetypes(w2.spawns);
assert.ok(c2.standard > 0, 'wave 2 has standard balloons');
assert.ok(c2.armored >= 1, 'wave 2 introduces armored balloons');
assert.ok(c2.rusher >= 1, 'wave 2 has rushers');
assert.equal(c2.boss, 0, 'wave 2 has no boss');

const w3 = planWaveSpawns(3);
const c3 = countArchetypes(w3.spawns);
assert.ok(c3.standard > 0);
assert.ok(c3.armored >= 1);
assert.ok(c3.rusher >= 1);
assert.equal(c3.boss, 1, 'wave 3 spawns one boss');
assert.equal(w3.spawns[w3.spawns.length - 1].arch, ARCH.BOSS);

const w6 = planWaveSpawns(6);
assert.equal(countArchetypes(w6.spawns).boss, 1);

const stdHp = enemyMaxHp(ARCH.STANDARD, 1, 2);
const armHp = enemyMaxHp(ARCH.ARMORED, 1, 2);
const rushHp = enemyMaxHp(ARCH.RUSHER, 0, 2);
const bossHp = enemyMaxHp(ARCH.BOSS, 3, 3);
assert.ok(armHp > stdHp, 'armored HP is higher than standard');
assert.ok(rushHp < stdHp, 'rusher HP is lower than standard medium');
assert.ok(rushHp <= enemyMaxHp(ARCH.STANDARD, 0, 2), 'rusher HP is at most a small standard');
assert.ok(bossHp > armHp, 'boss HP dwarfs armored');
assert.ok(enemyMaxHp(ARCH.BOSS, 3, 6) > bossHp, 'boss HP scales with wave');
assert.ok(enemyMaxHp(ARCH.ARMORED, 1, 6) > armHp, 'armored HP scales with wave');

assert.ok(hitsToKill(armHp, 1) > hitsToKill(armHp, 2), 'L2 kills armored faster than L1');
assert.ok(hitsToKill(armHp, 2) > hitsToKill(armHp, 3), 'L3 kills armored faster than L2');
assert.ok(hitsToKill(bossHp, 1) > hitsToKill(bossHp, 3), 'L3 kills boss faster than L1');

let hp = armHp;
hp = applyBoltDamage(hp, boltDamage(3));
assert.equal(hp, armHp - 4);
assert.equal(armorCrackStage(armHp, armHp), 0);
assert.equal(armorCrackStage(Math.ceil(armHp * 0.5), armHp), 1);
assert.equal(armorCrackStage(Math.ceil(armHp * 0.2), armHp), 2);
assert.ok(balloonSpeedMul(ARCH.RUSHER, 1) > balloonSpeedMul(ARCH.STANDARD, 1));
assert.ok(balloonSpeedMul(ARCH.BOSS, 1) < balloonSpeedMul(ARCH.STANDARD, 1));

assert.ok(waveClearBonus(3, true) > waveClearBonus(3, false));
assert.ok(waveClearBonus(6, true) > waveClearBonus(3, true));

const store = memStore();
assert.deepEqual(loadBests(store), { bestWave: 0, bestScore: 0 });
let best = noteBest(store, 2, 40);
assert.deepEqual(best, { bestWave: 2, bestScore: 40 });
assert.equal(store.getItem(BEST_WAVE_KEY), '2');
assert.equal(store.getItem(BEST_SCORE_KEY), '40');
best = noteBest(store, 1, 12, best);
assert.deepEqual(best, { bestWave: 2, bestScore: 40 }, 'bests never decrease');
best = noteBest(store, 4, 90, best);
assert.deepEqual(best, { bestWave: 4, bestScore: 90 });
assert.deepEqual(loadBests(store), { bestWave: 4, bestScore: 90 });

const seeded = memStore({ [BEST_WAVE_KEY]: '7', [BEST_SCORE_KEY]: '120' });
assert.deepEqual(loadBests(seeded), { bestWave: 7, bestScore: 120 });

console.log('v0.29 domain tests passed');
