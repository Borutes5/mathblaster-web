// MathBlaster v2 – browser prototype of M1.1–M1.4 (drag steering, auto-fire, x2 gate, target wall).
// Coordinates: Unity (x, y, z forward)  ->  three.js (x, y, -z). All gameplay maths is done in Unity-style z.
import * as THREE from './vendor/three.module.min.js';
import {
  ARCH, BOSS_SEGMENTS, LEVEL_DMG as DOMAIN_LEVEL_DMG, POWER, POWER_LABEL,
  RUSHER_SCALE, TIER_R as DOMAIN_TIER_R, VERSION, activatePower, armorCrackStage, balloonChillMul,
  balloonRadius, balloonSpeedMul, bossSegmentFill, canvasPixelRatio, choosePowerDrop,
  comboHarmonicPitch, comboMultiplier, comboScoreGain, enemyMaxHp as domainEnemyMaxHp,
  fireRateMul, hordePlan as domainHordePlan, isBossWave, laneCenter, laneFromX, leakDamage,
  loadBests, makePowerState, nextComboStreak, noteBest as domainNoteBest, pickArchetype,
  pickStandardTier, pickupCollects, pickupTapHits, piercePasses, powerHudText, powerIsActive,
  screenXToLane, tickPower, waveBannerText, waveClearBonus,
} from './domain.js';

// ---------- Tuned values (Decision, from the Unity version) ----------
const CFG = {
  clampX: 3.5,            // track half-width 4 minus cannon half-width 0.5
  sensitivity: 11,        // world units per full screen-width drag
  smoothK: 30,            // x = lerp(x, target, 1 - exp(-k*dt))
  fireRate: 8,            // shots per second
  muzzleZ: 0.7,
  bulletSpeed: 25,
  bulletLife: 3.4,         // 25 u/s still reaches the far gate on the long runway
  bulletRadius: 0.15,     // diameter 0.3
  gate: { x: 1.75, y: 1, z: 12, w: 3.5, h: 2, d: 0.2, multiplier: 2, spread: 0.35 },
  track: { width: 8, zMin: -2, zMax: 92 }, // long runway, far gate near z=84
  maxBullets: 512,
};

const canvas = document.getElementById('game');
function hardwareAntialias() {
  // MSAA is cheap on a phone GPU and too expensive in SwiftShader for the dense horde.
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl', { antialias: false, powerPreference: 'high-performance' });
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return !/swiftshader|llvmpipe|softpipe|software/i.test(name);
  } catch (_) {
    return true;
  }
}
const renderer = new THREE.WebGLRenderer({ canvas, antialias: hardwareAntialias(), powerPreference: 'high-performance' });
renderer.setPixelRatio(canvasPixelRatio(window.devicePixelRatio || 1));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b2a5b);

// Pitch ~30° down. FOV defaults to a telephoto 28° (was 60°) and the distance is
// solved from that FOV so the cannon base sits ~12% above the bottom and x=±4.5
// at the cannon's near face stays inside 96% of the frame. Narrower FOV pulls the
// camera back, so back-row balloons shrink much less.
const PITCH_DOWN = 36 * Math.PI / 180;
const PITCH_SHALLOW = 18 * Math.PI / 180;
const PITCH_STEEP = 50 * Math.PI / 180;
const CAMERA_FOV_DEFAULT = 28;
let cameraFov = CAMERA_FOV_DEFAULT;
const FIT_HALF = 4.5;
const FIT_NDC = 0.96;
const WALL_CLEAR_MIN = 120;
let fittedClear = 0;
const LABEL_H = 2.25;
const TARGET_PLANE_PX = 73; // ~40px of ink; digits fill about 55% of the plane
const _pv = new THREE.Vector3();
const camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEFAULT, 1, 0.1, 400);
const camHome = new THREE.Vector3();
function safeBottomPx() {
  const el = document.getElementById('safe-bottom');
  return el ? el.offsetHeight : 0;
}
function poseCamera(pitch, w, h) {
  const SIN = Math.sin(pitch), COS = Math.cos(pitch);
  const aspect = w / Math.max(h, 1);
  const gap = Math.max(0.12 * h, safeBottomPx());
  const ndcBase = 2 * (gap / h) - 1;
  const fovTan = Math.tan((cameraFov * Math.PI / 180) / 2);
  const depthF = (FIT_HALF / FIT_NDC) / (fovTan * aspect);
  const depthB = depthF + 0.5 * SIN;
  const yCamB = ndcBase * depthB * fovTan;
  const RHS1 = depthF + 0.5 * (SIN + COS);
  const RHS2 = yCamB + 0.5 * SIN;
  camera.fov = cameraFov;
  camera.aspect = aspect;
  camera.rotation.x = -pitch;
  camera.position.set(0, SIN * RHS1 - COS * RHS2, COS * RHS1 + SIN * RHS2);
  camHome.copy(camera.position);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
}
function screenY(y, z, h) {
  _pv.set(0, y, z).project(camera);
  return (-_pv.y * 0.5 + 0.5) * h;
}
function wallClearPx() {
  const el = document.getElementById('hud');
  if (!el || el.style.display === 'none') return WALL_CLEAR_MIN;
  const b = el.getBoundingClientRect().bottom;
  if (!(b > 0)) return WALL_CLEAR_MIN;
  return Math.max(WALL_CLEAR_MIN, b + 14);
}
function fitCamera(w, h) {
  const zFront = -wallZ + wallD / 2 + 0.02;
  const clear = wallClearPx();
  let pitch = PITCH_DOWN;
  poseCamera(pitch, w, h);
  const farTop = () => screenY(wallH, -wallZ, h);
  if (farTop() > clear + 48) {
    let lo = pitch, hi = PITCH_STEEP;
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2;
      poseCamera(mid, w, h);
      if (farTop() > clear + 28) lo = mid;
      else hi = mid;
    }
    pitch = lo;
    poseCamera(pitch, w, h);
  }
  if (screenY(1.25 + LABEL_H / 2, zFront, h) < clear) {
    let lo = PITCH_SHALLOW, hi = pitch;
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2;
      poseCamera(mid, w, h);
      if (screenY(1.25 + LABEL_H / 2, zFront, h) < clear) hi = mid;
      else lo = mid;
    }
    poseCamera(lo, w, h);
  }
  const basePx = Math.abs(screenY(1.25 + LABEL_H / 2, zFront, h) - screenY(1.25 - LABEL_H / 2, zFront, h));
  let s = TARGET_PLANE_PX / Math.max(basePx, 1);
  const place = (scale) => {
    const worldH = LABEL_H * scale;
    const localY = 1.25 - worldH / 2 < 0.06 ? worldH / 2 - 1.19 : 0;
    const top = 1.25 + localY + worldH / 2;
    return { localY, top: screenY(top, zFront, h) };
  };
  if (place(s).top < clear) {
    let lo = 0.8, hi = s;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (place(mid).top < clear) hi = mid;
      else lo = mid;
    }
    s = lo;
  }
  const placed = place(s);
  hitLabel.scale.set(s, s, 1);
  hitLabel.position.y = placed.localY;
}

scene.add(new THREE.HemisphereLight(0xdfefff, 0x1a3a6a, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(3, 10, 4);
scene.add(sun);

// ---------- Blueprint world ----------
// Background ground grid (large, faint)
const bgGrid = new THREE.GridHelper(200, 100, 0x2c5a9a, 0x1b4580);
bgGrid.position.y = -0.02;
scene.add(bgGrid);

// Track: lighter blueprint panel with its own fine grid texture
function gridTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#14427f'; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(170,210,255,0.35)'; g.lineWidth = 2;
  for (let i = 0; i <= 256; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
  g.strokeStyle = 'rgba(170,210,255,0.12)'; g.lineWidth = 1;
  for (let i = 0; i <= 256; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const trackLen = CFG.track.zMax - CFG.track.zMin;
const trackTex = gridTexture(); trackTex.repeat.set(CFG.track.width / 2, trackLen / 2); // 1 major cell = 0.5 units... 4 cells per 2 units
const track = new THREE.Mesh(new THREE.PlaneGeometry(CFG.track.width, trackLen),
  new THREE.MeshBasicMaterial({ map: trackTex }));
track.rotation.x = -Math.PI / 2;
track.position.set(0, 0, -(CFG.track.zMin + trackLen / 2));
scene.add(track);
// Track edge lines
const edgeMat = new THREE.LineBasicMaterial({ color: 0xbfe0ff });
for (const sx of [-1, 1]) {
  const geo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(sx * CFG.track.width / 2, 0.01, -CFG.track.zMin),
    new THREE.Vector3(sx * CFG.track.width / 2, 0.01, -CFG.track.zMax)]);
  scene.add(new THREE.Line(geo, edgeMat));
}
const railMat = new THREE.MeshLambertMaterial({ color: 0x7eb6dc });
for (const side of [-1, 1]) {
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 90), railMat);
  rail.position.set(side * 4.4, 0.16, -42);
  scene.add(rail);
  for (let z = 0; z <= 84; z += 8) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.42, 0.16), railMat);
    post.position.set(side * 4.4, 0.28, -z);
    scene.add(post);
  }
}
const cityA = new THREE.MeshLambertMaterial({ color: 0x12386e });
const cityB = new THREE.MeshLambertMaterial({ color: 0x1b4e88 });
const cityGlow = new THREE.MeshBasicMaterial({ color: 0x8fd8ff });
for (let i = 0; i < 8; i++) {
  const z = 6 + i * 10;
  const h = 1.8 + (i % 5) * 0.75;
  for (const side of [-1, 1]) {
    const w = 1.15 + (i % 2) * 0.35;
    const x = side * (5.7 + (i % 3) * 0.4);
    const tower = new THREE.Mesh(new THREE.BoxGeometry(w, h, 1.35), i % 2 ? cityB : cityA);
    tower.position.set(x, h / 2, -z);
    scene.add(tower);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, 0.07, 0.16), cityGlow);
    cap.position.set(x, h - 0.08, -z);
    scene.add(cap);
  }
}
const gateGlow = new THREE.MeshBasicMaterial({ color: 0x1f78b4, transparent: true, opacity: 0.9 });
const defense = new THREE.Group();
function defensePillar(x) {
  const p = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.62, 0.36), new THREE.MeshLambertMaterial({ color: 0x14386a }));
  p.position.set(x, 0.31, 0);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.4, 0.04), gateGlow);
  strip.position.set(x, 0.36, 0.2);
  defense.add(p, strip);
}
defensePillar(-3.7);
defensePillar(3.7);
const lintel = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.18, 0.32), new THREE.MeshLambertMaterial({ color: 0x1a4d88 }));
lintel.position.set(0, 0.66, 0);
const gateBase = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.16, 0.4), new THREE.MeshLambertMaterial({ color: 0x0e2848 }));
gateBase.position.set(0, 0.08, 0);
const gateCore = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.28, 0.06), gateGlow);
gateCore.position.set(0, 0.36, 0.2);
defense.add(lintel, gateBase, gateCore);
defense.position.set(0, 0, 0.95);
scene.add(defense);
let gateFlash = 0;

// Narrow cannon: body + barrel + lit muzzle, so four of them stay separate.
const CANNON_W = 0.32;
const CANNON_GAP = 0.45; // centre spacing; four cannons span about 1.7 of the 8-wide track
function makeCannon() {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0xb7c6d8 });
  const muzzleMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff });
  const metal = new THREE.MeshLambertMaterial({ color: 0x24364c });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.46), bodyMat);
  body.position.set(0, 0.32, 0.02);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.08), muzzleMat);
  stripe.position.set(0, 0.42, 0.16);
  const cheekL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.14, 0.28), metal);
  cheekL.position.set(-0.16, 0.32, 0);
  const cheekR = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.14, 0.28), metal);
  cheekR.position.set(0.16, 0.32, 0);
  const barrels = new THREE.Group();
  const barrelL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.5), metal);
  barrelL.position.set(-0.07, 0.38, -0.26);
  const barrelR = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.5), metal);
  barrelR.position.set(0.07, 0.38, -0.26);
  const muzzleL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.08), muzzleMat);
  muzzleL.position.set(-0.07, 0.38, -0.54);
  const muzzleR = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.08), muzzleMat);
  muzzleR.position.set(0.07, 0.38, -0.54);
  barrels.add(barrelL, barrelR, muzzleL, muzzleR);
  g.add(body, stripe, cheekL, cheekR, barrels);
  g.userData.bodyMat = bodyMat;
  g.userData.muzzleMat = muzzleMat;
  g.userData.barrels = barrels;
  scene.add(g);
  return g;
}
const LEVEL_SCALE = [1, 1.15, 1.3];
const LEVEL_BOLT = [1, 1.25, 1.6];
const LEVEL_DMG = DOMAIN_LEVEL_DMG;
const LEVEL_BODY = [0xb8f7ff, 0xffd56a, 0xe879f9];
const LEVEL_MUZZLE = [0x8ef6ff, 0xffcc33, 0xd946ef];
const LEVEL_BOLT_COLOR = [0xb8f7ff, 0xffd56a, 0xe879f9].map((hex) => new THREE.Color(hex));
const cannons = [makeCannon(), makeCannon(), makeCannon(), makeCannon()];
for (let i = 1; i < 4; i++) cannons[i].visible = false;
const sled = new THREE.Group();
const sledDeck = new THREE.Mesh(new THREE.BoxGeometry(1, 0.08, 0.72), new THREE.MeshLambertMaterial({ color: 0x16385e }));
sledDeck.position.y = 0.04;
const sledRim = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.035, 0.8),
  new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.32 }));
sledRim.position.y = 0.015;
sled.add(sledDeck, sledRim);
scene.add(sled);
let muzzleKick = 0;

// Live-unit count floating just above the cannon. Texture updates at most 10/s.
const unitCanvas = document.createElement('canvas');
unitCanvas.width = 256; unitCanvas.height = 128;
const unitCtx = unitCanvas.getContext('2d');
unitCtx.textAlign = 'center'; unitCtx.textBaseline = 'middle';
const unitTex = new THREE.CanvasTexture(unitCanvas);
unitTex.colorSpace = THREE.SRGBColorSpace;
const unitLabel = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.58),
  new THREE.MeshBasicMaterial({ map: unitTex, transparent: true, depthWrite: false }));
unitLabel.position.set(0, 1.6, 0.7);
unitLabel.renderOrder = 3;
scene.add(unitLabel);
let unitsShown = -1, unitDrawAcc = 0;
function paintUnits(n) {
  unitCtx.clearRect(0, 0, 256, 128);
  unitCtx.font = '900 100px system-ui, -apple-system, Helvetica, Arial, sans-serif';
  unitCtx.lineWidth = 12; unitCtx.strokeStyle = '#0b2a5b'; unitCtx.fillStyle = '#ffffff';
  unitCtx.strokeText(String(n), 128, 70);
  unitCtx.fillText(String(n), 128, 70);
  unitTex.needsUpdate = true;
  unitsShown = n;
}
paintUnits(0);

// Cannon groups are created above. Spacing is CANNON_GAP.
const HP_OK = new THREE.Color(0x3dff7a);
const HP_RED = new THREE.Color(0xff4d4d);
const hpMat = new THREE.MeshBasicMaterial({ color: HP_OK });
const hpBar = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 0.08), hpMat);
hpBar.position.set(0, 0.08, 0.4);
hpBar.visible = false;
scene.add(hpBar);
const cannonBars = [];
const cannonBarMats = [];
for (let i = 0; i < 4; i++) {
  const mat = new THREE.MeshBasicMaterial({ color: 0x3dff7a });
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.055, 0.04), mat);
  bar.visible = false;
  scene.add(bar);
  cannonBars.push(bar);
  cannonBarMats.push(mat);
}

// Enemies: one InstancedMesh per tier so a full board (~48) stays one draw each.
const MAX_E = 280;
const TIER_R = DOMAIN_TIER_R;
const TIER_HP = [1, 3, 8, 40];
const TIER_LEAK = [5, 10, 25, 40];
const TIER_SLOW = [1, 1, 0.78, 0.55];
const TIER_COLOR = [
  new THREE.Color(0x3d8cff), new THREE.Color(0xffd24a), new THREE.Color(0xff9a1a),
  new THREE.Color(0xc41d6a),
];
const FLASH_WHITE = new THREE.Color(0xffffff);
const _dummy = new THREE.Object3D();
const _tint = new THREE.Color();
let animT = 0;
function mergeBalloonParts(parts) {
  let vcount = 0, icount = 0;
  for (let i = 0; i < parts.length; i++) {
    vcount += parts[i].getAttribute('position').count;
    icount += parts[i].getIndex().count;
  }
  const pos = new Float32Array(vcount * 3);
  const nrm = new Float32Array(vcount * 3);
  const idx = new Uint16Array(icount);
  let vo = 0, io = 0;
  for (let p = 0; p < parts.length; p++) {
    const g = parts[p];
    const pa = g.getAttribute('position').array;
    const na = g.getAttribute('normal').array;
    const ia = g.getIndex().array;
    pos.set(pa, vo * 3);
    nrm.set(na, vo * 3);
    for (let i = 0; i < ia.length; i++) idx[io + i] = ia[i] + vo;
    vo += pa.length / 3;
    io += ia.length;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}
function balloonGeometry() {
  const body = new THREE.SphereGeometry(1, 14, 11);
  body.scale(0.92, 1.16, 0.92);
  body.computeVertexNormals();
  const knot = new THREE.SphereGeometry(0.22, 7, 6);
  knot.translate(0, -0.98, 0.26);
  const string = new THREE.CylinderGeometry(0.04, 0.022, 0.58, 4);
  string.rotateX(-0.6);
  string.translate(0, -1.18, 0.46);
  const geo = mergeBalloonParts([body, knot, string]);
  body.dispose(); knot.dispose(); string.dispose();
  return geo;
}
const balloonGeo = balloonGeometry();
function makeTierMesh(color) {
  const mesh = new THREE.InstancedMesh(balloonGeo, new THREE.MeshPhongMaterial({
    color,
    specular: 0xfff4e4,
    shininess: 30,
    emissive: color,
    emissiveIntensity: 0.14,
  }), MAX_E);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_E * 3), 3);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);
  return mesh;
}
const tierMesh = [makeTierMesh(0x3d8cff), makeTierMesh(0xffd24a), makeTierMesh(0xff4b4b), makeTierMesh(0xc41d6a)];
function digitTexture(n) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 160;
  const g = c.getContext('2d');
  g.font = '900 132px system-ui, -apple-system, Helvetica, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 16; g.strokeStyle = '#06101f'; g.fillStyle = '#ffffff';
  g.strokeText(String(n), 64, 86);
  g.fillText(String(n), 64, 86);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const digitMesh = [];
for (let d = 1; d <= 8; d++) {
  const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.5, 0.64),
    new THREE.MeshBasicMaterial({ map: digitTexture(d), transparent: true, depthWrite: false }), MAX_E);
  m.count = 0;
  m.frustumCulled = false;
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.renderOrder = 3;
  scene.add(m);
  digitMesh.push(m);
}
const enemies = [];
for (let i = 0; i < MAX_E; i++) {
  enemies.push({ active: false, tier: 0, arch: ARCH.STANDARD, hp: 0, maxHp: 1, x: 0, z: 0, flash: 0, pop: 0, popFrom: 1, boss: false, tele: 0, shotCd: 0, pulse: 0, spdMul: 1 });
}
const liveEnemyI = new Int16Array(MAX_E);
let liveEnemyN = 0;
function rebuildLiveEnemies() {
  liveEnemyN = 0;
  for (let i = 0; i < MAX_E; i++) {
    const en = enemies[i];
    if (en.active && en.pop <= 0) liveEnemyI[liveEnemyN++] = i;
  }
}
function boltHitsEnemy(px, z0, z1, en) {
  const r = balloonRadius(en.arch, en.tier, en.hp, en.maxHp) + CFG.bulletRadius;
  const zMin = z0 < z1 ? z0 : z1;
  const zMax = z0 < z1 ? z1 : z0;
  const cz = en.z < zMin ? zMin : (en.z > zMax ? zMax : en.z);
  const dx = px - en.x;
  const dz = cz - en.z;
  return dx * dx + dz * dz <= r * r;
}
const ARMOR_INTACT = new THREE.Color(0xd7e6f4);
const ARMOR_CRACK = new THREE.Color(0x8ea0b4);
const ARMOR_BREAK = new THREE.Color(0x5c6774);
const RUSHER_TINT = new THREE.Color(0x5dff9a);
const armorMesh = new THREE.InstancedMesh(
  new THREE.TorusGeometry(1.22, 0.13, 7, 20),
  new THREE.MeshPhongMaterial({
    color: 0xd5e4f2, specular: 0xffffff, shininess: 90,
    emissive: 0x8aa4c0, emissiveIntensity: 0.2,
  }),
  MAX_E,
);
armorMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_E * 3), 3);
armorMesh.count = 0;
armorMesh.frustumCulled = false;
armorMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
scene.add(armorMesh);
function chevronTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(180, 255, 220, 0.96)';
  g.lineWidth = 8;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(14, 40); g.lineTo(32, 18); g.lineTo(50, 40);
  g.stroke();
  g.beginPath();
  g.moveTo(14, 52); g.lineTo(32, 30); g.lineTo(50, 52);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const chevronMesh = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(0.56, 0.56),
  new THREE.MeshBasicMaterial({ map: chevronTexture(), transparent: true, depthWrite: false }),
  MAX_E,
);
chevronMesh.count = 0;
chevronMesh.frustumCulled = false;
chevronMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
chevronMesh.renderOrder = 3;
scene.add(chevronMesh);
const bossBarBgMat = new THREE.MeshBasicMaterial({ color: 0x2a1020, transparent: true, opacity: 0.82 });
const bossBarBg = new THREE.Mesh(new THREE.BoxGeometry(2.64, 0.16, 0.04), bossBarBgMat);
bossBarBg.visible = false;
bossBarBg.renderOrder = 2;
scene.add(bossBarBg);
const bossSegOn = new THREE.MeshBasicMaterial({ color: 0xff5d8a });
const bossSegOff = new THREE.MeshBasicMaterial({ color: 0x4a2030 });
const bossSegs = [];
for (let i = 0; i < BOSS_SEGMENTS; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.1, 0.05), bossSegOff);
  m.visible = false;
  m.renderOrder = 3;
  scene.add(m);
  bossSegs.push(m);
}
const bossHud = document.getElementById('boss-hud');
if (bossHud && !bossHud.childElementCount) {
  for (let i = 0; i < BOSS_SEGMENTS; i++) {
    const cell = document.createElement('i');
    cell.appendChild(document.createElement('b'));
    bossHud.appendChild(cell);
  }
}
function hideBossBar() {
  bossBarBg.visible = false;
  for (let i = 0; i < bossSegs.length; i++) bossSegs[i].visible = false;
  if (bossHud) bossHud.hidden = true;
}
function syncBossBar(boss) {
  const fill = bossSegmentFill(boss.hp, boss.maxHp, BOSS_SEGMENTS);
  bossBarBg.visible = false;
  for (let i = 0; i < bossSegs.length; i++) bossSegs[i].visible = false;
  if (!bossHud) return;
  bossHud.hidden = false;
  const cells = bossHud.children;
  for (let i = 0; i < cells.length; i++) {
    const bar = cells[i].firstElementChild;
    if (bar) bar.style.width = Math.round(Math.max(0, fill[i]) * 100) + '%';
  }
}
const SHOT_N = 8;
const SHOT_SPEED = 8.5;
const shotOn = new Uint8Array(SHOT_N);
const shotX = new Float32Array(SHOT_N);
const shotZ = new Float32Array(SHOT_N);
const shotVX = new Float32Array(SHOT_N);
const shotMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.16, 10, 8),
  new THREE.MeshBasicMaterial({ color: 0xff6418 }), SHOT_N);
shotMesh.count = 0;
shotMesh.frustumCulled = false;
shotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
scene.add(shotMesh);
const TELE_GLOW = new THREE.Color(0xffb15a);
let largeCd = 0;
let enemyFire = true, enemyShotDmg = 8;
function shotCap() { return Math.min(6, 3 + Math.floor(Math.max(0, wave - 1) / 8)); }
function liveShots() {
  let n = 0;
  for (let i = 0; i < SHOT_N; i++) if (shotOn[i]) n++;
  return n;
}
function spawnEnemyShot(x, z, vx) {
  if (liveShots() >= shotCap()) return false;
  for (let i = 0; i < SHOT_N; i++) {
    if (shotOn[i]) continue;
    shotOn[i] = 1;
    shotX[i] = x;
    shotZ[i] = z;
    shotVX[i] = vx;
    return true;
  }
  return false;
}
function clearEnemyShots() {
  shotOn.fill(0);
  shotMesh.count = 0;
  largeCd = 0;
}
function syncEnemyShots() {
  let slot = 0;
  for (let i = 0; i < SHOT_N; i++) {
    if (!shotOn[i]) continue;
    _dummy.position.set(shotX[i], 0.55, -shotZ[i]);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.setScalar(1);
    _dummy.updateMatrix();
    shotMesh.setMatrixAt(slot, _dummy.matrix);
    slot++;
  }
  shotMesh.count = slot;
  shotMesh.instanceMatrix.needsUpdate = true;
}

// Thin rubber strips. One instanced pool, reused; nothing allocated when a balloon bursts.
const POP_N = 256;
const POP_LIFE = 0.3;
const SHRED_COLOR = TIER_COLOR.map((c) => [c, c.clone().multiplyScalar(0.78), c.clone().multiplyScalar(0.9)]);
const popLife = new Float32Array(POP_N);
const popX = new Float32Array(POP_N), popY = new Float32Array(POP_N), popZ = new Float32Array(POP_N);
const popVX = new Float32Array(POP_N), popVY = new Float32Array(POP_N), popVZ = new Float32Array(POP_N);
const popSpin = new Float32Array(POP_N), popRot = new Float32Array(POP_N), popScale = new Float32Array(POP_N);
const popTier = new Uint8Array(POP_N), popVar = new Uint8Array(POP_N);
let popCursor = 0, popPeak = 0;
const shredGeo = new THREE.PlaneGeometry(0.5, 0.07);
const shredMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
const shredMesh = new THREE.InstancedMesh(shredGeo, shredMat, POP_N);
const SHRED_FADE = new THREE.Color(0x12386f);
shredMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(POP_N * 3), 3);
shredMesh.count = 0;
shredMesh.frustumCulled = false;
shredMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
shredMesh.renderOrder = 2;
scene.add(shredMesh);
const RING_N = 8;
const ringLife = new Float32Array(RING_N);
const ringMeshes = [];
function ringTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.strokeStyle = 'rgba(190, 250, 255, 0.95)';
  g.lineWidth = 14;
  g.beginPath();
  g.arc(64, 64, 48, 0, Math.PI * 2);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const ringMap = ringTexture();
for (let i = 0; i < RING_N; i++) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: ringMap, transparent: true, depthWrite: false, opacity: 0, color: 0xcffbff }));
  m.visible = false;
  m.renderOrder = 2;
  scene.add(m);
  ringMeshes.push(m);
}
let ringCursor = 0;
let shake = 0;
let boomKick = 0;
let jolt = 0;
function emitRing(x, y, z, big) {
  const i = ringCursor;
  ringCursor = (ringCursor + 1) % RING_N;
  ringLife[i] = 0.2;
  const m = ringMeshes[i];
  m.visible = true;
  m.position.set(x, y, z);
  m.scale.setScalar(big ? 0.35 : 0.2);
  m.material.opacity = 0.55;
  m.userData.big = big ? 1 : 0;
}
function emitShreds(x, y, z, tier) {
  const n = tier >= 3 ? 14 : tier === 2 ? 8 : tier === 1 ? 6 : 5;
  const speed = tier >= 3 ? 8.2 : tier === 2 ? 7.2 : 5.5;
  const big = tier >= 3 ? 1.7 : tier === 2 ? 1.15 : tier === 1 ? 0.85 : 0.65;
  const lift = tier >= 3 ? 1.45 : tier === 2 ? 1.2 : 1;
  for (let k = 0; k < n; k++) {
    const i = popCursor;
    popCursor = (popCursor + 1) % POP_N;
    const ang = (k / n) * Math.PI * 2 + k * 0.37;
    popLife[i] = POP_LIFE;
    popX[i] = x; popY[i] = y; popZ[i] = z;
    popVX[i] = Math.cos(ang) * speed * (0.85 + (k % 3) * 0.12);
    popVY[i] = (0.35 + (k % 3) * 0.4) * lift;
    popVZ[i] = Math.sin(ang) * speed * 0.9;
    popSpin[i] = (k % 2 ? 1 : -1) * (8 + (k % 3) * 2);
    popRot[i] = k * 0.9;
    popScale[i] = big;
    popTier[i] = tier;
    popVar[i] = k % 3;
  }
}
const FLASH_N = 8;
const flashLife = new Float32Array(FLASH_N);
const flashRad = new Float32Array(FLASH_N);
const flashMeshes = [];
function whiteRingTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.strokeStyle = 'rgba(255,255,255,0.98)';
  g.lineWidth = 16;
  g.beginPath();
  g.arc(64, 64, 46, 0, Math.PI * 2);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const whiteRingMap = whiteRingTexture();
for (let i = 0; i < FLASH_N; i++) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: whiteRingMap, transparent: true, depthWrite: false, opacity: 0, color: 0xffffff }));
  m.visible = false;
  m.renderOrder = 3;
  scene.add(m);
  flashMeshes.push(m);
}
let flashCursor = 0;
function emitFlash(x, y, z, radius) {
  const i = flashCursor;
  flashCursor = (flashCursor + 1) % FLASH_N;
  flashLife[i] = 0.1;
  flashRad[i] = Math.max(0.25, radius);
  const m = flashMeshes[i];
  m.visible = true;
  m.position.set(x, y, z);
  m.scale.setScalar(flashRad[i] * 2.1);
  m.material.opacity = 0.95;
}
function burstBalloon(en) {
  const s = balloonRadius(en.arch, en.tier, 1, 1) * (en.popFrom || 1) / 0.7;
  const y = s * 1.25;
  emitShreds(en.x, y, -en.z, en.tier);
  emitRing(en.x, y, -en.z + 0.12, en.tier >= 2 || en.arch === ARCH.ARMORED);
  emitFlash(en.x, y, -en.z + 0.18, s);
  const prevStreak = popStreak;
  notePopStreak();
  const gain = comboScoreGain(1, popStreak);
  popped += Math.max(0, gain - 1);
  const crit = comboMultiplier(popStreak) >= 3 || en.arch === ARCH.ARMORED || en.arch === ARCH.BOSS;
  showCallout(crit ? 'CRIT' : ('+' + gain), en.x, en.z, crit ? 'crit' : '');
  maybeDropPower(en, prevStreak, popStreak);
  if (en.arch === ARCH.BOSS || en.tier === 3) {
    emitShreds(en.x + 0.18, y + 0.12, -en.z, 3);
    emitRing(en.x - 0.22, y, -en.z + 0.1, true);
    emitFlash(en.x + 0.16, y + 0.08, -en.z + 0.2, s * 1.15);
    popped += waveClearBonus(wave, true);
    if (juice) {
      shake = Math.min(0.16, Math.max(shake, 0.13));
      hitStop = Math.max(hitStop, 0.07);
      pulseLeft = Math.max(pulseLeft, 0.18);
    }
    playBossPop();
  } else {
    if (juice && (en.tier === 2 || en.arch === ARCH.ARMORED)) {
      shake = Math.min(0.1, Math.max(shake, 0.07));
      if (en.arch === ARCH.ARMORED) {
        hitStop = Math.max(hitStop, 0.045);
        pulseLeft = Math.max(pulseLeft, 0.12);
      }
    }
    playPop(en.arch === ARCH.RUSHER ? 0 : en.tier);
  }
}
function updatePops(dt) {
  let slot = 0;
  for (let i = 0; i < POP_N; i++) {
    if (popLife[i] <= 0) continue;
    popLife[i] -= dt;
    if (popLife[i] <= 0) continue;
    popX[i] += popVX[i] * dt;
    popY[i] += popVY[i] * dt;
    popZ[i] += popVZ[i] * dt;
    popVY[i] -= 16 * dt;
    popRot[i] += popSpin[i] * dt;
    const fade = Math.max(0, popLife[i] / POP_LIFE);
    const sc = popScale[i] * (0.45 + 0.55 * fade);
    _dummy.position.set(popX[i], popY[i], popZ[i]);
    _dummy.rotation.set(0, 0, popRot[i]);
    _dummy.scale.set(sc, sc, 1);
    _dummy.updateMatrix();
    shredMesh.setMatrixAt(slot, _dummy.matrix);
    _tint.copy(SHRED_COLOR[popTier[i]][popVar[i]]).lerp(SHRED_FADE, fade < 0.3 ? 1 - fade / 0.3 : 0);
    shredMesh.setColorAt(slot, _tint);
    slot++;
  }
  if (slot > popPeak) popPeak = slot;
  shredMesh.count = slot;
  shredMesh.instanceMatrix.needsUpdate = true;
  if (shredMesh.instanceColor) shredMesh.instanceColor.needsUpdate = true;
  for (let i = 0; i < RING_N; i++) {
    if (ringLife[i] <= 0) continue;
    ringLife[i] -= dt;
    const m = ringMeshes[i];
    if (ringLife[i] <= 0) { m.visible = false; continue; }
    const u = 1 - ringLife[i] / 0.2;
    const base = m.userData.big ? 2.4 : 1.5;
    m.scale.setScalar(0.35 + u * base);
    m.material.opacity = (1 - u) * 0.7;
  }
  for (let i = 0; i < FLASH_N; i++) {
    if (flashLife[i] <= 0) continue;
    flashLife[i] -= dt;
    const m = flashMeshes[i];
    if (flashLife[i] <= 0) { m.visible = false; continue; }
    const u = 1 - flashLife[i] / 0.1;
    m.scale.setScalar(flashRad[i] * (2.1 + u * 1.8));
    m.material.opacity = (1 - u) * 0.92;
  }
}
function clearPops() {
  popLife.fill(0);
  shredMesh.count = 0;
  for (let i = 0; i < RING_N; i++) { ringLife[i] = 0; ringMeshes[i].visible = false; }
  for (let i = 0; i < FLASH_N; i++) { flashLife[i] = 0; flashMeshes[i].visible = false; }
}

const LANE_IDLE = 0x1a4d88;
const LANE_HOT = 0x8fd8ff;
const lanePads = [];
for (let i = 0; i < 3; i++) {
  const pad = new THREE.Mesh(
    new THREE.PlaneGeometry(2.35, 86),
    new THREE.MeshBasicMaterial({ color: LANE_IDLE, transparent: true, opacity: 0.08, depthWrite: false }),
  );
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(laneCenter(i), 0.018, -42);
  pad.visible = false;
  scene.add(pad);
  lanePads.push(pad);
}
let activeLane = 1;
function syncLaneHighlight() {
  const on = !!(v09On && laneMode);
  activeLane = laneFromX(typeof x === 'number' ? x : 0);
  for (let i = 0; i < lanePads.length; i++) {
    lanePads[i].visible = on;
    const hot = on && i === activeLane;
    lanePads[i].material.opacity = hot ? 0.22 : 0.07;
    lanePads[i].material.color.setHex(hot ? LANE_HOT : LANE_IDLE);
  }
}

const PICK_N = 6;
const pickups = [];
const POWER_COLOR = { overdrive: 0xffd56a, pierce: 0xd8f4ff, cryo: 0x9be7ff };
function powerGlyph(kind) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = kind === POWER.OVERDRIVE ? '#ffd56a' : kind === POWER.PIERCE ? '#e8f6ff' : '#b9f0ff';
  g.beginPath();
  g.arc(64, 64, 46, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#0b2a5b';
  g.lineWidth = 8;
  g.stroke();
  g.fillStyle = '#0b2a5b';
  g.font = '900 54px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(kind === POWER.OVERDRIVE ? '»' : kind === POWER.PIERCE ? '↠' : '❄', 64, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const POWER_TEX = {
  overdrive: powerGlyph(POWER.OVERDRIVE),
  pierce: powerGlyph(POWER.PIERCE),
  cryo: powerGlyph(POWER.CRYO),
};
for (let i = 0; i < PICK_N; i++) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.56, 0),
    new THREE.MeshPhongMaterial({ color: 0xffd56a, emissive: 0x886010, emissiveIntensity: 0.45, shininess: 70 }),
  );
  const badge = new THREE.Mesh(
    new THREE.PlaneGeometry(1.12, 1.12),
    new THREE.MeshBasicMaterial({ map: POWER_TEX.overdrive, transparent: true, depthWrite: false }),
  );
  badge.position.y = 0.72;
  group.add(body, badge);
  group.visible = false;
  scene.add(group);
  pickups.push({ alive: false, kind: POWER.OVERDRIVE, x: 0, z: 0, group, body, badge });
}
const powerState = makePowerState();
let pickupDropI = 0;
const powerPill = document.getElementById('power-pill');
const calloutRoot = document.getElementById('callouts');
const pulseEl = document.getElementById('pulse');
const CALLOUT_N = 8;
const callouts = [];
if (calloutRoot) {
  for (let i = 0; i < CALLOUT_N; i++) {
    const el = document.createElement('span');
    el.hidden = true;
    calloutRoot.appendChild(el);
    callouts.push({ el, life: 0, x: 0, y: 0 });
  }
}
let calloutI = 0;
let pulseLeft = 0;
let hitStop = 0;
const FROST = new THREE.Color(0xb9f0ff);
const trailMesh = new THREE.InstancedMesh(
  new THREE.BoxGeometry(0.07, 0.07, 0.85),
  new THREE.MeshBasicMaterial({ color: 0xb8f7ff, transparent: true, opacity: 0.55 }),
  64,
);
trailMesh.count = 0;
trailMesh.frustumCulled = false;
trailMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
scene.add(trailMesh);

function paintPowerPill() {
  if (!powerPill) return;
  const text = powerHudText(powerState);
  if (!text) {
    powerPill.hidden = true;
    powerPill.textContent = '';
    powerPill.className = '';
    return;
  }
  powerPill.hidden = false;
  powerPill.textContent = text;
  powerPill.className = powerState.kind === POWER.PIERCE ? 'pierce' : powerState.kind === POWER.CRYO ? 'cryo' : '';
}

function clearPickups() {
  for (let i = 0; i < pickups.length; i++) {
    pickups[i].alive = false;
    pickups[i].group.visible = false;
  }
}

function spawnPickup(kind, px, pz) {
  if (!kind) return null;
  let slot = null;
  for (let i = 0; i < pickups.length; i++) {
    const idx = (pickupDropI + i) % pickups.length;
    if (!pickups[idx].alive) { slot = pickups[idx]; pickupDropI = (idx + 1) % pickups.length; break; }
  }
  if (!slot) slot = pickups[pickupDropI++ % pickups.length];
  slot.alive = true;
  slot.kind = kind;
  slot.x = Math.max(-3.2, Math.min(3.4, px));
  slot.z = Math.max(3.2, pz);
  slot.group.visible = true;
  slot.body.material.color.setHex(POWER_COLOR[kind] || 0xffd56a);
  slot.body.material.emissive.setHex(kind === POWER.CRYO ? 0x3aa0c8 : kind === POWER.PIERCE ? 0x6aa0c8 : 0x886010);
  slot.badge.material.map = POWER_TEX[kind] || POWER_TEX.overdrive;
  slot.badge.material.needsUpdate = true;
  slot.group.position.set(slot.x, 0.85, -slot.z);
  return slot;
}

function maybeDropPower(en, prevStreak, nextStreak) {
  const kind = choosePowerDrop(en.arch, prevStreak, nextStreak, hash01(((en.x * 100) | 0) + ((en.z * 17) | 0) + wave * 13 + popped));
  if (kind) spawnPickup(kind, en.x, en.z);
}

function collectPickup(slot) {
  if (!slot || !slot.alive) return false;
  slot.alive = false;
  slot.group.visible = false;
  activatePower(powerState, slot.kind);
  paintPowerPill();
  showCallout(POWER_LABEL[slot.kind] || 'POWER', slot.x, slot.z, 'power');
  playPowerChime(slot.kind);
  if (juice) {
    pulseLeft = 0.16;
    shake = Math.min(0.1, Math.max(shake, 0.05));
  }
  return true;
}

function tryCollectPickups() {
  for (let i = 0; i < pickups.length; i++) {
    const p = pickups[i];
    if (!p.alive) continue;
    if (pickupCollects(x, p.x, p.z)) collectPickup(p);
  }
}

function tapCollectPickup(clientX, clientY) {
  const w = window.innerWidth || 1;
  const h = window.innerHeight || 1;
  for (let i = 0; i < pickups.length; i++) {
    const p = pickups[i];
    if (!p.alive) continue;
    _pv.set(p.x, 0.9, -p.z).project(camera);
    const sx = (_pv.x * 0.5 + 0.5) * w;
    const sy = (-_pv.y * 0.5 + 0.5) * h;
    if (pickupTapHits(clientX, clientY, sx, sy)) return collectPickup(p);
  }
  return false;
}

function updatePickups(dt) {
  const chill = balloonChillMul(powerState);
  for (let i = 0; i < pickups.length; i++) {
    const p = pickups[i];
    if (!p.alive) continue;
    p.z -= 1.15 * chill * dt;
    p.group.position.set(p.x, 0.95 + Math.sin(animT * 3.2 + i) * 0.1, -p.z);
    p.group.rotation.y += dt * 1.8;
    p.badge.lookAt(camera.position);
    if (p.z <= 0.35) {
      p.alive = false;
      p.group.visible = false;
    }
  }
  tryCollectPickups();
}

function showCallout(text, worldX, worldZ, kind) {
  if (!callouts.length) return;
  const slot = callouts[calloutI++ % callouts.length];
  const w = window.innerWidth || 1;
  const h = window.innerHeight || 1;
  _pv.set(worldX, 1.4, -worldZ).project(camera);
  slot.x = (_pv.x * 0.5 + 0.5) * w;
  slot.y = (-_pv.y * 0.5 + 0.5) * h;
  slot.life = 0.55;
  slot.el.hidden = false;
  slot.el.textContent = text;
  slot.el.className = kind || '';
  slot.el.style.left = slot.x + 'px';
  slot.el.style.top = slot.y + 'px';
  slot.el.style.opacity = '1';
}

function updateCallouts(dt) {
  for (let i = 0; i < callouts.length; i++) {
    const c = callouts[i];
    if (c.life <= 0) continue;
    c.life -= dt;
    if (c.life <= 0) {
      c.el.hidden = true;
      c.el.style.opacity = '0';
      continue;
    }
    const u = 1 - c.life / 0.55;
    c.el.style.opacity = String(Math.max(0, 1 - u * u));
    c.el.style.top = (c.y - u * 28) + 'px';
  }
  if (pulseEl) {
    if (pulseLeft > 0) {
      pulseLeft = Math.max(0, pulseLeft - dt);
      pulseEl.style.opacity = String(Math.min(1, pulseLeft / 0.16));
    } else if (pulseEl.style.opacity !== '0') pulseEl.style.opacity = '0';
  }
}

function emitBossClearBurst(px, pz) {
  const y = 1.6;
  for (let i = 0; i < 4; i++) {
    emitRing(px + (i - 1.5) * 0.18, y, -pz + 0.1, true);
    emitFlash(px, y + i * 0.04, -pz + 0.16, 1.1 + i * 0.25);
  }
  emitShreds(px, y, -pz, 3);
  if (juice) {
    shake = Math.min(0.18, Math.max(shake, 0.15));
    pulseLeft = 0.22;
  }
}

function syncMuzzleTrails() {
  if (!powerIsActive(powerState, POWER.OVERDRIVE)) {
    trailMesh.count = 0;
    return;
  }
  let slot = 0;
  for (let i = 0; i < count && slot < 64; i++) {
    const lv = bLvl[i] || 1;
    _dummy.position.set(bx[i], BULLET_Y, -bz[i] + 0.42);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.set(LEVEL_BOLT[lv - 1] * 1.15, LEVEL_BOLT[lv - 1] * 1.15, 1.35);
    _dummy.updateMatrix();
    trailMesh.setMatrixAt(slot, _dummy.matrix);
    slot++;
  }
  trailMesh.count = slot;
  trailMesh.instanceMatrix.needsUpdate = true;
}

// Glass upgrade panel. No frame, no hit counter: the label is the operation, cracks show damage.
const PANEL_HITS_DEFAULT = 10;
const PANEL_OPS = [
  { id: '-1', text: '-1', good: false },
  { id: 'div2', text: '÷2', good: false },
  { id: '+1', text: '+1', good: true },
  { id: 'x2', text: 'x2', good: true },
];
function glassFresnelTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 96, 20, 128, 128, 150);
  grd.addColorStop(0, 'rgba(255,255,255,0.02)');
  grd.addColorStop(0.62, 'rgba(210,245,255,0.18)');
  grd.addColorStop(1, 'rgba(255,255,255,0.95)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const crackCanvas = document.createElement('canvas');
crackCanvas.width = crackCanvas.height = 256;
const crackCtx = crackCanvas.getContext('2d');
const crackTex = new THREE.CanvasTexture(crackCanvas);
crackTex.colorSpace = THREE.SRGBColorSpace;
const labelCanvas = document.createElement('canvas');
labelCanvas.width = 512; labelCanvas.height = 256;
const labelCtx = labelCanvas.getContext('2d');
labelCtx.textAlign = 'center'; labelCtx.textBaseline = 'middle';
const labelTex = new THREE.CanvasTexture(labelCanvas);
labelTex.colorSpace = THREE.SRGBColorSpace;
const glassFresnelMap = glassFresnelTexture();
function makeGlassPanel() {
  const crackC = document.createElement('canvas');
  crackC.width = crackC.height = 256;
  const crackG = crackC.getContext('2d');
  const crackT = new THREE.CanvasTexture(crackC);
  crackT.colorSpace = THREE.SRGBColorSpace;
  const labelC = document.createElement('canvas');
  labelC.width = 512; labelC.height = 256;
  const labelG = labelC.getContext('2d');
  labelG.textAlign = 'center'; labelG.textBaseline = 'middle';
  const labelT = new THREE.CanvasTexture(labelC);
  labelT.colorSpace = THREE.SRGBColorSpace;
  const glass = new THREE.MeshBasicMaterial({ color: 0xd9f6ff, transparent: true, opacity: 0.35, depthWrite: false });
  const fresnel = new THREE.MeshBasicMaterial({ map: glassFresnelMap, transparent: true, opacity: 0.42, depthWrite: false });
  const cracks = new THREE.MeshBasicMaterial({ map: crackT, transparent: true, depthWrite: false });
  const label = new THREE.MeshBasicMaterial({ map: labelT, transparent: true, depthWrite: false });
  const group = new THREE.Group();
  const slab = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.25, 0.1), glass);
  const fr = new THREE.Mesh(new THREE.PlaneGeometry(1.62, 1.18), fresnel);
  fr.position.z = 0.055;
  const cr = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.08), cracks);
  cr.position.z = 0.06;
  const lb = new THREE.Mesh(new THREE.PlaneGeometry(2.37, 1.38), label);
  lb.position.z = 0.07;
  group.add(slab, fr, cr, lb);
  group.visible = false;
  scene.add(group);
  const slot = { group, glass, alive: false, x: 0, z: 20, hp: PANEL_HITS_DEFAULT, max: PANEL_HITS_DEFAULT, crack: 0, type: PANEL_OPS[2] };
  slot.paintLabel = (text, good) => {
    labelG.clearRect(0, 0, 512, 256);
    if (text === 'BOMB') {
      labelG.fillStyle = '#ff4a22';
      labelG.beginPath();
      labelG.arc(256, 108, 86, 0, Math.PI * 2);
      labelG.fill();
      labelG.fillStyle = '#ffd56a';
      labelG.beginPath();
      labelG.arc(256, 108, 64, 0, Math.PI * 2);
      labelG.fill();
      labelG.fillStyle = '#2a1208';
      labelG.fillRect(246, 18, 20, 30);
      labelG.fillStyle = '#fff6c8';
      labelG.beginPath();
      labelG.arc(256, 14, 9, 0, Math.PI * 2);
      labelG.fill();
      labelG.font = '900 64px system-ui, -apple-system, Helvetica, Arial, sans-serif';
      labelG.fillStyle = '#fff6c8';
      labelG.strokeStyle = '#4a1208';
      labelG.lineWidth = 10;
      labelG.strokeText('BOMB', 256, 220);
      labelG.fillText('BOMB', 256, 220);
    } else {
      labelG.font = '900 210px system-ui, -apple-system, Helvetica, Arial, sans-serif';
      labelG.lineWidth = 26;
      labelG.strokeStyle = '#061018';
      labelG.fillStyle = good ? '#c8ffd8' : '#ffb4b4';
      labelG.strokeText(text, 256, 140);
      labelG.fillText(text, 256, 140);
    }
    labelT.needsUpdate = true;
  };
  slot.paintCracks = (stage) => {
    crackG.clearRect(0, 0, 256, 256);
    crackG.lineCap = 'round';
    crackG.lineJoin = 'round';
    crackG.strokeStyle = 'rgba(8, 16, 28, 0.95)';
    crackG.lineWidth = 11;
    const sets = [
      [[36, 48], [150, 120], [70, 210]],
      [[200, 36], [90, 150], [190, 220]],
      [[24, 140], [230, 90], [120, 230]],
    ];
    for (let s = 0; s < stage && s < 3; s++) {
      crackG.beginPath();
      crackG.moveTo(sets[s][0][0], sets[s][0][1]);
      for (let k = 1; k < sets[s].length; k++) crackG.lineTo(sets[s][k][0], sets[s][k][1]);
      crackG.stroke();
    }
    crackT.needsUpdate = true;
  };
  return slot;
}
const PANEL_POOL = 5;
const panels = [];
for (let i = 0; i < PANEL_POOL; i++) panels.push(makeGlassPanel());
const SHARDS = 6;
const shardMeshes = [];
const shardVX = new Float32Array(SHARDS), shardVY = new Float32Array(SHARDS), shardVZ = new Float32Array(SHARDS);
const shardLife = new Float32Array(SHARDS);
for (let i = 0; i < SHARDS; i++) {
  const mat = new THREE.MeshBasicMaterial({ color: 0xd7f4ff, transparent: true, opacity: 0.55, depthWrite: false });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.16), mat);
  m.visible = false;
  scene.add(m);
  shardMeshes.push(m);
}
let panelHits = PANEL_HITS_DEFAULT;
let laneMode = true;
let barrierHP = 40;
let hordeDensity = 1;
let barrierPrize = { id: '+2', text: '+2', good: true };
let barrierHp = 0, barrierMax = 0, barrierAlive = false, barrierFlash = 0, barrierCrack = 0;
const LANE_LEFT = -2.96, LANE_RIGHT = 2.96, LANE_DIV_L = -1.92, LANE_DIV_R = 1.92, BARRIER_Z = 22;
const ZONE_X = -1.6;
const RAIL_X = -2.8;
const PLUS_TYPE = { id: '+1', text: '+1', good: true, bomb: false };
const BOMB_TYPE = { id: 'bomb', text: 'BOMB', good: true, bomb: true };
function makeDivider(x) {
  const len = 88;
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, len),
    new THREE.MeshBasicMaterial({ color: 0x9fefff }));
  m.position.set(x, 0.05, -len / 2 + 4);
  m.visible = false;
  scene.add(m);
  return m;
}
const divL = makeDivider(ZONE_X);
const divR = makeDivider(LANE_DIV_R);
const barrierCanvas = document.createElement('canvas');
barrierCanvas.width = barrierCanvas.height = 256;
const barrierCtx = barrierCanvas.getContext('2d');
barrierCtx.textAlign = 'center'; barrierCtx.textBaseline = 'middle';
const barrierTex = new THREE.CanvasTexture(barrierCanvas);
barrierTex.colorSpace = THREE.SRGBColorSpace;
const barrierCrackCanvas = document.createElement('canvas');
barrierCrackCanvas.width = barrierCrackCanvas.height = 256;
const barrierCrackCtx = barrierCrackCanvas.getContext('2d');
const barrierCrackTex = new THREE.CanvasTexture(barrierCrackCanvas);
barrierCrackTex.colorSpace = THREE.SRGBColorSpace;
const barrierMat = new THREE.MeshPhongMaterial({
  color: 0x4a1218, emissive: 0x7a1824, emissiveIntensity: 0.35, shininess: 24, specular: 0x553030,
});
const barrierGroup = new THREE.Group();
const barrierBody = new THREE.Mesh(new THREE.SphereGeometry(0.78, 20, 16), barrierMat);
barrierBody.scale.set(1, 1.12, 1);
barrierGroup.add(barrierBody);
const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.28, 8),
  new THREE.MeshLambertMaterial({ color: 0x2a221c }));
fuse.position.set(0, 0.98, 0);
barrierGroup.add(fuse);
const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffc14a, transparent: true, opacity: 1 });
const spark = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), sparkMat);
spark.position.set(0, 1.16, 0);
barrierGroup.add(spark);
const floorRing = new THREE.Mesh(new THREE.RingGeometry(0.98, 1.22, 40),
  new THREE.MeshBasicMaterial({ color: 0xff9a2a, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false }));
floorRing.rotation.x = -Math.PI / 2;
floorRing.position.y = -0.84;
barrierGroup.add(floorRing);
const barrierLabel = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.7),
  new THREE.MeshBasicMaterial({ map: barrierTex, transparent: true, depthWrite: false }));
barrierLabel.position.set(0, 0.02, 0.84);
barrierGroup.add(barrierLabel);
const barrierCrackMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15),
  new THREE.MeshBasicMaterial({ map: barrierCrackTex, transparent: true, depthWrite: false }));
barrierCrackMesh.position.set(0, 0.02, 0.86);
barrierGroup.add(barrierCrackMesh);
const prizeCanvas = document.createElement('canvas');
prizeCanvas.width = 512; prizeCanvas.height = 256;
const prizeCtx = prizeCanvas.getContext('2d');
prizeCtx.textAlign = 'center'; prizeCtx.textBaseline = 'middle';
const prizeTex = new THREE.CanvasTexture(prizeCanvas);
prizeTex.colorSpace = THREE.SRGBColorSpace;
const prizeBadge = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2),
  new THREE.MeshBasicMaterial({ map: prizeTex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
prizeBadge.position.set(0, 2.45, 0);
prizeBadge.renderOrder = 5;
barrierGroup.add(prizeBadge);
barrierGroup.visible = false;
barrierGroup.position.set(LANE_RIGHT, 0.92, -BARRIER_Z);
scene.add(barrierGroup);
const previewRing = new THREE.Mesh(new THREE.RingGeometry(0.62, 1.05, 48),
  new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false }));
previewRing.rotation.x = -Math.PI / 2;
previewRing.position.set(LANE_RIGHT, 0.05, -BARRIER_Z);
previewRing.visible = false;
scene.add(previewRing);
const BOMB_COLD = new THREE.Color(0x4a1218);
const BOMB_MID = new THREE.Color(0xff6a1a);
const BOMB_HOT = new THREE.Color(0xfff4c8);
function shockRingTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 128, 40, 128, 128, 126);
  grd.addColorStop(0, 'rgba(255,244,210,0)');
  grd.addColorStop(0.58, 'rgba(255,236,190,0)');
  grd.addColorStop(0.72, 'rgba(255,250,235,0.98)');
  grd.addColorStop(0.82, 'rgba(255,186,64,0.9)');
  grd.addColorStop(0.92, 'rgba(255,72,28,0.72)');
  grd.addColorStop(1, 'rgba(255,40,16,0)');
  g.fillStyle = grd;
  g.beginPath();
  g.arc(128, 128, 126, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const shock = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({ map: shockRingTexture(), transparent: true, depthWrite: false, opacity: 0, color: 0xffffff, side: THREE.DoubleSide }));
shock.visible = false;
shock.rotation.x = -Math.PI / 2;
shock.renderOrder = 4;
scene.add(shock);
let shockLife = 0;
const boomCore = new THREE.Mesh(new THREE.SphereGeometry(0.55, 14, 10),
  new THREE.MeshBasicMaterial({ color: 0xfff6d2, transparent: true, opacity: 0, depthWrite: false }));
boomCore.visible = false;
boomCore.renderOrder = 5;
scene.add(boomCore);
let boomCoreLife = 0;
const BOOM_N = 24;
const boomLife = new Float32Array(BOOM_N);
const boomX = new Float32Array(BOOM_N), boomY = new Float32Array(BOOM_N), boomZ = new Float32Array(BOOM_N);
const boomVX = new Float32Array(BOOM_N), boomVY = new Float32Array(BOOM_N), boomVZ = new Float32Array(BOOM_N);
const boomRot = new Float32Array(BOOM_N), boomSpin = new Float32Array(BOOM_N);
const boomBits = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.08, 0.08),
  new THREE.MeshBasicMaterial({ color: 0xffffff }), BOOM_N);
boomBits.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(BOOM_N * 3), 3);
boomBits.count = 0;
boomBits.frustumCulled = false;
boomBits.renderOrder = 5;
scene.add(boomBits);
const BOOM_COLORS = [0xfff6c8, 0xffb03a, 0xff4a1a, 0xffffff];
function emitBoomBits(originX, originZ) {
  for (let i = 0; i < BOOM_N; i++) {
    const ang = (i / BOOM_N) * Math.PI * 2 + (i % 3) * 0.2;
    const sp = 5.5 + (i % 4) * 1.6;
    boomLife[i] = 0.46;
    boomX[i] = originX;
    boomY[i] = 1.05;
    boomZ[i] = originZ;
    boomVX[i] = Math.cos(ang) * sp;
    boomVY[i] = 1.1 + (i % 5) * 0.45;
    boomVZ[i] = Math.sin(ang) * sp * 0.85;
    boomRot[i] = i * 0.4;
    boomSpin[i] = (i % 2 ? 1 : -1) * (7 + (i % 4) * 2);
    _tint.setHex(BOOM_COLORS[i % BOOM_COLORS.length]);
    boomBits.setColorAt(i, _tint);
  }
  if (boomBits.instanceColor) boomBits.instanceColor.needsUpdate = true;
}
function updateBoomBits(dt) {
  let live = 0;
  for (let i = 0; i < BOOM_N; i++) {
    if (boomLife[i] > 0) {
      boomLife[i] -= dt;
      if (boomLife[i] > 0) {
        live++;
        boomX[i] += boomVX[i] * dt;
        boomY[i] += boomVY[i] * dt;
        boomZ[i] += boomVZ[i] * dt;
        boomVY[i] -= 9 * dt;
        boomRot[i] += boomSpin[i] * dt;
        const fade = Math.max(0, boomLife[i] / 0.46);
        _dummy.position.set(boomX[i], boomY[i], -boomZ[i]);
        _dummy.rotation.set(boomRot[i], boomRot[i] * 0.4, 0);
        const sc = 0.7 + 0.5 * fade;
        _dummy.scale.set(sc, sc * 0.55, sc);
        _dummy.updateMatrix();
        boomBits.setMatrixAt(i, _dummy.matrix);
        continue;
      }
    }
    _dummy.position.set(0, -8, 0);
    _dummy.scale.set(0, 0, 0);
    _dummy.rotation.set(0, 0, 0);
    _dummy.updateMatrix();
    boomBits.setMatrixAt(i, _dummy.matrix);
  }
  boomBits.count = live > 0 ? BOOM_N : 0;
  boomBits.instanceMatrix.needsUpdate = true;
}
function paintBarrierFace() {
  const g = barrierCtx;
  g.clearRect(0, 0, 256, 256);
  g.font = '900 112px system-ui, -apple-system, Helvetica, Arial, sans-serif';
  g.lineWidth = 16;
  g.strokeStyle = '#3a2408';
  g.fillStyle = '#fff6df';
  const label = String(Math.max(0, barrierHp));
  g.strokeText(label, 128, 140);
  g.fillText(label, 128, 140);
  barrierTex.needsUpdate = true;
}
function paintBarrierCracks(stage) {
  const g = barrierCrackCtx;
  g.clearRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(70, 32, 8, 0.9)';
  g.lineWidth = 8;
  g.lineCap = 'round';
  const sets = [
    [[40, 30], [180, 90], [60, 200]],
    [[210, 24], [80, 140], [200, 230]],
    [[20, 120], [230, 70], [120, 240]],
  ];
  for (let s = 0; s < stage && s < 3; s++) {
    g.beginPath();
    g.moveTo(sets[s][0][0], sets[s][0][1]);
    for (let k = 1; k < sets[s].length; k++) g.lineTo(sets[s][k][0], sets[s][k][1]);
    g.stroke();
  }
  barrierCrackTex.needsUpdate = true;
}
function paintPrize(type) {
  const g = prizeCtx;
  const w = 512, h = 256;
  g.clearRect(0, 0, w, h);
  g.save();
  g.shadowColor = '#ffbf3a';
  g.shadowBlur = 28;
  g.fillStyle = 'rgba(28, 16, 4, 0.92)';
  const x = 28, y = 46, pw = 456, ph = 164, r = 52;
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + pw, y, x + pw, y + ph, r);
  g.arcTo(x + pw, y + ph, x, y + ph, r);
  g.arcTo(x, y + ph, x, y, r);
  g.arcTo(x, y, x + pw, y, r);
  g.closePath();
  g.fill();
  g.shadowBlur = 0;
  g.lineWidth = 12;
  g.strokeStyle = '#ffd56a';
  g.stroke();
  g.restore();
  g.font = '900 168px system-ui, -apple-system, Helvetica, Arial, sans-serif';
  g.lineWidth = 22;
  g.strokeStyle = '#140c04';
  g.fillStyle = '#fff6c8';
  g.strokeText(type.text, w / 2, h / 2 + 10);
  g.fillText(type.text, w / 2, h / 2 + 10);
  prizeTex.needsUpdate = true;
}
function layoutLanes() {
  divL.visible = v09On && laneMode;
  divL.position.x = ZONE_X;
  divR.visible = false;
  barrierAlive = false;
  barrierGroup.visible = false;
  previewRing.visible = false;
  syncLaneHighlight();
}
function rollBarrierPrize() {
  barrierPrize = hash01(wave * 29 + 5) < 0.5
    ? { id: '+2', text: '+2', good: true }
    : { id: 'x2', text: 'x2', good: true };
  paintPrize(barrierPrize);
}
function hideAllPanels() {
  for (let i = 0; i < panels.length; i++) {
    panels[i].alive = false;
    panels[i].group.visible = false;
  }
}
function seedRail() {
  hideAllPanels();
  const zs = [16, 27, 38];
  let bombPlaced = false;
  for (let i = 0; i < zs.length; i++) {
    const bomb = bombCharge >= 10 && !bombPlaced;
    placePanel(panels[i], RAIL_X, zs[i], bomb ? BOMB_TYPE : PLUS_TYPE);
    if (bomb) bombPlaced = true;
  }
}
function maintainRail() {
  let alive = 0;
  let top = 10;
  for (let i = 0; i < panels.length; i++) {
    if (!panels[i].alive) continue;
    alive++;
    if (panels[i].z > top) top = panels[i].z;
  }
  while (alive < 3 && top < 32) {
    let slot = null;
    for (let i = 0; i < panels.length; i++) if (!panels[i].alive) { slot = panels[i]; break; }
    if (!slot) break;
    const bomb = bombCharge >= 10 && !railBombAlive();
    const z = top + 11;
    placePanel(slot, RAIL_X, z, bomb ? BOMB_TYPE : PLUS_TYPE);
    top = z;
    alive++;
  }
}
function placePanel(p, x, z, type) {
  p.alive = true;
  p.x = x;
  p.z = z;
  p.max = Math.max(1, panelHits);
  p.hp = p.max;
  p.crack = 0;
  p.type = type;
  p.group.visible = true;
  p.group.scale.set(1, 1, 1);
  p.glass.opacity = 0.35;
  p.group.position.set(x, 0.9, -z);
  p.glass.color.setHex(type && type.bomb ? 0xffb020 : 0xd9f6ff);
  p.paintLabel(type.text, type.good);
  p.paintCracks(0);
}
let speedRamp = 0.10;

let shooters = 1, cannonLevel = 1, startLevel = 1, cannonFlash = 0;
let cannonHpBase = 10;
const cannonHp = [10, 0, 0, 0];
const cannonMax = [10, 10, 10, 10];
let shield = 0;
let bombCharge = 0;
let hurtFlash = 0, hurtGlow = 0, dmgPop = 0, dmgPopN = 0;
const HURT_RED = new THREE.Color(0xff2438);
const hurtEl = document.getElementById('hurt');
const dmgPopEl = document.getElementById('dmg-pop');
let shooterHp = 100, wave = 1, waveWait = 0, gameOver = false, hpFlash = 0, foesAlive = 0;
let started = false;
let tuneOpen = false;
let paused = false;
let hpRamp = 0.12, bossWaves = true, juice = true;
let popped = 0, bestWave = 0, bestScore = 0;
const loadedBests = loadBests(typeof localStorage === 'undefined' ? null : localStorage);
bestWave = loadedBests.bestWave;
bestScore = loadedBests.bestScore;
function noteBest() {
  const next = domainNoteBest(typeof localStorage === 'undefined' ? null : localStorage, wave, popped, { bestWave, bestScore });
  bestWave = next.bestWave;
  bestScore = next.bestScore;
}
function showGameOver() {
  noteBest();
  paused = false;
  hidePauseOverlay();
  const el = document.getElementById('gameover');
  const waveEl = document.getElementById('go-wave');
  const popsEl = document.getElementById('go-pops');
  const bestEl = document.getElementById('go-best');
  const bestScoreEl = document.getElementById('go-best-score');
  if (waveEl) waveEl.textContent = String(wave);
  if (popsEl) popsEl.textContent = String(popped);
  if (bestEl) bestEl.textContent = String(bestWave);
  if (bestScoreEl) bestScoreEl.textContent = String(bestScore);
  if (el) el.hidden = false;
  hideBanner();
  hideWaveBanner();
  const hintEl = document.getElementById('hint');
  if (hintEl) hintEl.hidden = true;
  paintHud();
}
function hpScaleFor(w) { return 1 + Math.max(0, w - 1) * hpRamp; }
function scaledHp(base) { return Math.max(1, Math.ceil(base * hpScaleFor(wave))); }
function squadMul() { return 1 + Math.max(0, shooters - 1) * 0.3; }
function enemyMaxHp(tier, arch) {
  return domainEnemyMaxHp(arch == null ? ARCH.STANDARD : arch, tier, wave, hpRamp, shooters);
}
function fillCannonSlot(i) {
  cannonMax[i] = cannonHpBase;
  cannonHp[i] = cannonHpBase;
}
function resetSquad() {
  cannonLevel = Math.max(1, Math.min(3, startLevel | 0));
  shooters = 1;
  for (let i = 0; i < 4; i++) {
    cannonMax[i] = cannonHpBase;
    cannonHp[i] = i < shooters ? cannonHpBase : 0;
  }
  shield = 0;
  bombCharge = 0;
}
function railBombAlive() {
  for (let i = 0; i < panels.length; i++) if (panels[i].alive && panels[i].type && panels[i].type.bomb) return true;
  return false;
}
function applyPlus() {
  bombCharge = Math.min(10, bombCharge + 1);
  cannonFlash = 0.18;
  if (shooters < 4) {
    fillCannonSlot(shooters);
    shooters++;
    showLevelToast('CANNON +1');
    return;
  }
  if (cannonLevel < 3) {
    cannonLevel++;
    shooters = 1;
    fillCannonSlot(0);
    for (let i = 1; i < 4; i++) cannonHp[i] = 0;
    if (juice) shake = Math.min(0.12, Math.max(shake, 0.07));
    showLevelToast('LEVEL ' + cannonLevel);
    try { playMergeFanfare(cannonLevel); } catch (_) {}
    return;
  }
  let idx = 0, worst = 2;
  for (let i = 0; i < 4; i++) {
    const r = cannonMax[i] > 0 ? cannonHp[i] / cannonMax[i] : 1;
    if (r < worst) { worst = r; idx = i; }
  }
  if (worst < 0.999) {
    cannonHp[idx] = cannonMax[idx];
    showLevelToast('REPAIRED');
  } else if (cannonMax[0] < cannonHpBase + 8) {
    for (let i = 0; i < 4; i++) {
      cannonMax[i] = Math.min(cannonHpBase + 8, cannonMax[i] + 2);
      cannonHp[i] = cannonMax[i];
    }
    showLevelToast('MAX +2');
  } else {
    shield = Math.min(8, shield + 4);
    showLevelToast('SHIELD');
  }
}
const banner = document.getElementById('banner');
const waveBanner = document.getElementById('wave-banner');
let bannerLeft = 0;
let waveBannerLeft = 0;
function showBanner(text, over, kind) {
  banner.textContent = text;
  banner.hidden = false;
  banner.className = over ? 'over' : (kind === 'boss' ? 'boss' : 'clear');
  bannerLeft = kind === 'boss' ? 1.15 : 0;
}
function hideBanner() { banner.hidden = true; banner.textContent = ''; banner.className = ''; bannerLeft = 0; }
function showWaveBanner(text, boss) {
  if (!waveBanner) return;
  waveBanner.textContent = text;
  waveBanner.hidden = false;
  waveBanner.className = boss ? 'show boss' : 'show';
  waveBannerLeft = 1.35;
}
function hideWaveBanner() {
  if (!waveBanner) return;
  waveBanner.className = 'fade';
  waveBannerLeft = 0;
  waveBanner.hidden = true;
  waveBanner.textContent = '';
}
function hash01(n) {
  let s = n >>> 0;
  s = Math.imul(s ^ (s >>> 16), 0x7feb352d);
  s = Math.imul(s ^ (s >>> 15), 0x846ca68b);
  s = (s ^ (s >>> 16)) >>> 0;
  return s / 4294967296;
}
function crackStage(taken, maxHits) {
  if (taken <= 0 || maxHits <= 0) return 0;
  if (taken >= maxHits * 2 / 3) return 3;
  if (taken >= maxHits / 3) return 2;
  return 1;
}
function paintCracks(stage) {
  const g = crackCtx;
  g.clearRect(0, 0, 256, 256);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(8, 16, 28, 0.95)';
  g.lineWidth = 11;
  const sets = [
    [[36, 48], [150, 120], [70, 210]],
    [[200, 36], [90, 150], [190, 220]],
    [[24, 140], [230, 90], [120, 230]],
  ];
  for (let s = 0; s < stage && s < 3; s++) {
    g.beginPath();
    g.moveTo(sets[s][0][0], sets[s][0][1]);
    for (let k = 1; k < sets[s].length; k++) g.lineTo(sets[s][k][0], sets[s][k][1]);
    g.stroke();
  }
  crackTex.needsUpdate = true;
}
function resolveCannons(level, count, op) {
  let n = count;
  if (op === '+1') n += 1;
  else if (op === '+2') n += 2;
  else if (op === '-1') n -= 1;
  else if (op === '-2') n -= 2;
  else if (op === 'x2') n *= 2;
  else if (op === 'div2') n = Math.floor(n / 2);
  let lv = level;
  if (n < 1) {
    if (lv > 1) return { level: lv - 1, count: 4, dir: -1 };
    return { level: 1, count: 1, dir: 0 };
  }
  let dir = 0;
  while (n > 4 && lv < 3) {
    n -= 4;
    lv += 1;
    dir = 1;
  }
  if (lv >= 3 && n > 4) n = 4;
  return { level: lv, count: n, dir };
}
(function checkCannonLevels() {
  const cases = [
    [1, 4, '+1', 2, 1, 1],
    [1, 4, 'x2', 2, 4, 1],
    [1, 3, 'x2', 2, 2, 1],
    [1, 1, '-1', 1, 1, 0],
    [1, 1, 'div2', 1, 1, 0],
    [2, 1, '-1', 1, 4, -1],
    [2, 1, 'div2', 1, 4, -1],
    [3, 4, '+1', 3, 4, 0],
    [2, 4, 'x2', 3, 4, 1],
    [3, 1, '-1', 2, 4, -1],
    [2, 2, '+1', 2, 3, 0],
    [1, 2, '+1', 1, 3, 0],
    [1, 1, '+2', 1, 3, 0],
    [1, 4, '+2', 2, 2, 1],
    [2, 1, '-2', 1, 4, -1],
  ];
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const r = resolveCannons(c[0], c[1], c[2]);
    if (r.level !== c[3] || r.count !== c[4] || r.dir !== c[5]) {
      console.error('cannon level check failed', c[0], c[1], c[2], r);
    }
  }
})();
const _cannonXs = new Float32Array(4);
let _cannonXn = 0;
function cannonXs(n, center) {
  const half = CANNON_W / 2 + (n - 1) * CANNON_GAP / 2;
  const lim = TRACK_LIM - half;
  const cx = Math.max(-lim, Math.min(lim, center));
  _cannonXn = n;
  for (let i = 0; i < n; i++) _cannonXs[i] = cx + (i - (n - 1) / 2) * CANNON_GAP;
  return _cannonXs;
}
function layoutCannons() {
  const n = v09On ? shooters : 1;
  const lv = v09On ? cannonLevel : 1;
  const s = LEVEL_SCALE[lv - 1];
  const flashK = cannonFlash > 0 ? cannonFlash / 0.18 : 0;
  const hurtK = hurtFlash > 0 ? hurtFlash / 0.14 : 0;
  let recoil = 0;
  if (hurtK > 0) {
    const u = 1 - hurtK;
    recoil = u < 0.35 ? u / 0.35 : 1 - (u - 0.35) / 0.65;
  }
  const xs = cannonXs(n, x);
  for (let i = 0; i < 4; i++) {
    const on = i < n;
    cannons[i].visible = on;
    if (!on) continue;
    cannons[i].position.set(xs[i], -0.14 * recoil, 0.06 * recoil);
    cannons[i].scale.set(s * (1 + 0.1 * recoil), s * (1 - 0.24 * recoil), s * (1 + 0.1 * recoil));
    cannons[i].userData.bodyMat.color.setHex(LEVEL_BODY[lv - 1]);
    cannons[i].userData.muzzleMat.color.setHex(LEVEL_MUZZLE[lv - 1]);
    if (hurtK > 0) {
      cannons[i].userData.bodyMat.color.lerp(HURT_RED, Math.min(1, hurtK * 1.15));
      cannons[i].userData.bodyMat.color.lerp(FLASH_WHITE, hurtK * 0.5);
      cannons[i].userData.muzzleMat.color.lerp(FLASH_WHITE, Math.min(1, hurtK * 0.9));
      cannons[i].userData.muzzleMat.color.lerp(HURT_RED, hurtK * 0.35);
    }
    if (flashK > 0) cannons[i].userData.muzzleMat.color.lerp(FLASH_WHITE, flashK);
  }
  hpBar.visible = false;
  const kick = muzzleKick > 0 ? muzzleKick / 0.08 : 0;
  for (let i = 0; i < 4; i++) {
    const on = i < n && v09On;
    cannonBars[i].visible = on;
    const barrels = cannons[i].userData.barrels;
    if (barrels) barrels.position.z = on ? 0.1 * kick : 0;
    if (!on) continue;
    const ratio = cannonMax[i] > 0 ? Math.max(0, cannonHp[i] / cannonMax[i]) : 0;
    cannonBars[i].position.set(xs[i], 0.01, 0.42);
    cannonBars[i].scale.set(Math.max(0.08, ratio), 1, 1);
    cannonBarMats[i].color.copy(ratio > 0.35 ? HP_OK : HP_RED);
  }
  const span = n <= 1 ? 0.78 : ((xs[n - 1] - xs[0]) + 0.62);
  const mid = n > 0 ? (xs[0] + xs[n - 1]) / 2 : x;
  sled.visible = v09On && n > 0;
  sled.position.set(mid, 0, 0.08);
  sledDeck.scale.x = span;
  sledRim.scale.x = span * 1.04;
  sledRim.material.opacity = shield > 0 ? 0.9 : 0.28;
  unitLabel.visible = !v09On;
}
function waveRows(w) { return Math.min(8, 6 + Math.floor((w - 1) / 5)); }
function hordePlan(w) { return domainHordePlan(w, hordeDensity, bossWaves); }
function waveSpeed() {
  return Math.min(7.5, enemySpeed + speedRamp * Math.max(0, wave - 1));
}
function clearEnemies() {
  for (let i = 0; i < MAX_E; i++) {
    const en = enemies[i];
    en.active = false; en.pop = 0; en.flash = 0; en.pulse = 0; en.boss = false; en.arch = ARCH.STANDARD; en.tele = 0; en.shotCd = 0;
  }
  foesAlive = 0;
  hideAllPanels();
  hideBossBar();
  armorMesh.count = 0;
  chevronMesh.count = 0;
  clearPickups();
  for (let i = 0; i < SHARDS; i++) { shardLife[i] = 0; shardMeshes[i].visible = false; }
  for (let t = 0; t < tierMesh.length; t++) tierMesh[t].count = 0;
  for (let d = 0; d < 8; d++) digitMesh[d].count = 0;
}
function spawnWave() {
  clearEnemies();
  const plan = hordePlan(wave);
  const bossWave = plan.boss;
  const fullRows = laneMode ? Math.ceil(plan.count / plan.cols) : waveRows(wave);
  const rows = bossWave && !laneMode ? Math.max(2, Math.floor(waveRows(wave) / 2)) : fullRows;
  const rnd = (() => {
    let a = (wave * 9973 + 17) >>> 0;
    return () => {
      a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
      return a / 4294967296;
    };
  })();
  const archState = { armored: 0, rushers: 0 };
  const rowGap = laneMode ? plan.gap : 1;
  const zFront = (laneMode ? 74 : 40) - (rows - 1) * rowGap;
  let n = 0;
  let elites = 0;
  for (let r = 0; r < rows; r++) {
    const stagger = r % 2 === 1;
    const rowN = laneMode ? Math.min(plan.cols, plan.count - n) : (stagger ? 5 : 6);
    const xs = laneMode ? (() => {
      const left = stagger ? -0.82 : -1.05, right = 3.4;
      const out = [];
      const step = rowN <= 1 ? 0 : (right - left) / (rowN - 1);
      for (let k = 0; k < rowN; k++) out.push(left + k * step);
      return out;
    })() : (stagger ? [-2.8, -1.4, 0, 1.4, 2.8] : [-3.5, -2.1, -0.7, 0.7, 2.1, 3.5]);
    const count = xs.length;
    for (let i = 0; i < count && n < MAX_E; i++) {
      const u = rnd();
      let tier = pickStandardTier(wave, r, rows, u, plan, elites, laneMode);
      if (tier === 2) elites++;
      const arch = pickArchetype(wave, r, rnd(), archState);
      if (arch === ARCH.RUSHER) tier = 0;
      if (arch === ARCH.ARMORED && tier < 1) tier = 1;
      const en = enemies[n++];
      en.active = true; en.pop = 0; en.flash = 0; en.pulse = 0; en.boss = false; en.arch = arch; en.tele = 0; en.shotCd = 0;
      en.tier = tier; en.maxHp = enemyMaxHp(tier, arch); en.hp = en.maxHp;
      en.spdMul = 1;
      en.x = xs[i];
      en.z = zFront + r * rowGap;
      if (laneMode) {
        en.x = Math.max(-1.3, Math.min(3.55, en.x + (rnd() * 2 - 1) * 0.16));
        en.z += (rnd() * 2 - 1) * 0.22;
        en.spdMul = 0.94 + rnd() * 0.12;
      }
    }
  }
  if (bossWave && n < MAX_E) {
    const en = enemies[n++];
    en.active = true; en.pop = 0; en.flash = 0; en.pulse = 0; en.boss = true; en.arch = ARCH.BOSS; en.tele = 0; en.shotCd = 1.6;
    en.tier = 3; en.maxHp = enemyMaxHp(3, ARCH.BOSS); en.hp = en.maxHp; en.spdMul = 1;
    en.x = laneMode ? 1.2 : 0;
    en.z = zFront + rows * rowGap;
  }
  foesAlive = n;
  hideAllPanels();
  if (laneMode) seedRail();
  else {
    barrierAlive = false;
    barrierGroup.visible = false;
    placePanel(panels[0], RAIL_X, 20, PLUS_TYPE);
  }
  layoutLanes();
  hideBanner();
  showWaveBanner(waveBannerText(wave, bossWaves), bossWave);
  if (bossWave) playBossAppear();
  syncEnemyDraw();
}
let leakHit = false;
function damageShooter(n) {
  if (gameOver || !v09On || !(n > 0)) return;
  let left = n;
  while (left > 0 && shield > 0) {
    const use = Math.min(shield, left);
    shield -= use;
    left -= use;
  }
  while (left > 0 && shooters > 0) {
    const i = shooters - 1;
    if (cannonHp[i] > left) {
      cannonHp[i] -= left;
      left = 0;
    } else {
      left -= Math.max(0, cannonHp[i]);
      cannonHp[i] = 0;
      shooters--;
    }
  }
  if (shooters <= 0 && cannonLevel > 1) {
    cannonLevel--;
    shooters = 4;
    for (let i = 0; i < 4; i++) fillCannonSlot(i);
    showLevelToast('LEVEL DOWN');
    try { playLevelChime(false); } catch (_) {}
    while (left > 0 && shooters > 0) {
      const i = shooters - 1;
      if (cannonHp[i] > left) {
        cannonHp[i] -= left;
        left = 0;
      } else {
        left -= Math.max(0, cannonHp[i]);
        cannonHp[i] = 0;
        shooters--;
      }
    }
  }
  let sum = 0;
  for (let i = 0; i < shooters; i++) sum += cannonHp[i];
  shooterHp = sum;
  hpFlash = 0.28;
  hurtFlash = 0.14;
  hurtGlow = 0.2;
  dmgPopN = n;
  dmgPop = 0.55;
  if (leakHit) playLeak();
  else playThud();
  leakHit = false;
  if (juice) {
    shake = Math.min(0.12, Math.max(shake, 0.08));
    jolt = Math.max(jolt, 0.07);
  }
  paintHud();
  if (shooters <= 0) {
    gameOver = true;
    waveWait = 0;
    showGameOver();
  }
}
function endWave() {
  if (gameOver) return;
  for (let i = 0; i < MAX_E; i++) enemies[i].active = false;
  foesAlive = 0;
  hideAllPanels();
  popped += waveClearBonus(wave, false);
  clearPickups();
  showWaveBanner('WAVE CLEAR', false);
  if (isBossWave(wave, bossWaves)) emitBossClearBurst(laneMode ? 1.2 : 0, 8);
  playWaveClear();
  noteBest();
  waveWait = 2;
  syncEnemyDraw();
}
function clearBullets() {
  count = 0;
  bulletMesh.count = 0;
}
function clearBoomFx() {
  shake = 0;
  boomKick = 0;
  jolt = 0;
  shockLife = 0;
  shock.visible = false;
  boomCoreLife = 0;
  boomCore.visible = false;
  boomLife.fill(0);
  boomBits.count = 0;
}
function restartV09() {
  gameOver = false;
  shooterHp = 100;
  resetSquad();
  wave = 1;
  waveWait = 0;
  hpFlash = 0;
  hurtFlash = 0;
  hurtGlow = 0;
  dmgPop = 0;
  clearBoomFx();
  clearBullets();
  clearPops();
  clearEnemyShots();
  popped = 0;
  popStreak = 0;
  lastPopAt = -10;
  chimeAt = 0;
  popQueueTime = 0;
  comboLeft = 0;
  hideCombo();
  powerState.kind = null;
  powerState.left = 0;
  paintPowerPill();
  clearPickups();
  hitStop = 0;
  pulseLeft = 0;
  paused = false;
  hidePauseOverlay();
  const over = document.getElementById('gameover');
  if (over) over.hidden = true;
  spawnWave();
  paintHud();
}
function breakBarrier(sx, sz) {
  barrierAlive = false;
  barrierHp = 0;
  barrierGroup.visible = false;
  if (sx == null) sx = RAIL_X;
  if (sz == null) sz = 22;
  playGlassGood();
  playBoom();
  previewRing.visible = false;
  if (juice) {
    shake = Math.min(0.14, Math.max(shake, 0.12));
    boomKick = Math.max(boomKick, 0.22);
  }
  showLevelToast('BOOM!');
  shock.visible = true;
  shock.position.set(sx, 0.07, -sz);
  shockLife = 0.42;
  shock.scale.setScalar(0.6);
  shock.material.opacity = 1;
  boomCore.visible = true;
  boomCore.position.set(sx, 1.15, -sz);
  boomCoreLife = 0.18;
  boomCore.scale.setScalar(0.25);
  boomCore.material.opacity = 1;
  emitBoomBits(sx, sz);
  let wipe = 0;
  for (let i = 0; i < MAX_E; i++) {
    const en = enemies[i];
    if (!en.active || en.pop > 0) continue;
    if (en.tier <= 1) {
      en.hp = 0;
      en.pop = 0.06 + (wipe % 8) * 0.04;
      en.popFrom = 0.7 + 0.3 * (1 / Math.max(1, en.maxHp));
      en.flash = 0.07;
      popped++;
      wipe++;
    } else {
      const frac = en.tier >= 3 ? 0.4 : 0.55;
      en.hp -= Math.max(4, Math.ceil(en.maxHp * frac));
      en.flash = 0.14;
      if (en.hp <= 0) {
        en.hp = 0;
        en.pop = 0.08;
        en.popFrom = 0.7 + 0.3 * (1 / Math.max(1, en.maxHp));
        popped++;
      }
    }
  }
  bombCharge = 0;
}
function shatterPanel(p) {
  const wasBomb = !!(p.type && p.type.bomb);
  if (!wasBomb) {
    if (p.type && p.type.good === false) playGlassBad();
    else playGlassGood();
  }
  const sx = p.x, sz = p.z;
  p.alive = false;
  p.group.visible = false;
  if (wasBomb) breakBarrier(sx, sz);
  else applyPlus();
  for (let i = 0; i < SHARDS; i++) {
    shardLife[i] = 0.42;
    shardMeshes[i].visible = true;
    shardMeshes[i].position.set(sx + (i - 2.5) * 0.18, 0.95, -sz);
    shardMeshes[i].rotation.z = i * 0.6;
    shardMeshes[i].material.opacity = 0.6;
    shardVX[i] = (i - 2.5) * 1.7;
    shardVY[i] = 1.5;
    shardVZ[i] = (i % 2 ? 1 : -1) * 0.8;
  }
  paintHud();
}
function updateShards(dt) {
  for (let i = 0; i < SHARDS; i++) {
    if (shardLife[i] <= 0) continue;
    shardLife[i] -= dt;
    const m = shardMeshes[i];
    if (shardLife[i] <= 0) { m.visible = false; continue; }
    m.position.x += shardVX[i] * dt;
    m.position.y += shardVY[i] * dt;
    m.position.z += shardVZ[i] * dt;
    shardVY[i] -= 4.5 * dt;
    m.rotation.z += dt * 6;
    m.material.opacity = Math.max(0, shardLife[i] / 0.42) * 0.65;
  }
}
function syncEnemyDraw() {
  const counts = [0, 0, 0, 0];
  const digits = [0, 0, 0, 0, 0, 0, 0, 0];
  armorMesh.count = 0;
  chevronMesh.count = 0;
  const h = window.innerHeight || 932;
  let boss = null;
  for (let i = 0; i < MAX_E; i++) {
    const en = enemies[i];
    if (!en.active || !v09On) continue;
    const popping = en.pop > 0 && en.pop <= 0.08;
    const shrink = en.pop > 0 ? (en.popFrom || 1) : (0.7 + 0.3 * (en.hp / en.maxHp));
    const archScale = en.arch === ARCH.RUSHER ? RUSHER_SCALE : 1;
    let sx = 1, sy = 1;
    if (popping) {
      const u = 1 - Math.max(en.pop, 0) / 0.08;
      if (u < 0.4) {
        const k = u / 0.4;
        sx = 1 + 0.38 * k;
        sy = 1 - 0.4 * k;
      } else {
        const k = (u - 0.4) / 0.6;
        sx = 1.38 - 0.5 * k;
        sy = 0.6 + 0.95 * k;
      }
    }
    if (en.pulse > 0 && en.pop <= 0) {
      const k = en.pulse / 0.07;
      sx *= 1 + 0.1 * k;
      sy *= 1 - 0.08 * k;
    }
    const bob = popping ? 0 : Math.sin(animT * 2.3 + i * 1.31) * 0.045;
    const sway = popping ? 0 : Math.sin(animT * 1.55 + i * 0.87) * 0.03;
    const tilt = popping ? 0 : Math.sin(animT * 1.55 + i * 0.87) * 0.1;
    const wob = en.flash > 0 ? Math.sin(animT * 36 + i * 1.7) * 0.14 * (en.flash / 0.12) : 0;
    const mesh = tierMesh[en.tier];
    const slot = counts[en.tier]++;
    const r = TIER_R[en.tier] * shrink * archScale;
    _dummy.position.set(en.x + wob + sway, r * 1.22 + bob, -en.z);
    _dummy.rotation.set(0, 0, wob * 0.8 + tilt);
    _dummy.scale.set(r * sx, r * sy, r * sx);
    _dummy.updateMatrix();
    mesh.setMatrixAt(slot, _dummy.matrix);
    _tint.copy(TIER_COLOR[en.tier]).lerp(FLASH_WHITE, popping ? 0.55 : Math.min(1, en.flash / 0.12));
    if (en.arch === ARCH.RUSHER) _tint.lerp(RUSHER_TINT, 0.78);
    if (en.arch === ARCH.ARMORED) _tint.lerp(ARMOR_INTACT, 0.18);
    if (powerIsActive(powerState, POWER.CRYO) && en.pop <= 0) _tint.lerp(FROST, 0.42);
    if (en.tele > 0) {
      const pulse = 0.45 + 0.55 * Math.sin(animT * 26);
      _tint.lerp(TELE_GLOW, pulse);
    }
    mesh.setColorAt(slot, _tint);
    if (en.arch === ARCH.ARMORED && en.pop <= 0) {
      const stage = armorCrackStage(en.hp, en.maxHp);
      const aslot = armorMesh.count;
      _dummy.position.set(en.x + wob + sway, r * 1.22 + bob, -en.z + 0.02);
      _dummy.rotation.set(0, 0, wob * 0.4);
      _dummy.scale.setScalar(r * (stage >= 2 ? 0.92 : 1.02));
      _dummy.updateMatrix();
      armorMesh.setMatrixAt(aslot, _dummy.matrix);
      _tint.copy(stage >= 2 ? ARMOR_BREAK : stage === 1 ? ARMOR_CRACK : ARMOR_INTACT);
      if (en.flash > 0) _tint.lerp(FLASH_WHITE, Math.min(1, en.flash / 0.12));
      armorMesh.setColorAt(aslot, _tint);
      armorMesh.count = aslot + 1;
    }
    if (en.arch === ARCH.RUSHER && en.pop <= 0) {
      const cslot = chevronMesh.count;
      _dummy.position.set(en.x, r * 2.05 + bob, -en.z + 0.12);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(Math.max(1.15, r * 3.1));
      _dummy.updateMatrix();
      chevronMesh.setMatrixAt(cslot, _dummy.matrix);
      chevronMesh.count = cslot + 1;
    }
    if (en.boss) boss = en;
    if (hpNumbers && en.pop <= 0 && en.hp >= 1 && en.hp <= 8) {
      const px = Math.abs(screenY(0, -en.z, h) - screenY(1, -en.z, h)) || 1;
      const worldH = Math.min(0.72, Math.max(0.42, 18 / px));
      const ds = worldH / 0.64;
      const dslot = digits[en.hp - 1]++;
      _dummy.position.set(en.x, r * 2.15 + worldH * 0.45, -en.z + 0.15);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(ds, ds, 1);
      _dummy.updateMatrix();
      digitMesh[en.hp - 1].setMatrixAt(dslot, _dummy.matrix);
    }
  }
  for (let t = 0; t < tierMesh.length; t++) {
    tierMesh[t].count = counts[t];
    tierMesh[t].instanceMatrix.needsUpdate = true;
    if (tierMesh[t].instanceColor) tierMesh[t].instanceColor.needsUpdate = true;
  }
  armorMesh.instanceMatrix.needsUpdate = true;
  if (armorMesh.instanceColor) armorMesh.instanceColor.needsUpdate = true;
  chevronMesh.instanceMatrix.needsUpdate = true;
  if (boss && boss.pop <= 0) syncBossBar(boss);
  else hideBossBar();
  for (let d = 0; d < 8; d++) {
    digitMesh[d].count = hpNumbers && v09On ? digits[d] : 0;
    digitMesh[d].instanceMatrix.needsUpdate = true;
  }
}
function syncEnemyTags() { syncEnemyDraw(); }
function tickBalloonPops(dt) {
  for (let i = 0; i < MAX_E; i++) {
    const en = enemies[i];
    if (!en.active || en.pop <= 0) continue;
    en.pop -= dt;
    if (en.pop <= 0) {
      burstBalloon(en);
      en.active = false;
      foesAlive--;
    }
  }
}
function updateEnemyFire(dt) {
  if (!enemyFire) return;
  if (largeCd > 0) largeCd = Math.max(0, largeCd - dt);
  let large = null;
  for (let i = 0; i < MAX_E; i++) {
    const en = enemies[i];
    if (!en.active || en.pop > 0) continue;
    if (en.tele > 0) {
      en.tele -= dt;
      if (en.tele <= 0) {
        en.tele = 0;
        if (en.boss) {
          spawnEnemyShot(en.x - 0.18, en.z, -1.15);
          spawnEnemyShot(en.x + 0.18, en.z, 1.15);
        } else spawnEnemyShot(en.x, en.z, 0);
      }
      continue;
    }
    if (en.boss) {
      en.shotCd -= dt;
      if (en.shotCd <= 0 && liveShots() < shotCap()) {
        en.tele = 0.45;
        en.shotCd = 3.2;
      }
    } else if (en.tier === 2 && !large) large = en;
  }
  if (large && largeCd <= 0 && liveShots() < shotCap()) {
    large.tele = 0.45;
    largeCd = 2.8;
  }
}
function updateEnemyShots(dt) {
  const xs = cannonXs(v09On ? shooters : 1, x);
  const xn = _cannonXn;
  for (let i = 0; i < SHOT_N; i++) {
    if (!shotOn[i]) continue;
    shotX[i] += shotVX[i] * dt;
    shotZ[i] -= SHOT_SPEED * dt;
    let hit = false;
    if (shotZ[i] <= 0.75) {
      for (let c = 0; c < xn; c++) {
        if (Math.abs(shotX[i] - xs[c]) <= 0.42) { hit = true; break; }
      }
    }
    if (hit) {
      shotOn[i] = 0;
      damageShooter(enemyShotDmg);
      if (gameOver) break;
      continue;
    }
    if (shotZ[i] <= 0) shotOn[i] = 0;
  }
  syncEnemyShots();
}
function updateV09(dt) {
  animT += dt;
  updateShards(dt);
  updatePops(dt);
  if (!v09On || !started) return;
  tickBalloonPops(dt);
  if (!gameOver) {
    updateEnemyFire(dt);
    updateEnemyShots(dt);
  }
  if (barrierAlive && laneMode) {
    const ratio = barrierMax > 0 ? Math.max(0, barrierHp) / barrierMax : 1;
    const heat = 1 - ratio;
    barrierMat.color.copy(BOMB_COLD).lerp(BOMB_MID, Math.min(1, heat * 1.35));
    barrierMat.emissive.copy(BOMB_COLD).lerp(BOMB_HOT, heat);
    barrierMat.emissiveIntensity = 0.28 + heat * 1.35;
    if (barrierFlash > 0) {
      barrierFlash = Math.max(0, barrierFlash - dt);
      barrierMat.emissive.lerp(FLASH_WHITE, barrierFlash / 0.12);
    }
    const pulse = Math.sin(animT * (2.2 + heat * 7));
    const s = 1 + (0.025 + heat * 0.05) * pulse;
    barrierBody.scale.set(s, s * 1.12, s);
    sparkMat.opacity = 0.4 + 0.6 * Math.abs(Math.sin(animT * (16 + heat * 22)));
    prizeBadge.position.y = 2.45 + Math.sin(animT * 2.1) * 0.1;
    prizeBadge.lookAt(camera.position);
    if (ratio < 0.3) {
      previewRing.visible = true;
      const u = 0.55 + 0.45 * Math.sin(animT * 3.4);
      previewRing.scale.setScalar(1.5 + u * 2.6);
      previewRing.material.opacity = 0.16 + 0.28 * u;
    } else previewRing.visible = false;
  } else if (barrierFlash > 0) barrierFlash = Math.max(0, barrierFlash - dt);
  if (shockLife > 0) {
    shockLife -= dt;
    const u = 1 - Math.max(0, shockLife) / 0.42;
    shock.scale.setScalar(0.6 + u * 14.8);
    shock.material.opacity = Math.max(0, (1 - u) * (0.25 + 0.75 * (1 - u)));
    if (shockLife <= 0) shock.visible = false;
  }
  if (boomCoreLife > 0) {
    boomCoreLife -= dt;
    const u = 1 - Math.max(0, boomCoreLife) / 0.18;
    boomCore.scale.setScalar(0.25 + u * 2.15);
    boomCore.material.opacity = Math.max(0, 1 - u * u);
    if (boomCoreLife <= 0) boomCore.visible = false;
  }
  updateBoomBits(dt);
  if (bannerLeft > 0) {
    bannerLeft -= dt;
    if (bannerLeft <= 0) hideBanner();
  }
  if (waveBannerLeft > 0) {
    waveBannerLeft -= dt;
    if (waveBannerLeft <= 0.28 && waveBanner && !waveBanner.hidden) waveBanner.className = waveBanner.className.indexOf('boss') >= 0 ? 'fade boss' : 'fade';
    if (waveBannerLeft <= 0) hideWaveBanner();
  }
  if (comboLeft > 0) {
    comboLeft -= dt;
    paintCombo();
  }
  tickPower(powerState, dt);
  paintPowerPill();
  updatePickups(dt);
  updateCallouts(dt);
  syncLaneHighlight();
  if (gameOver) { syncEnemyDraw(); return; }
  if (waveWait > 0) {
    waveWait -= dt;
    if (waveWait <= 0) {
      wave++;
      spawnWave();
      paintHud();
    }
    syncEnemyDraw();
    return;
  }
  const spd = waveSpeed();
  for (let i = 0; i < MAX_E; i++) {
    const en = enemies[i];
    if (!en.active) continue;
    if (en.pop > 0) continue;
    en.z -= spd * TIER_SLOW[en.tier] * balloonSpeedMul(en.arch, en.spdMul || 1) * balloonChillMul(powerState) * dt;
    if (en.flash > 0) en.flash = Math.max(0, en.flash - dt);
    if (en.pulse > 0) en.pulse = Math.max(0, en.pulse - dt);
    if (en.z <= 0.5) {
      en.active = false;
      foesAlive--;
      gateFlash = 0.22;
      leakHit = true;
      damageShooter(leakDamage(en.arch, en.tier));
      if (gameOver) { syncEnemyDraw(); return; }
    }
  }
  for (let i = 0; i < panels.length; i++) {
    const p = panels[i];
    if (!p.alive) continue;
    p.z -= spd * dt;
    if (p.z <= 0.5) { p.alive = false; p.group.visible = false; }
    else p.group.position.set(p.x, 0.9, -p.z);
  }
  if (laneMode && started && !gameOver) maintainRail();
  syncEnemyDraw();
  if (!gameOver && foesAlive <= 0 && waveWait <= 0) endWave();
}
banner.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
banner.addEventListener('click', (e) => {
  e.stopPropagation();
  if (gameOver) restartV09();
});
const againBtn = document.getElementById('go-again');
againBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
againBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  restartV09();
});
function paintStartCard() {
  const row = document.getElementById('start-best');
  const num = document.getElementById('start-best-n');
  const scoreEl = document.getElementById('start-best-score');
  if (!row) return;
  row.hidden = false;
  if (num) num.textContent = String(bestWave);
  if (scoreEl) scoreEl.textContent = String(bestScore);
}
function hidePauseOverlay() {
  const el = document.getElementById('pause');
  if (el) el.hidden = true;
}
function showPauseOverlay() {
  const el = document.getElementById('pause');
  const waveEl = document.getElementById('pause-wave');
  if (waveEl) waveEl.textContent = String(wave);
  if (el) el.hidden = false;
}
function setPaused(on) {
  if (!started || gameOver) on = false;
  paused = !!on;
  const hintEl = document.getElementById('hint');
  if (paused) {
    activeId = null;
    showPauseOverlay();
    if (hintEl) hintEl.hidden = true;
  } else {
    hidePauseOverlay();
    if (hintEl && started && !gameOver) hintEl.hidden = false;
  }
  paintPauseBtn();
}
function paintPauseBtn() {
  const btn = document.getElementById('pause-btn');
  if (!btn) return;
  btn.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
  btn.title = paused ? 'Resume' : 'Pause';
}
function paintMuteBtn() {
  const btn = document.getElementById('mute-btn');
  const onIcon = document.getElementById('mute-on');
  const offIcon = document.getElementById('mute-off');
  if (!btn) return;
  btn.setAttribute('aria-pressed', soundOn ? 'false' : 'true');
  btn.setAttribute('aria-label', soundOn ? 'Mute' : 'Unmute');
  btn.title = soundOn ? 'Mute' : 'Unmute';
  if (onIcon) onIcon.hidden = !soundOn;
  if (offIcon) offIcon.hidden = soundOn;
}
function setSoundOn(on) {
  soundOn = !!on;
  if (inSound) inSound.checked = soundOn;
  persistTune();
  paintMuteBtn();
  if (soundOn) unlockAudio();
}
let comboLeft = 0;
const comboEl = document.getElementById('combo');
function hideCombo() {
  comboLeft = 0;
  if (!comboEl) return;
  comboEl.hidden = true;
  comboEl.style.opacity = '0';
}
function paintCombo() {
  if (!comboEl) return;
  if (comboLeft <= 0 || popStreak < 3) {
    hideCombo();
    return;
  }
  comboEl.hidden = false;
  comboEl.textContent = 'COMBO x' + popStreak + '  ×' + comboMultiplier(popStreak);
  comboEl.style.opacity = String(Math.min(1, comboLeft / 0.18));
}
function notePopStreak() {
  const now = performance.now() / 1000;
  const gap = now - lastPopAt;
  popStreak = nextComboStreak(popStreak, gap);
  lastPopAt = now;
  if (popStreak >= 3) {
    comboLeft = 0.7;
    paintCombo();
  }
}
function beginGame() {
  if (started) return;
  started = true;
  const overlay = document.getElementById('start');
  if (overlay) overlay.hidden = true;
  const hintEl = document.getElementById('hint');
  if (hintEl) hintEl.hidden = false;
  unlockAudio();
  if (v09On) restartV09();
  else paintHud();
}
paintStartCard();
const startBtn = document.getElementById('start-play');
if (startBtn) {
  startBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  startBtn.addEventListener('pointerup', (e) => { e.stopPropagation(); beginGame(); });
  startBtn.addEventListener('click', (e) => { e.stopPropagation(); beginGame(); });
}
document.addEventListener('keydown', (e) => {
  if (started) return;
  if (e.key !== ' ' && e.key !== 'Enter') return;
  const t = e.target;
  if (t && t.closest && t.closest('#tune-panel, #actions')) return;
  e.preventDefault();
  beginGame();
});
const levelToast = document.getElementById('level-toast');
let toastLeft = 0;
function showLevelToast(text) {
  levelToast.textContent = text;
  levelToast.hidden = false;
  toastLeft = 0.8;
}

// 1-unit lineup marker (Unity z=6). Off until the TUNE checkbox is enabled.
const MARKER_IDLE = 0xfff4c2, MARKER_OK = 0x3dff7a;
const marker = new THREE.Mesh(new THREE.BoxGeometry(1, 0.05, 0.28),
  new THREE.MeshBasicMaterial({ color: MARKER_IDLE }));
marker.position.set(0, 0.04, -6);
marker.visible = false;
scene.add(marker);
let markerOn = false, markerX = 0, markerHold = 0, markerAge = 0, markerGreen = 0;
let markerLast = null, markerSum = 0, markerN = 0;
function placeMarker() {
  markerX = Math.random() * 6 - 3;
  marker.position.x = markerX;
  marker.position.z = -6;
  markerHold = 0;
  markerAge = 0;
  markerGreen = 0;
  marker.material.color.setHex(MARKER_IDLE);
  marker.visible = true;
}
function updateMarker(dt) {
  if (!markerOn) return;
  if (markerGreen > 0) {
    markerGreen -= dt;
    if (markerGreen <= 0) placeMarker();
    return;
  }
  markerAge += dt;
  if (Math.abs(x - markerX) <= 0.5) {
    markerHold += dt;
    if (markerHold >= 0.3) {
      markerLast = markerAge;
      markerSum += markerAge;
      markerN += 1;
      marker.material.color.setHex(MARKER_OK);
      markerGreen = 0.4;
      paintHud();
    }
  } else markerHold = 0;
}

// Gates. '+' and 'x' are cyan (good); '-' is red (bad). One mesh each, punch state is a number.
const GATE_H = 2, GATE_D = 0.2, GATE_Y = 1, GATE_SPREAD = 0.35;
const TRACK_LIM = CFG.track.width / 2;
let gateFx = true;
let m2On = false;
let v09On = true;
let enemySpeed = 4;
let hpNumbers = false;
let soundOn = true;
let popVol = 1, chimeVol = 1;

// Synthesised pops. No sample files. The context stays suspended until the first tap (iOS).
let audioCtx = null;
let masterBus = null;
let popQueueTime = 0;
let silentBuf = null;
let chimeNoise = null;
const puffNoise = [null, null, null];
let chimeAt = 0;
const audioStateEl = document.getElementById('audio-state');
const audioResultEl = document.getElementById('audio-result');
let lastAudioError = '';
function noteAudioError(err) {
  const name = err && err.name ? err.name : 'Error';
  const msg = err && err.message ? err.message : String(err || 'audio error');
  lastAudioError = (name + ': ' + msg).slice(0, 180);
  if (audioResultEl) audioResultEl.textContent = lastAudioError;
}
function noteAudioOk() {
  lastAudioError = '';
  if (audioResultEl) audioResultEl.textContent = 'OK';
}
function paintAudioState() {
  if (!audioStateEl) return;
  const st = !audioCtx ? 'none' : (audioCtx.state || 'unknown');
  audioStateEl.textContent = 'Audio: ' + st;
}
function audibleVol(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  return n > 0 ? n : 0;
}
function ensureBus() {
  if (masterBus || !audioCtx) return;
  try {
    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 8;
    comp.ratio.value = 8;
    comp.attack.value = 0.002;
    comp.release.value = 0.06;
    comp.connect(audioCtx.destination);
    masterBus = comp;
  } catch (_) {
    masterBus = audioCtx.destination;
  }
}
function releaseOnEnd(node, extras) {
  if (!node) return;
  node.onended = () => {
    try { node.disconnect(); } catch (_) {}
    if (extras) {
      for (let i = 0; i < extras.length; i++) {
        try { extras[i].disconnect(); } catch (_) {}
      }
    }
    node.onended = null;
  };
}
function playSilence() {
  if (!audioCtx) return;
  try {
    if (!silentBuf) {
      const rate = audioCtx.sampleRate || 44100;
      const len = Math.max(1, Math.floor(rate * 0.05));
      silentBuf = audioCtx.createBuffer(1, len, rate);
    }
    const src = audioCtx.createBufferSource();
    src.buffer = silentBuf;
    src.connect(audioCtx.destination);
    if (masterBus && masterBus !== audioCtx.destination) src.connect(masterBus);
    releaseOnEnd(src);
    src.start(0);
  } catch (_) {}
}
function unlockAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) { paintAudioState(); return Promise.resolve(); }
  let resumeP = Promise.resolve();
  try {
    if (!audioCtx) {
      audioCtx = new AC();
      audioCtx.addEventListener('statechange', () => {
        paintAudioState();
        const st = audioCtx.state;
        if (st === 'suspended' || st === 'interrupted') {
          const again = audioCtx.resume();
          if (again && again.then) again.then(() => playSilence()).catch((err) => noteAudioError(err));
        }
      });
    }
    ensureBus();
    const st = audioCtx.state;
    if (st === 'suspended' || st === 'interrupted') {
      const pending = audioCtx.resume();
      if (pending && pending.then) resumeP = pending;
    }
    playSilence();
  } catch (err) { noteAudioError(err); }
  paintAudioState();
  return resumeP.then(() => {
    playSilence();
    paintAudioState();
  }).catch((err) => { noteAudioError(err); paintAudioState(); });
}
function noiseBuffer(dur, power) {
  const rate = audioCtx.sampleRate || 44100;
  const len = Math.max(1, Math.floor(rate * dur));
  const buf = audioCtx.createBuffer(1, len, rate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, power);
  return buf;
}
const voiceUntil = [];
function reserveVoice(until) {
  const now = audioCtx.currentTime;
  let live = 0;
  if (voiceUntil.length > 24) {
    const kept = [];
    for (let i = 0; i < voiceUntil.length; i++) if (voiceUntil[i] > now) kept.push(voiceUntil[i]);
    voiceUntil.length = 0;
    for (let i = 0; i < kept.length; i++) voiceUntil.push(kept[i]);
    live = voiceUntil.length;
  } else {
    for (let i = 0; i < voiceUntil.length; i++) if (voiceUntil[i] > now) live++;
  }
  if (live >= 8) return false;
  voiceUntil.push(until);
  return true;
}
function futureTime(t, minAhead) {
  const now = audioCtx.currentTime;
  const ahead = minAhead > 0 ? minAhead : 0.001;
  return Math.max(Number.isFinite(t) ? t : now, now + ahead);
}
function safeExp(param, value, time) {
  const v = value > 0.0001 ? value : 0.0001;
  param.exponentialRampToValueAtTime(v, futureTime(time, 0.001));
}
function rampGain(param, t, peak, attack, end) {
  const t0 = futureTime(t, 0);
  const up = Math.max(attack > 0 ? attack : 0, 0.005);
  const dn = Math.max(end > up ? end : up + 0.02, up + 0.02);
  if (!(peak > 0.0001)) {
    try { param.setValueAtTime(0, t0); } catch (err) { noteAudioError(err); }
    return;
  }
  try {
    param.setValueAtTime(0.0001, t0);
    param.exponentialRampToValueAtTime(peak, t0 + up);
    param.exponentialRampToValueAtTime(0.0001, t0 + dn);
  } catch (err) {
    noteAudioError(err);
    try {
      param.cancelScheduledValues(t0);
      param.setValueAtTime(peak, t0);
      param.linearRampToValueAtTime(0.0001, t0 + dn);
    } catch (err2) { noteAudioError(err2); }
  }
}
const BLOOP = [
  { f0: 700, f1: 250, dur: 0.12, peak: 0.42, puff: 0.10, puffPeak: 0.11 },
  { f0: 520, f1: 180, dur: 0.14, peak: 0.46, puff: 0.11, puffPeak: 0.12 },
  { f0: 380, f1: 120, dur: 0.18, peak: 0.50, puff: 0.13, puffPeak: 0.14 },
];
let popStreak = 0;
let lastPopAt = -10;
let bossHitAt = 0;
let lastBoltDmg = 0;
function audioReady() {
  return !!(soundOn && audioCtx && masterBus && audioCtx.state === 'running');
}
function playPop(tier) {
  try {
    if (!audioReady()) return false;
    const now = audioCtx.currentTime;
    const t = Math.max(now, popQueueTime);
    if (t - now > 0.1) return false;
    const idx = BLOOP[tier] ? tier : 0;
    const spec = BLOOP[idx];
    if (!reserveVoice(t + spec.dur + 0.05)) return false;
    popQueueTime = t + 0.028;
    const pitch = (0.9 + Math.random() * 0.2 + Math.min(0.28, popStreak * 0.018)) * comboHarmonicPitch(popStreak);
    const vol = audibleVol(popVol);
    if (!puffNoise[idx]) puffNoise[idx] = noiseBuffer(spec.puff, 1.2);
    const osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(Math.max(1, spec.f0 * pitch), futureTime(t, 0));
    safeExp(osc.frequency, spec.f1 * pitch, t + spec.dur);
    const oGain = audioCtx.createGain();
    rampGain(oGain.gain, t, spec.peak * vol, 0.008, spec.dur);
    osc.connect(oGain);
    oGain.connect(masterBus);
    const startAt = futureTime(t, 0);
    releaseOnEnd(osc, [oGain]);
    osc.start(startAt);
    osc.stop(startAt + spec.dur + 0.02);
    const src = audioCtx.createBufferSource();
    src.buffer = puffNoise[idx];
    const lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.max(1, 1200 * pitch), startAt);
    lp.Q.setValueAtTime(0.707, startAt);
    const nGain = audioCtx.createGain();
    rampGain(nGain.gain, t, spec.puffPeak * vol, 0.006, spec.puff);
    src.connect(lp);
    lp.connect(nGain);
    nGain.connect(masterBus);
    releaseOnEnd(src, [lp, nGain]);
    src.start(startAt);
    src.stop(startAt + spec.puff + 0.02);
    if (popStreak >= 3) {
      const harm = audioCtx.createOscillator();
      const hGain = audioCtx.createGain();
      harm.type = 'sine';
      harm.frequency.setValueAtTime(Math.max(1, spec.f0 * pitch * 1.5), startAt);
      safeExp(harm.frequency, spec.f1 * pitch * 1.48, t + spec.dur);
      rampGain(hGain.gain, t, spec.peak * vol * 0.22, 0.008, spec.dur);
      harm.connect(hGain);
      hGain.connect(masterBus);
      releaseOnEnd(harm, [hGain]);
      harm.start(startAt);
      harm.stop(startAt + spec.dur + 0.02);
    }
    return true;
  } catch (err) {
    noteAudioError(err);
    return false;
  }
}
function playPowerChime(kind) {
  try {
    if (!audioReady()) return;
    const now = audioCtx.currentTime;
    if (!reserveVoice(now + 0.36)) return;
    const notes = kind === POWER.CRYO ? [784, 1174] : kind === POWER.PIERCE ? [659, 988] : [523, 784, 1046];
    for (let i = 0; i < notes.length; i++) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const t = now + i * 0.05;
      osc.type = kind === POWER.CRYO ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(notes[i], futureTime(t, 0));
      safeExp(osc.frequency, notes[i] * (kind === POWER.CRYO ? 1.04 : 1.01), t + 0.16);
      rampGain(gain.gain, t, kind === POWER.CRYO ? 0.16 * audibleVol(chimeVol) : 0.18, 0.01, 0.18);
      osc.connect(gain);
      gain.connect(masterBus);
      const startAt = futureTime(t, 0);
      releaseOnEnd(osc, [gain]);
      osc.start(startAt);
      osc.stop(startAt + 0.2);
    }
  } catch (err) { noteAudioError(err); }
}
function playLevelChime(up) {
  try {
    if (!audioReady()) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const harm = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const harmGain = audioCtx.createGain();
    if (up) {
      osc.type = 'sine';
      harm.type = 'sine';
      osc.frequency.setValueAtTime(523, futureTime(now, 0));
      safeExp(osc.frequency, 1046, now + 0.16);
      harm.frequency.setValueAtTime(784, futureTime(now, 0));
      safeExp(harm.frequency, 1568, now + 0.16);
      rampGain(gain.gain, now, 0.28, 0.02, 0.22);
      rampGain(harmGain.gain, now, 0.12, 0.02, 0.22);
    } else {
      osc.type = 'triangle';
      harm.type = 'sine';
      osc.frequency.setValueAtTime(240, futureTime(now, 0));
      safeExp(osc.frequency, 110, now + 0.14);
      harm.frequency.setValueAtTime(180, futureTime(now, 0));
      safeExp(harm.frequency, 90, now + 0.14);
      rampGain(gain.gain, now, 0.16, 0.012, 0.16);
      rampGain(harmGain.gain, now, 0.06, 0.012, 0.16);
    }
    osc.connect(gain);
    harm.connect(harmGain);
    gain.connect(masterBus);
    harmGain.connect(masterBus);
    const startAt = futureTime(now, 0);
    releaseOnEnd(osc, [gain]);
    releaseOnEnd(harm, [harmGain]);
    osc.start(startAt);
    harm.start(startAt);
    const stopAt = startAt + (up ? 0.24 : 0.18);
    osc.stop(stopAt);
    harm.stop(stopAt);
  } catch (err) { noteAudioError(err); }
}
function playBossAppear() {
  try {
    if (!audioReady()) return;
    const now = audioCtx.currentTime;
    if (!reserveVoice(now + 0.55)) return;
    const osc = audioCtx.createOscillator();
    const harm = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const harmGain = audioCtx.createGain();
    osc.type = 'triangle';
    harm.type = 'sine';
    osc.frequency.setValueAtTime(98, futureTime(now, 0));
    safeExp(osc.frequency, 146, now + 0.28);
    harm.frequency.setValueAtTime(196, futureTime(now, 0));
    safeExp(harm.frequency, 294, now + 0.32);
    rampGain(gain.gain, now, 0.12, 0.02, 0.42);
    rampGain(harmGain.gain, now, 0.16, 0.03, 0.4);
    osc.connect(gain);
    harm.connect(harmGain);
    gain.connect(masterBus);
    harmGain.connect(masterBus);
    const startAt = futureTime(now, 0);
    releaseOnEnd(osc, [gain]);
    releaseOnEnd(harm, [harmGain]);
    osc.start(startAt);
    harm.start(startAt);
    osc.stop(startAt + 0.46);
    harm.stop(startAt + 0.44);
  } catch (err) { noteAudioError(err); }
}
function playBossChime() {
  try {
    if (!audioReady()) return;
    const now = audioCtx.currentTime;
    if (!reserveVoice(now + 0.42)) return;
    const notes = [523, 659, 784];
    for (let i = 0; i < notes.length; i++) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const t = now + i * 0.07;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(notes[i], futureTime(t, 0));
      safeExp(osc.frequency, notes[i] * 1.02, t + 0.16);
      rampGain(gain.gain, t, 0.22, 0.012, 0.18);
      osc.connect(gain);
      gain.connect(masterBus);
      const startAt = futureTime(t, 0);
      releaseOnEnd(osc, [gain]);
      osc.start(startAt);
      osc.stop(startAt + 0.2);
    }
  } catch (err) { noteAudioError(err); }
}
function playBossPop() {
  playPop(2);
  playBossChime();
  try {
    if (!audioReady()) return;
    const now = audioCtx.currentTime;
    if (!reserveVoice(now + 0.28)) return;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, futureTime(now, 0));
    safeExp(osc.frequency, 38, now + 0.2);
    rampGain(gain.gain, now, 0.34 * audibleVol(popVol), 0.008, 0.24);
    osc.connect(gain);
    gain.connect(masterBus);
    const startAt = futureTime(now, 0);
    releaseOnEnd(osc, [gain]);
    osc.start(startAt);
    osc.stop(startAt + 0.26);
  } catch (err) { noteAudioError(err); }
}
function playBossHit() {
  try {
    if (!audioReady()) return false;
    const now = audioCtx.currentTime;
    if (now < bossHitAt) return false;
    if (!reserveVoice(now + 0.12)) return false;
    bossHitAt = now + 0.07;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(168, futureTime(now, 0));
    safeExp(osc.frequency, 78, now + 0.08);
    rampGain(gain.gain, now, 0.14 * audibleVol(popVol), 0.006, 0.1);
    osc.connect(gain);
    gain.connect(masterBus);
    const startAt = futureTime(now, 0);
    releaseOnEnd(osc, [gain]);
    osc.start(startAt);
    osc.stop(startAt + 0.12);
    return true;
  } catch (err) {
    noteAudioError(err);
    return false;
  }
}
function playMergeFanfare(level) {
  try {
    if (!audioReady()) return;
    const now = audioCtx.currentTime;
    if (!reserveVoice(now + 0.46)) return;
    const lv = Math.max(2, Math.min(3, level | 0));
    const notes = lv >= 3 ? [523, 659, 784, 1046] : [523, 659, 784];
    for (let i = 0; i < notes.length; i++) {
      const osc = audioCtx.createOscillator();
      const harm = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const harmGain = audioCtx.createGain();
      const t = now + i * 0.07;
      osc.type = 'sine';
      harm.type = 'sine';
      osc.frequency.setValueAtTime(notes[i], futureTime(t, 0));
      harm.frequency.setValueAtTime(notes[i] * 2, futureTime(t, 0));
      rampGain(gain.gain, now + i * 0.07, 0.2, 0.012, 0.2);
      rampGain(harmGain.gain, now + i * 0.07, 0.07, 0.012, 0.18);
      osc.connect(gain);
      harm.connect(harmGain);
      gain.connect(masterBus);
      harmGain.connect(masterBus);
      const startAt = futureTime(t, 0);
      releaseOnEnd(osc, [gain]);
      releaseOnEnd(harm, [harmGain]);
      osc.start(startAt);
      harm.start(startAt);
      osc.stop(startAt + 0.22);
      harm.stop(startAt + 0.2);
    }
  } catch (err) { noteAudioError(err); }
}
function playLeak() {
  try {
    if (!audioReady()) return false;
    const now = audioCtx.currentTime;
    if (!reserveVoice(now + 0.28)) return false;
    const tones = [392, 294];
    for (let i = 0; i < tones.length; i++) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const t = now + i * 0.09;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(tones[i], futureTime(t, 0));
      safeExp(osc.frequency, tones[i] * 0.72, t + 0.12);
      rampGain(gain.gain, t, 0.16, 0.01, 0.14);
      osc.connect(gain);
      gain.connect(masterBus);
      const startAt = futureTime(t, 0);
      releaseOnEnd(osc, [gain]);
      osc.start(startAt);
      osc.stop(startAt + 0.16);
    }
    return true;
  } catch (err) {
    noteAudioError(err);
    return false;
  }
}
function playWaveClear() {
  try {
    if (!audioReady()) return;
    const now = audioCtx.currentTime;
    if (!reserveVoice(now + 0.55)) return;
    const notes = [523, 659, 784];
    for (let i = 0; i < notes.length; i++) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(notes[i], futureTime(now, 0));
      rampGain(gain.gain, now, 0.12, 0.03, 0.48);
      osc.connect(gain);
      gain.connect(masterBus);
      const startAt = futureTime(now, 0);
      releaseOnEnd(osc, [gain]);
      osc.start(startAt);
      osc.stop(startAt + 0.52);
    }
  } catch (err) { noteAudioError(err); }
}
let boomNoise = null;
function playBoom() {
  try {
    if (!audioReady()) return false;
    const now = audioCtx.currentTime;
    if (!reserveVoice(now + 0.36)) return false;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(148, futureTime(now, 0));
    safeExp(osc.frequency, 40, now + 0.24);
    rampGain(gain.gain, now, 0.46, 0.008, 0.3);
    osc.connect(gain);
    gain.connect(masterBus);
    const startAt = futureTime(now, 0);
    releaseOnEnd(osc, [gain]);
    osc.start(startAt);
    osc.stop(startAt + 0.34);
    if (!boomNoise) boomNoise = noiseBuffer(0.18, 1.15);
    const src = audioCtx.createBufferSource();
    src.buffer = boomNoise;
    const lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(380, startAt);
    lp.Q.setValueAtTime(0.7, startAt);
    const nGain = audioCtx.createGain();
    rampGain(nGain.gain, now, 0.32, 0.006, 0.16);
    src.connect(lp);
    lp.connect(nGain);
    nGain.connect(masterBus);
    releaseOnEnd(src, [lp, nGain]);
    src.start(startAt);
    src.stop(startAt + 0.2);
    return true;
  } catch (err) {
    noteAudioError(err);
    return false;
  }
}
function playThud() {
  try {
    if (!audioReady()) return false;
    const now = audioCtx.currentTime;
    if (!reserveVoice(now + 0.16)) return false;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, futureTime(now, 0));
    safeExp(osc.frequency, 72, now + 0.1);
    rampGain(gain.gain, now, 0.16, 0.008, 0.12);
    osc.connect(gain);
    gain.connect(masterBus);
    const startAt = futureTime(now, 0);
    releaseOnEnd(osc, [gain]);
    osc.start(startAt);
    osc.stop(startAt + 0.14);
    return true;
  } catch (err) {
    noteAudioError(err);
    return false;
  }
}
const CHIME_PARTIALS = [
  { f: 523, peak: 0.090, decay: 0.45 },
  { f: 1052, peak: 0.045, decay: 0.35 },
  { f: 1443, peak: 0.020, decay: 0.28 },
];
function playGlassGood() { return playGlass(true); }
function playGlassBad() {
  try {
    if (!audioReady()) return false;
    const now = audioCtx.currentTime;
    if (now < chimeAt) return false;
    if (!reserveVoice(now + 0.28)) return false;
    chimeAt = now + 0.22;
    const vol = audibleVol(chimeVol);
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, futureTime(now, 0));
    safeExp(osc.frequency, 92, now + 0.14);
    rampGain(gain.gain, now, 0.18 * vol, 0.008, 0.16);
    osc.connect(gain);
    gain.connect(masterBus);
    const startAt = futureTime(now, 0);
    releaseOnEnd(osc, [gain]);
    osc.start(startAt);
    osc.stop(startAt + 0.18);
    if (!chimeNoise) chimeNoise = noiseBuffer(0.08, 1.8);
    const src = audioCtx.createBufferSource();
    src.buffer = chimeNoise;
    const hp = audioCtx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(900, startAt);
    hp.Q.setValueAtTime(0.7, startAt);
    const nGain = audioCtx.createGain();
    rampGain(nGain.gain, now, 0.05 * vol, 0.004, 0.07);
    src.connect(hp);
    hp.connect(nGain);
    nGain.connect(masterBus);
    releaseOnEnd(src, [hp, nGain]);
    src.start(startAt);
    src.stop(startAt + 0.09);
    return true;
  } catch (err) {
    noteAudioError(err);
    return false;
  }
}
function playGlass(good) {
  try {
    if (!audioReady()) return false;
    if (good === false) return playGlassBad();
    const now = audioCtx.currentTime;
    if (now < chimeAt) return false;
    if (!reserveVoice(now + 0.52)) return false;
    chimeAt = now + 0.4;
    const vol = audibleVol(chimeVol);
    if (!chimeNoise) chimeNoise = noiseBuffer(0.08, 1.8);
    const src = audioCtx.createBufferSource();
    src.buffer = chimeNoise;
    const bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1500, futureTime(now, 0));
    bp.Q.setValueAtTime(0.8, futureTime(now, 0));
    const lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200, futureTime(now, 0));
    lp.Q.setValueAtTime(0.707, futureTime(now, 0));
    const nGain = audioCtx.createGain();
    rampGain(nGain.gain, now, 0.028 * vol, 0.010, 0.08);
    src.connect(bp);
    bp.connect(lp);
    lp.connect(nGain);
    nGain.connect(masterBus);
    const startAt = futureTime(now, 0);
    releaseOnEnd(src, [bp, lp, nGain]);
    src.start(startAt);
    src.stop(startAt + 0.10);
    for (let i = 0; i < CHIME_PARTIALS.length; i++) {
      const p = CHIME_PARTIALS[i];
      const osc = audioCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.f, startAt);
      safeExp(osc.frequency, p.f * 0.97, now + p.decay);
      const gain = audioCtx.createGain();
      rampGain(gain.gain, now, p.peak * vol, 0.006, p.decay);
      osc.connect(gain);
      gain.connect(masterBus);
      releaseOnEnd(osc, [gain]);
      osc.start(startAt);
      const stopAt = i === 0 ? 0.50 : p.decay + 0.02;
      osc.stop(startAt + stopAt);
    }
    return true;
  } catch (err) {
    noteAudioError(err);
    return false;
  }
}
let testSoundAt = 0;
function testSound() {
  const stamp = performance.now();
  if (stamp - testSoundAt < 280) return;
  testSoundAt = stamp;
  const finish = () => {
    const keepPop = popVol;
    const keepChime = chimeVol;
    if (!(audibleVol(popVol) > 0)) popVol = 1;
    if (!(audibleVol(chimeVol) > 0)) chimeVol = 1;
    chimeAt = 0;
    const bloop = playPop(1);
    const chime = playGlassGood();
    popVol = keepPop;
    chimeVol = keepChime;
    paintAudioState();
    if (lastAudioError) return;
    if (audioCtx && audioCtx.state === 'running' && bloop && chime) noteAudioOk();
    else if (audioResultEl) audioResultEl.textContent = 'Audio: ' + (audioCtx ? audioCtx.state : 'none');
  };
  const pending = unlockAudio();
  if (pending && pending.then) pending.then(finish).catch((err) => noteAudioError(err));
  else finish();
}
function onAudioGesture() { unlockAudio(); }
for (const ev of ['touchstart', 'pointerdown', 'pointerup', 'touchend']) {
  document.addEventListener(ev, onAudioGesture, true);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (started && !gameOver) setPaused(true);
    return;
  }
  unlockAudio();
});
const testSoundBtn = document.getElementById('test-sound');
if (testSoundBtn) {
  testSoundBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); testSound(); });
  testSoundBtn.addEventListener('click', (e) => { e.stopPropagation(); testSound(); });
}
paintAudioState();
function labelTexture(text) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  g.font = '900 200px system-ui, -apple-system, Helvetica, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 18; g.strokeStyle = '#0b2a5b'; g.strokeText(text, 256, 140);
  g.fillStyle = '#ffffff'; g.fillText(text, 256, 140);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function makeGate(op, value, good) {
  const baseHex = good ? 0x7cc8ff : 0xff5a32;
  const edgeHex = good ? 0xd8f0ff : 0xffc7a8;
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: baseHex, transparent: true, opacity: 0.38, depthWrite: false });
  const panel = new THREE.Mesh(new THREE.BoxGeometry(3.5, GATE_H, GATE_D), mat);
  group.add(panel);
  group.add(new THREE.LineSegments(new THREE.EdgesGeometry(panel.geometry), new THREE.LineBasicMaterial({ color: edgeHex })));
  const lab = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2),
    new THREE.MeshBasicMaterial({ map: labelTexture(op + value), transparent: true, depthWrite: false }));
  lab.position.set(0, 0.05, GATE_D / 2 + 0.02);
  lab.renderOrder = 2;
  group.add(lab);
  scene.add(group);
  return {
    op, value, good, group, mat, lab,
    base: new THREE.Color(baseHex), flash: new THREE.Color(good ? 0xffffff : 0xffe4d6),
    x: 0, z: 12, w: 3.5, x0: 0, x1: 0, z0: 0, z1: 0,
    bit: 0, active: false, punch: 1, live: false, debt: 0,
  };
}
const gates = [makeGate('+', 3, true), makeGate('-', 2, false), makeGate('x', 2, true)];
for (let i = 0; i < gates.length; i++) gates[i].bit = 1 << i;
function restOne(g) {
  g.group.scale.set(1, 1, 1);
  g.group.position.x = g.x;
  g.lab.scale.set(1, 1, 1);
  g.mat.opacity = 0.38;
  g.mat.color.copy(g.base);
  g.live = false;
  g.punch = 1;
}
function restAllGates() { for (let i = 0; i < gates.length; i++) restOne(gates[i]); }
function placeGate(g, x, z, w, active) {
  g.x = x; g.z = z; g.w = w; g.active = active;
  g.group.visible = active;
  g.group.position.set(x, GATE_Y, -z);
  const r = CFG.bulletRadius;
  g.x0 = x - w / 2 - r; g.x1 = x + w / 2 + r;
  g.z0 = z - GATE_D / 2 - r; g.z1 = z + GATE_D / 2 + r;
  g.debt = 0;
  restOne(g);
}
function applyM2() {
  bPassed.fill(0);
  if (v09On) {
    for (let i = 0; i < gates.length; i++) {
      gates[i].active = false;
      gates[i].group.visible = false;
      restOne(gates[i]);
    }
    return;
  }
  if (m2On) {
    placeGate(gates[0], -1.75, 10, 3.5, true); // +3 left
    placeGate(gates[1], 1.75, 10, 3.5, true);  // -2 right
    placeGate(gates[2], 1.75, 20, 3.5, true);  // x2 right, further down
  } else {
    placeGate(gates[0], -1.75, 10, 3.5, false);
    placeGate(gates[1], 1.75, 10, 3.5, false);
    placeGate(gates[2], CFG.gate.x, CFG.gate.z, CFG.gate.w, true); // v0.7 x2 only
  }
}
function punchGate(g) {
  if (!gateFx) return;
  g.punch = 0;
  g.live = true;
}
function updateGatePunch(dt) {
  for (let gi = 0; gi < gates.length; gi++) {
    const g = gates[gi];
    if (!g.live) continue;
    if (!gateFx || !g.active) { restOne(g); continue; }
    g.punch += dt;
    const env = Math.exp(-g.punch / 0.03);
    const pop = Math.min(0.15, 0.12 * env);
    if (pop < 0.001) { restOne(g); continue; }
    g.group.scale.set(1 + pop, 1 + pop, 1);
    const flash = Math.exp(-g.punch / 0.034);
    g.group.position.x = g.x + (g.punch < 0.045 ? 0.03 : -0.03) * (pop / 0.12);
    g.mat.opacity = 0.38 + 0.27 * flash;
    g.mat.color.copy(g.base).lerp(g.flash, flash);
    const ls = 1 + 0.18 * flash;
    g.lab.scale.set(ls, ls, 1);
  }
}

// Target wall: full track width, sitting on y=0, far end of the longer track (Unity z=40).
const wallW = 8, wallH = 2.5, wallD = 0.6, wallZ = 84;
const WALL_BASE = new THREE.Color(0x8ebbe8);
const WALL_FLASH = new THREE.Color(0xffffff);
const wallMat = new THREE.MeshBasicMaterial({ color: WALL_BASE });
const wall = new THREE.Mesh(new THREE.BoxGeometry(wallW, wallH, wallD), wallMat);
wall.position.set(0, wallH / 2, -wallZ);
wall.add(new THREE.LineSegments(new THREE.EdgesGeometry(wall.geometry), new THREE.LineBasicMaterial({ color: 0xf4fbff })));
const hitCanvas = document.createElement('canvas');
hitCanvas.width = 512; hitCanvas.height = 160;
const hitCtx = hitCanvas.getContext('2d');
hitCtx.textAlign = 'center'; hitCtx.textBaseline = 'middle'; hitCtx.lineWidth = 14;
const hitTex = new THREE.CanvasTexture(hitCanvas);
hitTex.colorSpace = THREE.SRGBColorSpace; hitTex.anisotropy = 4;
const hitLabel = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 2.25),
  new THREE.MeshBasicMaterial({ map: hitTex, transparent: true, depthWrite: false }));
hitLabel.position.set(0, 0, wallD / 2 + 0.02); // front face (towards camera)
hitLabel.renderOrder = 2;
wall.add(hitLabel);
scene.add(wall);
let hits = 0, hitsShown = -1, hitDrawAcc = 0, wallFlash = 0, wallPulsing = false;
function paintHits(n) {
  const digits = n < 1000 ? 3 : n < 10000 ? 4 : n < 100000 ? 5 : 6;
  hitCtx.font = '900 ' + (digits <= 3 ? 128 : digits === 4 ? 104 : digits === 5 ? 84 : 68) + 'px system-ui, -apple-system, Helvetica, Arial, sans-serif';
  hitCtx.clearRect(0, 0, hitCanvas.width, hitCanvas.height);
  hitCtx.strokeStyle = '#0b2a5b'; hitCtx.fillStyle = '#ffffff';
  hitCtx.strokeText(String(n), 256, 84);
  hitCtx.fillText(String(n), 256, 84);
  hitTex.needsUpdate = true;
  hitsShown = n;
}
paintHits(0);

// ---------- Bullet pool (struct-of-arrays + one InstancedMesh, no per-shot allocations) ----------
const N = CFG.maxBullets;
const bx = new Float32Array(N), bz = new Float32Array(N), bAge = new Float32Array(N);
const bPassed = new Uint8Array(N);   // bit flags: gate 0 passed
const bLvl = new Uint8Array(N);
const bPierce = new Uint8Array(N);
const bLastHit = new Int16Array(N);
let count = 0;                       // live bullets are indices [0, count)
const bulletMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, 0.08, 0.4),
  new THREE.MeshBasicMaterial({ color: 0xffffff }), N);
bulletMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
bulletMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
bulletMesh.count = 0;
bulletMesh.frustumCulled = false;
scene.add(bulletMesh);
const BULLET_Y = 0.5;
function spawn(x, z, age, passed, level) {
  if (count >= N) return; // pool exhausted: drop (never allocate)
  bx[count] = x; bz[count] = z; bAge[count] = age; bPassed[count] = passed;
  bLvl[count] = level || 1;
  bPierce[count] = piercePasses(powerState);
  bLastHit[count] = -1;
  count++;
}
function kill(i) { // swap-remove
  count--;
  bx[i] = bx[count]; bz[i] = bz[count]; bAge[i] = bAge[count]; bPassed[i] = bPassed[count];
  bLvl[i] = bLvl[count];
  bPierce[i] = bPierce[count];
  bLastHit[i] = bLastHit[count];
}
applyM2();

// ---------- Input: relative drag ----------
let x = 0, targetX = 0;
let activeId = null, anchorPx = 0, anchorTarget = 0;
let pointerDownX = 0, pointerDownY = 0, pointerDragged = false;
const hint = document.getElementById('hint');
let touchSmooth = false;          // optional pointer-x average; default OFF
const moveSamples = [];
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (paused || !started || gameOver) return;
  if (activeId !== null) return; // one steering finger at a time
  activeId = e.pointerId;
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  moveSamples.length = 0;
  anchorPx = e.clientX; anchorTarget = targetX;
  pointerDownX = e.clientX; pointerDownY = e.clientY; pointerDragged = false;
  hint.style.opacity = '0';
}, { passive: false });
function smoothedPointerX(e) {
  if (!touchSmooth) return e.clientX;
  moveSamples.push(e.clientX);
  if (moveSamples.length > 3) moveSamples.shift();
  let s = 0;
  for (let i = 0; i < moveSamples.length; i++) s += moveSamples[i];
  return s / moveSamples.length;
}
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== activeId) return;
  e.preventDefault();
  const w = window.innerWidth || 1;
  const px = smoothedPointerX(e);
  if (Math.abs(e.clientX - pointerDownX) > 10 || Math.abs(e.clientY - pointerDownY) > 10) pointerDragged = true;
  // use coalesced events' latest position (same result, finest-grained)
  const t = anchorTarget + ((px - anchorPx) / w) * CFG.sensitivity;
  if (t > CFG.clampX || t < -CFG.clampX) {
    targetX = t > 0 ? CFG.clampX : -CFG.clampX;
    anchorPx = px; anchorTarget = targetX; // re-anchor at the edge
    if (touchSmooth) { moveSamples.length = 0; moveSamples.push(e.clientX); }
  } else targetX = t;
}, { passive: false });
function endPointer(e) {
  if (e.pointerId !== activeId) return;
  if (!pointerDragged && started && !paused && !gameOver) {
    if (!tapCollectPickup(e.clientX, e.clientY) && laneMode) {
      targetX = laneCenter(screenXToLane(e.clientX, window.innerWidth || 1));
    }
  }
  activeId = null;
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('lostpointercapture', endPointer);
// Block page scroll / pinch / pull-to-refresh / double-tap zoom / long-press menu.
// Touches that start on the tune UI are left alone so iOS Safari can drag the sliders.
function eventInTuneUi(e) {
  const n = e.target;
  const el = n && n.nodeType === 1 ? n : n && n.parentElement;
  return !!(el && el.closest && el.closest('#actions, #tune-panel, #banner, #gameover, #start, #pause'));
}
const block = (e) => {
  if (e.type.startsWith('touch') && eventInTuneUi(e)) return;
  e.preventDefault();
};
for (const ev of ['touchstart', 'touchmove', 'touchend', 'gesturestart', 'gesturechange', 'gestureend', 'dblclick', 'contextmenu'])
  document.addEventListener(ev, block, { passive: false });

// ---------- HUD ----------
const hud = document.getElementById('hud');
let debugOn = false;
try { debugOn = new URLSearchParams(location.search).get('debug') === '1'; } catch (_) {}
const debugBtn = document.getElementById('debug-btn');
function paintDebugUi() {
  document.body.classList.toggle('debug', debugOn);
  if (debugBtn) debugBtn.setAttribute('aria-pressed', debugOn ? 'true' : 'false');
  if (tuneBtn) tuneBtn.hidden = !debugOn;
  if (!debugOn && tuneOpen) {
    tunePanel.setAttribute('hidden', '');
    tuneOpen = false;
    if (tuneBtn) tuneBtn.setAttribute('aria-expanded', 'false');
    if (paused) showPauseOverlay();
  }
  paintHud();
}
if (debugBtn) {
  debugBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  debugBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    debugOn = !debugOn;
    paintDebugUi();
  });
}
const pauseBtn = document.getElementById('pause-btn');
const muteBtn = document.getElementById('mute-btn');
const pauseResume = document.getElementById('pause-resume');
const pauseRestart = document.getElementById('pause-restart');
if (pauseBtn) {
  pauseBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  pauseBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!started || gameOver) return;
    setPaused(!paused);
  });
}
if (muteBtn) {
  muteBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); unlockAudio(); });
  muteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setSoundOn(!soundOn);
  });
}
if (pauseResume) {
  pauseResume.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  pauseResume.addEventListener('click', (e) => { e.stopPropagation(); setPaused(false); });
}
if (pauseRestart) {
  pauseRestart.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  pauseRestart.addEventListener('click', (e) => {
    e.stopPropagation();
    setPaused(false);
    if (v09On) restartV09();
  });
}
document.addEventListener('keydown', (e) => {
  if (!started || gameOver) return;
  if (e.key !== 'Escape' && e.key !== 'p' && e.key !== 'P') return;
  const t = e.target;
  if (t && t.closest && t.closest('#tune-panel, input, textarea')) return;
  e.preventDefault();
  setPaused(!paused);
});
let fpsFrames = 0, fpsTime = 0, fps = 0, worstMs = 0, worstAcc = 0;

// ---------- Live tune (persisted; defaults stay the Unity values) ----------
const TUNE_KEY = 'mathblaster-tune-v11.1';
const inSensitivity = document.getElementById('in-sensitivity');
const inSmoothK = document.getElementById('in-smoothK');
const inClampX = document.getElementById('in-clampX');
const inFov = document.getElementById('in-fov');
const inTouchSmooth = document.getElementById('in-touchSmooth');
const inGateFx = document.getElementById('in-gateFx');
const inMarker = document.getElementById('in-marker');
const inM2 = document.getElementById('in-m2');
const inV09 = document.getElementById('in-v09');
const inHpNum = document.getElementById('in-hpnum');
const inBoss = document.getElementById('in-boss');
const inEfire = document.getElementById('in-efire');
const inJuice = document.getElementById('in-juice');
const inLane = document.getElementById('in-lane');
const inChp = document.getElementById('in-chp');
const outChp = document.getElementById('out-chp');
const inHorde = document.getElementById('in-horde');
const outHorde = document.getElementById('out-horde');
const inEshot = document.getElementById('in-eshot');
const outEshot = document.getElementById('out-eshot');
const inHpRamp = document.getElementById('in-hpramp');
const outHpRamp = document.getElementById('out-hpramp');
const inSound = document.getElementById('in-sound');
const inSlevel = document.getElementById('in-slevel');
const outSlevel = document.getElementById('out-slevel');
const inPopVol = document.getElementById('in-popvol');
const outPopVol = document.getElementById('out-popvol');
const inChimeVol = document.getElementById('in-chimevol');
const outChimeVol = document.getElementById('out-chimevol');
const inEspeed = document.getElementById('in-espeed');
const outEspeed = document.getElementById('out-espeed');
const inRamp = document.getElementById('in-ramp');
const outRamp = document.getElementById('out-ramp');
const inPHits = document.getElementById('in-phits');
const outPHits = document.getElementById('out-phits');
const outSensitivity = document.getElementById('out-sensitivity');
const outSmoothK = document.getElementById('out-smoothK');
const outClampX = document.getElementById('out-clampX');
const outFov = document.getElementById('out-fov');
const tuneBtn = document.getElementById('tune');
const tunePanel = document.getElementById('tune-panel');

function quantize(value, min, max, step) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const q = min + Math.round((n - min) / step) * step;
  const decimals = (String(step).split('.')[1] || '').length;
  const out = Number(q.toFixed(decimals));
  if (out < min || out > max) return null;
  return out;
}
function formatTune(v) { return String(Number(Number(v).toFixed(2))); }
function persistTune() {
  try {
    localStorage.setItem(TUNE_KEY, JSON.stringify({
      sensitivity: CFG.sensitivity, smoothK: CFG.smoothK, clampX: CFG.clampX, touchSmooth, gateFx, marker: markerOn, m2: m2On,
      v09: v09On, hpNumbers, bossWaves, hpRamp, enemyFire, enemyShotDmg, juice, laneMode, hordeDensity, cameraFov, cannonHpBase, sound: soundOn, popVol, chimeVol, startLevel, enemySpeed, speedRamp, panelHits,
    }));
  } catch (_) {}
}
function loadTune() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(TUNE_KEY) || 'null'); } catch (_) { saved = null; }
  if (!saved || typeof saved !== 'object') return;
  const sensitivity = quantize(saved.sensitivity, 6, 16, 0.5);
  const smoothK = quantize(saved.smoothK, 5, 60, 1);
  const clampX = quantize(saved.clampX, 2.5, 3.5, 0.1);
  if (sensitivity != null) CFG.sensitivity = sensitivity;
  if (smoothK != null) CFG.smoothK = smoothK;
  if (clampX != null) CFG.clampX = clampX;
  touchSmooth = saved.touchSmooth === true;
  if (typeof saved.gateFx === 'boolean') gateFx = saved.gateFx;
  markerOn = saved.marker === true;
  if (typeof saved.m2 === 'boolean') m2On = saved.m2;
  if (typeof saved.v09 === 'boolean') v09On = saved.v09;
  hpNumbers = saved.hpNumbers === true;
  if (typeof saved.bossWaves === 'boolean') bossWaves = saved.bossWaves;
  if (typeof saved.enemyFire === 'boolean') enemyFire = saved.enemyFire;
  if (typeof saved.juice === 'boolean') juice = saved.juice;
  if (typeof saved.laneMode === 'boolean') laneMode = saved.laneMode;
  const ch = quantize(saved.cannonHpBase, 6, 20, 1);
  if (ch != null) cannonHpBase = ch;
  const hd = quantize(saved.hordeDensity, 0.6, 1.5, 0.1);
  if (hd != null) hordeDensity = hd;
  const fov = quantize(saved.cameraFov, 20, 55, 1);
  if (fov != null) cameraFov = fov;
  const es = quantize(saved.enemyShotDmg, 0, 25, 1);
  if (es != null) enemyShotDmg = es;
  const hr = quantize(saved.hpRamp, 0, 0.30, 0.02);
  if (hr != null) hpRamp = hr;
  if (typeof saved.sound === 'boolean') soundOn = saved.sound;
  try {
    const legacyMute = localStorage.getItem('mathblaster-muted');
    if (legacyMute === '1') soundOn = false;
    else if (legacyMute === '0') soundOn = true;
    if (legacyMute != null) localStorage.removeItem('mathblaster-muted');
  } catch (_) {}
  const pv = quantize(saved.popVol, 0, 2, 0.1);
  const cv = quantize(saved.chimeVol, 0, 2, 0.1);
  if (pv != null) popVol = pv;
  if (cv != null) chimeVol = cv;
  const sl = quantize(saved.startLevel, 1, 3, 1);
  if (sl != null) startLevel = sl;
  cannonLevel = startLevel;
  const sp = quantize(saved.enemySpeed, 0.5, 8, 0.1);
  if (sp != null) enemySpeed = sp;
  const rp = quantize(saved.speedRamp, 0, 1, 0.05);
  if (rp != null) speedRamp = rp;
  const ph = quantize(saved.panelHits, 5, 40, 1);
  if (ph != null) panelHits = ph;
}
function constrainTarget() {
  if (targetX > CFG.clampX || targetX < -CFG.clampX) {
    targetX = Math.min(CFG.clampX, Math.max(-CFG.clampX, targetX));
    anchorTarget = targetX;
  }
}
function syncTuneUi() {
  inSensitivity.value = String(CFG.sensitivity);
  inSmoothK.value = String(CFG.smoothK);
  inClampX.value = String(CFG.clampX);
  inTouchSmooth.checked = touchSmooth;
  inGateFx.checked = gateFx;
  inMarker.checked = markerOn;
  inM2.checked = m2On;
  inV09.checked = v09On;
  inHpNum.checked = hpNumbers;
  inBoss.checked = bossWaves;
  inEfire.checked = enemyFire;
  inJuice.checked = juice;
  inLane.checked = laneMode;
  inChp.value = String(cannonHpBase);
  outChp.textContent = String(cannonHpBase);
  inHorde.value = String(hordeDensity);
  outHorde.textContent = hordeDensity.toFixed(1);
  inFov.value = String(cameraFov);
  outFov.textContent = cameraFov + '°';
  inEshot.value = String(enemyShotDmg);
  outEshot.textContent = String(enemyShotDmg);
  inHpRamp.value = String(hpRamp);
  outHpRamp.textContent = hpRamp.toFixed(2);
  inSound.checked = soundOn;
  inPopVol.value = String(popVol);
  outPopVol.textContent = popVol.toFixed(1);
  inChimeVol.value = String(chimeVol);
  outChimeVol.textContent = chimeVol.toFixed(1);
  inSlevel.value = String(startLevel);
  outSlevel.textContent = String(startLevel);
  inEspeed.value = String(enemySpeed);
  outEspeed.textContent = enemySpeed.toFixed(1);
  inRamp.value = String(speedRamp);
  outRamp.textContent = speedRamp.toFixed(2);
  inPHits.value = String(panelHits);
  outPHits.textContent = String(panelHits);
  outSensitivity.textContent = formatTune(CFG.sensitivity);
  outSmoothK.textContent = formatTune(CFG.smoothK);
  outClampX.textContent = formatTune(CFG.clampX);
}
function bindRange(input, key, min, max, step, out) {
  input.addEventListener('input', () => {
    const v = quantize(input.value, min, max, step);
    if (v == null) return;
    CFG[key] = v;
    out.textContent = formatTune(v);
    if (key === 'clampX') constrainTarget();
    persistTune();
  });
}
loadTune();
resetSquad();
paintDebugUi();
constrainTarget();
syncTuneUi();
paintMuteBtn();
paintPauseBtn();
applyM2();
if (v09On) {
  wall.visible = false;
  hitLabel.visible = false;
  layoutLanes();
} else { wall.visible = true; hitLabel.visible = true; }
if (markerOn) placeMarker();
tuneBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
tuneBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const open = tunePanel.hasAttribute('hidden');
  if (open) tunePanel.removeAttribute('hidden');
  else tunePanel.setAttribute('hidden', '');
  tuneOpen = open;
  tuneBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) hidePauseOverlay();
  else if (paused) showPauseOverlay();
});
tunePanel.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
bindRange(inSensitivity, 'sensitivity', 6, 16, 0.5, outSensitivity);
bindRange(inSmoothK, 'smoothK', 5, 60, 1, outSmoothK);
bindRange(inClampX, 'clampX', 2.5, 3.5, 0.1, outClampX);
inFov.addEventListener('input', () => {
  const v = quantize(inFov.value, 20, 55, 1);
  if (v == null) return;
  cameraFov = v;
  outFov.textContent = v + '°';
  persistTune();
  fitCamera(window.innerWidth, window.innerHeight);
});
inTouchSmooth.addEventListener('change', () => {
  touchSmooth = inTouchSmooth.checked;
  moveSamples.length = 0;
  persistTune();
});
inGateFx.addEventListener('change', () => {
  gateFx = inGateFx.checked;
  if (!gateFx) restAllGates();
  persistTune();
});
inMarker.addEventListener('change', () => {
  markerOn = inMarker.checked;
  if (markerOn) placeMarker();
  else marker.visible = false;
  persistTune();
  paintHud();
});
inM2.addEventListener('change', () => {
  m2On = inM2.checked;
  applyM2();
  persistTune();
});
inEspeed.addEventListener('input', () => {
  const v = quantize(inEspeed.value, 0.5, 8, 0.1);
  if (v == null) return;
  enemySpeed = v;
  outEspeed.textContent = v.toFixed(1);
  persistTune();
});
inRamp.addEventListener('input', () => {
  const v = quantize(inRamp.value, 0, 1, 0.05);
  if (v == null) return;
  speedRamp = v;
  outRamp.textContent = v.toFixed(2);
  persistTune();
});
inPHits.addEventListener('input', () => {
  const v = quantize(inPHits.value, 5, 40, 1);
  if (v == null) return;
  panelHits = v;
  outPHits.textContent = String(v);
  persistTune();
});
inHpNum.addEventListener('change', () => {
  hpNumbers = inHpNum.checked;
  syncEnemyTags();
  persistTune();
});
inBoss.addEventListener('change', () => {
  bossWaves = inBoss.checked;
  persistTune();
  paintHud();
});
inEfire.addEventListener('change', () => {
  enemyFire = inEfire.checked;
  if (!enemyFire) {
    for (let i = 0; i < MAX_E; i++) enemies[i].tele = 0;
  }
  persistTune();
});
inJuice.addEventListener('change', () => {
  juice = inJuice.checked;
  if (!juice) shake = 0;
  persistTune();
});
inLane.addEventListener('change', () => {
  laneMode = inLane.checked;
  layoutLanes();
  persistTune();
  if (started && v09On && !gameOver && waveWait <= 0) spawnWave();
  else paintHud();
});
inChp.addEventListener('input', () => {
  const v = quantize(inChp.value, 6, 20, 1);
  if (v == null) return;
  cannonHpBase = v;
  outChp.textContent = String(v);
  persistTune();
});
inHorde.addEventListener('input', () => {
  const v = quantize(inHorde.value, 0.6, 1.5, 0.1);
  if (v == null) return;
  hordeDensity = v;
  outHorde.textContent = v.toFixed(1);
  persistTune();
  if (started && laneMode && v09On && !gameOver && waveWait <= 0) spawnWave();
});
inEshot.addEventListener('input', () => {
  const v = quantize(inEshot.value, 0, 25, 1);
  if (v == null) return;
  enemyShotDmg = v;
  outEshot.textContent = String(v);
  persistTune();
});
inHpRamp.addEventListener('input', () => {
  const v = quantize(inHpRamp.value, 0, 0.30, 0.02);
  if (v == null) return;
  hpRamp = v;
  outHpRamp.textContent = v.toFixed(2);
  persistTune();
});
inSound.addEventListener('change', () => {
  setSoundOn(inSound.checked);
});
inPopVol.addEventListener('input', () => {
  const v = quantize(inPopVol.value, 0, 2, 0.1);
  if (v == null) return;
  popVol = v;
  outPopVol.textContent = v.toFixed(1);
  persistTune();
});
inChimeVol.addEventListener('input', () => {
  const v = quantize(inChimeVol.value, 0, 2, 0.1);
  if (v == null) return;
  chimeVol = v;
  outChimeVol.textContent = v.toFixed(1);
  persistTune();
});
inSlevel.addEventListener('input', () => {
  const v = quantize(inSlevel.value, 1, 3, 1);
  if (v == null) return;
  startLevel = v;
  cannonLevel = v;
  outSlevel.textContent = String(v);
  persistTune();
  paintHud();
});
inV09.addEventListener('change', () => {
  v09On = inV09.checked;
  gameOver = false;
  waveWait = 0;
  hideBanner();
  if (v09On) {
    shooterHp = 100; cannonLevel = 1; wave = 1; hpFlash = 0;
    resetSquad();
    wall.visible = false; hitLabel.visible = false;
    if (started) spawnWave();
    else clearEnemies();
  } else {
    clearEnemies();
    wall.visible = true; hitLabel.visible = true;
    shooters = 1;
    cannonLevel = startLevel;
  }
  applyM2();
  layoutLanes();
  paintHud();
  persistTune();
});
document.getElementById('tune-reset').addEventListener('click', (e) => {
  e.stopPropagation();
  CFG.sensitivity = 11;
  CFG.smoothK = 30;
  CFG.clampX = 3.5;
  touchSmooth = false;
  gateFx = true;
  markerOn = false;
  marker.visible = false;
  markerHold = 0; markerGreen = 0; markerLast = null; markerSum = 0; markerN = 0;
  m2On = false;
  v09On = true;
  enemySpeed = 4;
  speedRamp = 0.10;
  panelHits = PANEL_HITS_DEFAULT;
  hpNumbers = false;
  bossWaves = true;
  hpRamp = 0.12;
  enemyFire = true;
  enemyShotDmg = 8;
  juice = true;
  laneMode = true;
  cannonHpBase = 10;
  hordeDensity = 1;
  cameraFov = CAMERA_FOV_DEFAULT;
  soundOn = true;
  paintMuteBtn();
  popVol = 1;
  chimeVol = 1;
  startLevel = 1;
  cannonLevel = 1;
  shooterHp = 100;
  resetSquad();
  wave = 1;
  gameOver = false;
  waveWait = 0;
  moveSamples.length = 0;
  syncTuneUi();
  fitCamera(window.innerWidth, window.innerHeight);
  applyM2();
  if (started && v09On) restartV09();
  else {
    clearEnemies();
    if (v09On) { wall.visible = false; hitLabel.visible = false; layoutLanes(); }
    else { wall.visible = true; hitLabel.visible = true; }
  }
  paintHud();
  try { localStorage.removeItem(TUNE_KEY); } catch (_) {}
});
document.getElementById('reset-hits').addEventListener('click', (e) => {
  e.stopPropagation();
  resetHits();
});

// ---------- Resize ----------
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(canvasPixelRatio(window.devicePixelRatio || 1));
  renderer.setSize(w, h, false);
  fitCamera(w, h);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 200));
resize();

// ---------- Main loop ----------
const m4 = new THREE.Matrix4();
let fireAcc = 0, last = performance.now(), shots = 0, time = 0;
const wx0 = -wallW / 2 - CFG.bulletRadius, wx1 = wallW / 2 + CFG.bulletRadius;
const wz0 = wallZ - wallD / 2 - CFG.bulletRadius, wz1 = wallZ + wallD / 2 + CFG.bulletRadius;
let copySign = 1;
// Rolling 1s hit window. Fixed ring, no per-hit allocation.
const HIT_RING = 128;
const hitStamp = new Float32Array(HIT_RING);
let hitRingI = 0, hitRingN = 0, hitsPerSec = 0;
function pushHits(n) {
  for (let k = 0; k < n; k++) {
    hitStamp[hitRingI] = time;
    hitRingI = (hitRingI + 1) % HIT_RING;
    if (hitRingN < HIT_RING) hitRingN++;
  }
}
function hitsInLastSecond() {
  const cutoff = time - 1;
  let c = 0;
  for (let k = 0; k < hitRingN; k++) {
    let idx = hitRingI - 1 - k;
    if (idx < 0) idx += HIT_RING;
    if (hitStamp[idx] < cutoff) break;
    c++;
  }
  return c;
}
function resetHits() {
  hits = 0;
  hitRingI = 0; hitRingN = 0; hitsPerSec = 0;
  wallFlash = 0; wallPulsing = false;
  wallMat.color.copy(WALL_BASE);
  wall.scale.set(1, 1, 1);
  paintHits(0);
  hitDrawAcc = 0;
  paintHud();
}
function paintHud() {
  let text = VERSION;
  if (debugOn) text += `\nFPS ${fps.toFixed(0)}  worst ${worstMs.toFixed(1)}ms`;
  if (v09On) {
    let hpBits = '';
    for (let i = 0; i < shooters; i++) hpBits += (hpBits ? ' ' : '') + Math.max(0, cannonHp[i]);
    text += `\nWave ${wave}${isBossWave(wave, bossWaves) ? '  BOSS' : ''}`;
    text += `\nL${cannonLevel} x${shooters}   HP ${hpBits}${shield > 0 ? '  SH ' + shield : ''}`;
    text += `\nBomb ${bombCharge}/10`;
    if (debugOn) text += `\nfoes ${foesAlive}  pool ${count}  Best W${bestWave}`;
    if (markerOn) {
      const last = markerLast == null ? '—' : markerLast.toFixed(2) + 's';
      const avg = markerN ? (markerSum / markerN).toFixed(2) + 's' : '—';
      text += `\nalign ${last}  avg ${avg}`;
    }
  } else if (debugOn) {
    text += `\nbullets ${count}/${N}  units ${count}\nhits ${hits}  hits/s ${hitsPerSec.toFixed(1)}`;
  }
  hud.textContent = text;
  paintAudioState();
  const clearNow = wallClearPx();
  if (Math.abs(clearNow - fittedClear) > 1) {
    fittedClear = clearNow;
    fitCamera(window.innerWidth, window.innerHeight);
  }
}

function frame(now) {
  let dt = (now - last) / 1000; last = now;
  if (tuneOpen || paused) {
    layoutCannons();
    camera.position.copy(camHome);
    renderer.render(scene, camera);
    const frameDt = Math.min(Math.max(dt, 0), 0.05);
    fpsFrames++; fpsTime += frameDt; worstAcc = Math.max(worstAcc, frameDt * 1000);
    if (fpsTime >= 0.5) {
      fps = fpsFrames / fpsTime; worstMs = worstAcc; fpsFrames = 0; fpsTime = 0; worstAcc = 0;
      paintHud();
    }
    requestAnimationFrame(frame);
    return;
  }
  if (dt > 0.1) dt = 0.1; // tab switch / hitch guard
  if (hitStop > 0) {
    hitStop = Math.max(0, hitStop - dt);
    dt *= 0.16;
  }
  time += dt;

  // Steering
  x += (targetX - x) * (1 - Math.exp(-CFG.smoothK * dt));
  layoutCannons();
  unitLabel.position.x = x;
  updateMarker(dt);
  if (hpFlash > 0) hpFlash = Math.max(0, hpFlash - dt);
  if (cannonFlash > 0) cannonFlash = Math.max(0, cannonFlash - dt);
  if (hurtFlash > 0) hurtFlash = Math.max(0, hurtFlash - dt);
  if (muzzleKick > 0) muzzleKick = Math.max(0, muzzleKick - dt);
  if (hurtGlow > 0) hurtGlow = Math.max(0, hurtGlow - dt);
  if (hurtEl) hurtEl.style.opacity = hurtGlow > 0 ? String(Math.min(1, hurtGlow / 0.2)) : '0';
  if (dmgPopEl) {
    if (dmgPop > 0) {
      dmgPop = Math.max(0, dmgPop - dt);
      const u = 1 - dmgPop / 0.55;
      dmgPopEl.textContent = '-' + dmgPopN;
      dmgPopEl.style.opacity = String(Math.max(0, 1 - u * u));
      dmgPopEl.style.transform = 'translate(-50%, ' + (-8 - u * 42) + 'px)';
    } else if (dmgPopEl.style.opacity !== '0') dmgPopEl.style.opacity = '0';
  }
  if (toastLeft > 0) {
    toastLeft -= dt;
    if (toastLeft <= 0) levelToast.hidden = true;
  }
  updateV09(dt);

  // Auto-fire (accumulator keeps exact 8/s regardless of frame rate)
  fireAcc += dt;
  const interval = 1 / (CFG.fireRate * fireRateMul(powerState));
  const firing = started && !(v09On && gameOver);
  if (firing) {
    while (fireAcc >= interval) {
      fireAcc -= interval;
      const n = v09On ? shooters : 1;
      const xs = cannonXs(n, x);
      for (let s = 0; s < n; s++) {
        spawn(xs[s], CFG.muzzleZ + CFG.bulletSpeed * fireAcc, fireAcc, 0, v09On ? cannonLevel : 1);
        muzzleKick = 0.08;
      }
      shots++;
    }
  } else fireAcc = 0;

  // Move bullets, gates (swept on z), wall hit, expire. Copies come from the pool.
  const step = CFG.bulletSpeed * dt;
  let frameHits = 0;
  if (v09On) rebuildLiveEnemies();
  for (let i = 0; i < count; i++) {
    const z0 = bz[i];
    const z1 = z0 + step;
    bz[i] = z1; bAge[i] += dt;
    const px = bx[i];
    if (v09On) {
      if (bAge[i] < CFG.bulletLife) {
        const dmg = LEVEL_DMG[Math.max(0, Math.min(2, (bLvl[i] || 1) - 1))];
        for (let li = 0; li < liveEnemyN; li++) {
          const en = enemies[liveEnemyI[li]];
          if (!en.active || en.pop > 0) continue;
          if (liveEnemyI[li] === bLastHit[i]) continue;
          if (!boltHitsEnemy(px, z0, z1, en)) continue;
          bLastHit[i] = liveEnemyI[li];
          en.hp -= dmg;
          lastBoltDmg = dmg;
          if (en.hp <= 0) {
            en.pop = 0.08;
            en.popFrom = 0.7 + 0.3 * (1 / en.maxHp);
            en.flash = 0.07;
            popped++;
          } else {
            en.flash = 0.07;
            en.pulse = 0.07;
            if (en.boss) playBossHit();
          }
          if (bPierce[i] > 0) {
            bPierce[i]--;
            continue;
          }
          bAge[i] = CFG.bulletLife;
          break;
        }
      }
      if (bAge[i] < CFG.bulletLife) {
        const hw = 0.85, hd = 0.2;
        for (let pi = 0; pi < panels.length; pi++) {
          const p = panels[pi];
          if (!p.alive) continue;
          if (px >= p.x - hw && px <= p.x + hw && z1 >= p.z - hd && z0 <= p.z + hd) {
            p.hp--;
            const taken = p.max - p.hp;
            const stage = crackStage(taken, p.max);
            if (stage !== p.crack) { p.crack = stage; p.paintCracks(stage); }
            bAge[i] = CFG.bulletLife;
            if (p.hp <= 0) shatterPanel(p);
            break;
          }
        }
      }
    } else {
      for (let gi = 0; gi < gates.length; gi++) {
        const g = gates[gi];
        if (!g.active || (bPassed[i] & g.bit)) continue;
        if (z1 < g.z0 || z0 > g.z1 || px < g.x0 || px > g.x1) continue;
        bPassed[i] |= g.bit;
        if (g.op === '-') {
          if (g.debt < g.value) { g.debt++; bAge[i] = CFG.bulletLife; punchGate(g); break; }
          g.debt = 0; // 1 survivor per N+1 bullets
          continue;
        }
        const extras = g.op === '+' ? g.value : g.value - 1;
        const passed = bPassed[i], age = bAge[i];
        for (let k = 1; k <= extras; k++) {
          let cx = px + copySign * GATE_SPREAD * k;
          if (cx > TRACK_LIM) cx = TRACK_LIM;
          else if (cx < -TRACK_LIM) cx = -TRACK_LIM;
          spawn(cx, z1, age, passed, bLvl[i] || 1);
          copySign = -copySign;
        }
        punchGate(g);
      }
      if (bAge[i] < CFG.bulletLife && z1 >= wz0 && z0 <= wz1 && px >= wx0 && px <= wx1) {
        bAge[i] = CFG.bulletLife;
        frameHits++;
      }
    }
  }
  for (let i = count - 1; i >= 0; i--) if (bAge[i] >= CFG.bulletLife) kill(i);
  if (frameHits) {
    hits += frameHits;
    pushHits(frameHits);
    wallFlash = 0.08;
  }
  hitsPerSec = hitsInLastSecond();
  updateGatePunch(dt);

  // Wall flash (~80 ms). Reuses the material colour and scale; nothing allocated per hit.
  if (gateFlash > 0) {
    gateFlash = Math.max(0, gateFlash - dt);
    const k = gateFlash / 0.22;
    gateGlow.color.setHex(0x1f78b4).lerp(WALL_FLASH, k);
    gateGlow.opacity = 0.75 + 0.25 * k;
  } else if (gateGlow.opacity !== 0.9) {
    gateGlow.color.setHex(0x1f78b4);
    gateGlow.opacity = 0.9;
  }
  if (wallFlash > 0) {
    wallFlash = Math.max(0, wallFlash - dt);
    const k = wallFlash / 0.08;
    wallMat.color.copy(WALL_BASE).lerp(WALL_FLASH, k);
    const s = 1 + 0.035 * k;
    wall.scale.set(s, s, s);
    wallPulsing = true;
  } else if (wallPulsing) {
    wallMat.color.copy(WALL_BASE);
    wall.scale.set(1, 1, 1);
    wallPulsing = false;
  }
  hitDrawAcc += dt;
  if (hits !== hitsShown && hitDrawAcc >= 0.1) {
    paintHits(hits);
    hitDrawAcc = 0;
  }
  unitDrawAcc += dt;
  if (count !== unitsShown && unitDrawAcc >= 0.1) {
    paintUnits(count);
    unitDrawAcc = 0;
  }

  // Upload instance matrices
  for (let i = 0; i < count; i++) {
    const lv = bLvl[i] || 1;
    const thick = LEVEL_BOLT[lv - 1];
    _dummy.position.set(bx[i], BULLET_Y, -bz[i]);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.set(thick, thick, 1);
    _dummy.updateMatrix();
    bulletMesh.setMatrixAt(i, _dummy.matrix);
    bulletMesh.setColorAt(i, LEVEL_BOLT_COLOR[lv - 1]);
  }
  bulletMesh.count = count;
  bulletMesh.instanceMatrix.needsUpdate = true;
  if (bulletMesh.instanceColor) bulletMesh.instanceColor.needsUpdate = true;
  syncMuzzleTrails();

  layoutCannons();
  if (shake > 0) shake = Math.max(0, shake - dt);
  if (boomKick > 0) boomKick = Math.max(0, boomKick - dt);
  if (jolt > 0) jolt = Math.max(0, jolt - dt);
  camera.position.copy(camHome);
  if (shake > 0 || boomKick > 0 || jolt > 0) {
    const a = shake > 0 ? Math.min(1.8, shake / 0.1) : 0;
    const punch = 1 + (boomKick > 0 ? boomKick * 3.2 : 0);
    let ox = Math.sin(time * 78) * 0.08 * a * punch;
    let oy = Math.cos(time * 61) * 0.05 * a * punch;
    if (jolt > 0) {
      ox += Math.sin(time * 96) * 0.42 * jolt;
      oy += Math.cos(time * 74) * 0.24 * jolt;
    }
    camera.position.x += Math.max(-0.16, Math.min(0.16, ox));
    camera.position.y += Math.max(-0.1, Math.min(0.1, oy));
  }
  renderer.render(scene, camera);

  // FPS readout
  fpsFrames++; fpsTime += dt; worstAcc = Math.max(worstAcc, dt * 1000);
  if (fpsTime >= 0.5) {
    fps = fpsFrames / fpsTime; worstMs = worstAcc; fpsFrames = 0; fpsTime = 0; worstAcc = 0;
    paintHud();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame((t) => { last = t; requestAnimationFrame(frame); });
window.__boop = {
  state() {
    return {
      cannonLevel, shooters, startLevel, popped, wave, paused, soundOn, debugOn, bestWave, bestScore,
      version: VERSION, combo: popStreak, comboMul: comboMultiplier(popStreak),
      power: powerState.kind, powerLeft: powerState.left, lane: laneFromX(x),
      pickups: pickups.filter((p) => p.alive).map((p) => ({ kind: p.kind, x: p.x, z: p.z })),
      dpr: renderer.getPixelRatio(),
    };
  },
  setSquad(level, count) {
    cannonLevel = Math.max(1, Math.min(3, level | 0));
    shooters = Math.max(1, Math.min(4, count | 0));
    for (let i = 0; i < 4; i++) {
      cannonMax[i] = cannonHpBase;
      cannonHp[i] = i < shooters ? cannonHpBase : 0;
    }
    paintHud();
  },
  plus() { applyPlus(); paintHud(); },
  nearestHp() {
    for (let i = 0; i < MAX_E; i++) if (enemies[i].active && enemies[i].pop <= 0) return enemies[i].hp;
    return -1;
  },
  boltDamage() { return LEVEL_DMG[Math.max(0, Math.min(2, cannonLevel - 1))]; },
  lastHit() { return lastBoltDmg; },
  plantTarget(hp) {
    clearBullets();
    const en = enemies[0];
    en.active = true; en.pop = 0; en.flash = 0; en.pulse = 0; en.boss = false; en.arch = ARCH.STANDARD;
    en.tier = 2; en.maxHp = hp; en.hp = hp; en.spdMul = 0; en.tele = 0; en.shotCd = 99;
    en.x = x; en.z = 10;
    foesAlive = Math.max(1, foesAlive);
    lastBoltDmg = 0;
    syncEnemyDraw();
  },
  gotoWave(n) {
    wave = Math.max(1, n | 0);
    waveWait = 0;
    gameOver = false;
    spawnWave();
    paintHud();
  },
  archetypes() {
    const out = { standard: 0, armored: 0, rusher: 0, boss: 0, armoredHp: 0, bossHp: 0, rusherHp: 0 };
    for (let i = 0; i < MAX_E; i++) {
      const en = enemies[i];
      if (!en.active || en.pop > 0) continue;
      if (en.arch === ARCH.ARMORED) { out.armored++; out.armoredHp = en.maxHp; }
      else if (en.arch === ARCH.RUSHER) { out.rusher++; out.rusherHp = en.maxHp; }
      else if (en.arch === ARCH.BOSS) { out.boss++; out.bossHp = en.maxHp; }
      else out.standard++;
    }
    return out;
  },
  banner() {
    return waveBanner && !waveBanner.hidden ? waveBanner.textContent : '';
  },
  hurtArmor() {
    for (let i = 0; i < MAX_E; i++) {
      const en = enemies[i];
      if (en.active && en.arch === ARCH.ARMORED && en.pop <= 0) {
        en.hp = Math.max(1, Math.floor(en.maxHp * 0.3));
        syncEnemyDraw();
        return { hp: en.hp, maxHp: en.maxHp, stage: armorCrackStage(en.hp, en.maxHp) };
      }
    }
    return null;
  },
  spawnPower(kind, px, pz) {
    return !!spawnPickup(kind || POWER.OVERDRIVE, px == null ? x : px, pz == null ? 6 : pz);
  },
  activatePower(kind) {
    activatePower(powerState, kind || POWER.OVERDRIVE);
    paintPowerPill();
    return { kind: powerState.kind, left: powerState.left };
  },
  collectPower() {
    for (let i = 0; i < pickups.length; i++) if (pickups[i].alive) return collectPickup(pickups[i]);
    return false;
  },
  tickPower(dt) {
    tickPower(powerState, dt == null ? 0.016 : dt);
    paintPowerPill();
    return { kind: powerState.kind, left: powerState.left };
  },
  setLane(n) {
    targetX = laneCenter(n);
    x = targetX;
    syncLaneHighlight();
    return laneFromX(x);
  },
};
