import assert from 'node:assert/strict';
import {
  ARCH,
  COMBO_WINDOW,
  CRYO_SPEED,
  LEVEL_DMG,
  OVERDRIVE_RATE,
  PIERCE_PASSES,
  POWER,
  POWER_DURATION,
  VERSION,
  activatePower,
  armoredPowerDrop,
  balloonChillMul,
  bossPowerDrop,
  canvasPixelRatio,
  choosePowerDrop,
  comboHarmonicPitch,
  comboMilestoneDrop,
  comboMultiplier,
  comboScoreGain,
  fireRateMul,
  isBossWave,
  laneCenter,
  laneFromX,
  makePowerState,
  nextComboStreak,
  piercePasses,
  pickupCollects,
  pickupTapHits,
  planWaveSpawns,
  powerHudText,
  powerIsActive,
  screenXToLane,
  tickPower,
} from '../domain.js';

assert.equal(VERSION, 'v0.30');
assert.deepEqual(LEVEL_DMG, [1, 2, 4]);
assert.equal(isBossWave(3), true);
assert.equal(planWaveSpawns(3).spawns.at(-1).arch, ARCH.BOSS);
assert.equal(planWaveSpawns(1).spawns.some((s) => s.arch === ARCH.ARMORED), false);
assert.equal(planWaveSpawns(2).spawns.some((s) => s.arch === ARCH.ARMORED), true);

assert.equal(comboMultiplier(1), 1);
assert.equal(comboMultiplier(2), 1);
assert.equal(comboMultiplier(3), 2);
assert.equal(comboMultiplier(5), 2);
assert.equal(comboMultiplier(6), 3);
assert.equal(comboMultiplier(9), 3);
assert.equal(comboMultiplier(10), 4);
assert.equal(comboScoreGain(1, 1), 1);
assert.equal(comboScoreGain(1, 3), 2);
assert.equal(comboScoreGain(1, 6), 3);
assert.equal(comboScoreGain(1, 10), 4);
assert.equal(nextComboStreak(0, 0.1), 1);
assert.equal(nextComboStreak(3, 0.2), 4);
assert.equal(nextComboStreak(3, COMBO_WINDOW), 4);
assert.equal(nextComboStreak(3, COMBO_WINDOW + 0.01), 1);
assert.equal(nextComboStreak(18, 0.1), 18);
assert.ok(comboHarmonicPitch(8) > comboHarmonicPitch(2));
assert.ok(comboHarmonicPitch(1) >= 1);

assert.equal(comboMilestoneDrop(4, 5), POWER.OVERDRIVE);
assert.equal(comboMilestoneDrop(9, 10), POWER.PIERCE);
assert.equal(comboMilestoneDrop(14, 15), POWER.CRYO);
assert.equal(comboMilestoneDrop(5, 6), null);
assert.equal(armoredPowerDrop(0.05), POWER.OVERDRIVE);
assert.equal(armoredPowerDrop(0.2), POWER.PIERCE);
assert.equal(armoredPowerDrop(0.35), POWER.CRYO);
assert.equal(armoredPowerDrop(0.5), null);
assert.equal(bossPowerDrop(0.1), POWER.OVERDRIVE);
assert.equal(bossPowerDrop(0.5), POWER.PIERCE);
assert.equal(bossPowerDrop(0.9), POWER.CRYO);
assert.equal(choosePowerDrop(ARCH.STANDARD, 1, 2, 0.01), null);
assert.equal(choosePowerDrop(ARCH.ARMORED, 1, 2, 0.01), POWER.OVERDRIVE);
assert.equal(choosePowerDrop(ARCH.BOSS, 1, 2, 0.8), POWER.CRYO);
assert.equal(choosePowerDrop(ARCH.STANDARD, 4, 5, 0.99), POWER.OVERDRIVE);

const idle = makePowerState();
assert.equal(powerIsActive(idle), false);
assert.equal(fireRateMul(idle), 1);
assert.equal(balloonChillMul(idle), 1);
assert.equal(piercePasses(idle), 0);
assert.equal(powerHudText(idle), '');

const over = activatePower(makePowerState(), POWER.OVERDRIVE);
assert.equal(over.kind, POWER.OVERDRIVE);
assert.equal(over.left, POWER_DURATION.overdrive);
assert.equal(powerIsActive(over, POWER.OVERDRIVE), true);
assert.equal(fireRateMul(over), OVERDRIVE_RATE);
assert.equal(piercePasses(over), 0);
assert.match(powerHudText(over), /^OVERDRIVE /);

tickPower(over, 2.5);
assert.ok(over.left > 3 && over.left < 4);
assert.equal(powerIsActive(over), true);
tickPower(over, 10);
assert.equal(over.kind, null);
assert.equal(over.left, 0);
assert.equal(powerIsActive(over), false);
assert.equal(fireRateMul(over), 1);

const pierce = activatePower(makePowerState(), POWER.PIERCE);
assert.equal(piercePasses(pierce), PIERCE_PASSES);
assert.equal(fireRateMul(pierce), 1);
tickPower(pierce, POWER_DURATION.pierce);
assert.equal(piercePasses(pierce), 0);

const cryo = activatePower(makePowerState(), POWER.CRYO);
assert.equal(balloonChillMul(cryo), CRYO_SPEED);
tickPower(cryo, 1);
assert.equal(powerIsActive(cryo, POWER.CRYO), true);
tickPower(cryo, POWER_DURATION.cryo);
assert.equal(balloonChillMul(cryo), 1);

activatePower(over, 'nope');
assert.equal(over.kind, null);

assert.equal(pickupCollects(0, 0.4, 1.2), true);
assert.equal(pickupCollects(0, 2.4, 1.2), false);
assert.equal(pickupCollects(0, 0.2, 4.5), false);
assert.equal(pickupTapHits(100, 200, 120, 210), true);
assert.equal(pickupTapHits(100, 200, 220, 200), false);

assert.equal(laneFromX(-2.6), 0);
assert.equal(laneFromX(0.1), 1);
assert.equal(laneFromX(2.8), 2);
assert.equal(laneCenter(0), -2.4);
assert.equal(laneCenter(1), 0);
assert.equal(laneCenter(2), 2.4);
assert.equal(screenXToLane(40, 430), 0);
assert.equal(screenXToLane(215, 430), 1);
assert.equal(screenXToLane(400, 430), 2);

assert.equal(canvasPixelRatio(3), 3);
assert.equal(canvasPixelRatio(2), 2);
assert.equal(canvasPixelRatio(4), 3);
assert.equal(canvasPixelRatio(0), 1);

console.log('v0.30 domain tests passed');
