/* viewer3d 回归：Node 跑真实 public/viewer3d.js，jsdom 提供 DOM，
   THREE 全部桩掉（GLTFLoader.load 由测试手动完成/失败，控制加载时序）。
   覆盖：按需加载（启动不预载、setModel 才加载当前车一个、自有服务器
   地址）、加载中换型排队（不丢请求）、未知车型回 C236、已加载模型
   缓存复用、加载失败不换模型、轮胎只在 driving && speed>0 时转。
   运行：node tests/viewer3d-queue.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, cond) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}`);
}

/* ---------- THREE 桩 ---------- */
const loads = []; // { url, onLoad, onError }
function pos() {
  const p = { x: 0, y: 0, z: 0 };
  p.set = (x, y, z) => { p.x = x; p.y = y; p.z = z; return p; };
  return p;
}
function obj3() { return { position: pos(), rotation: { x: 0, y: 0, z: 0 } }; }
class Dummy { constructor() { return obj3(); } }
class Mesh {
  constructor(geo, mat) { const o = obj3(); o.material = mat || {}; o.geometry = geo; return o; }
}
class PerspectiveCamera {
  constructor() { this.position = pos(); this.aspect = 1; }
  lookAt() {}
  updateProjectionMatrix() {}
}
class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  project() { return this; }
}
class WebGLRenderer {
  constructor() { this.shadowMap = {}; }
  setPixelRatio() {}
  setSize() {}
  render() {}
}
class PMREMGenerator {
  constructor() {}
  fromEquirectangular() { return { texture: {} }; }
  dispose() {}
}
class CanvasTexture {
  constructor() { this.mapping = null; }
  dispose() {}
}
class AnimationMixer {
  constructor() {}
  update() {}
  clipAction() { return { reset() {}, setLoop() {}, play() {}, timeScale: 1, time: 0 }; }
}
class Scene {
  constructor() { this.environment = null; }
  add() {}
  remove() {}
}
class GLTFLoader {
  setMeshoptDecoder() {}
  load(url, onLoad, onProg, onError) { loads.push({ url, onLoad, onError }); }
}
const THREE = {
  WebGLRenderer, Scene, PerspectiveCamera, CanvasTexture, PMREMGenerator,
  AmbientLight: Dummy, HemisphereLight: Dummy, DirectionalLight: Dummy, PointLight: Dummy,
  PlaneGeometry: Dummy, ConeGeometry: Dummy, MeshBasicMaterial: Dummy, MeshPhysicalMaterial: Dummy,
  Mesh, Vector3, AnimationMixer, GLTFLoader,
  sRGBEncoding: 1, ACESFilmicToneMapping: 2, PCFSoftShadowMap: 3,
  EquirectangularReflectionMapping: 4, LoopOnce: 5, AdditiveBlending: 6, DoubleSide: 7,
};

/* ---------- 假 GLB 场景 ---------- */
function fakeScene() {
  const mkRoll = (name, x, z) => ({
    name, rotation: { x: 0 },
    getWorldPosition(v) { v.x = x; v.y = 0.32; v.z = z; return v; },
  });
  const rollFL = mkRoll('Wheel_FL_Roll_P', 0.8, 1.43);
  const rollFR = mkRoll('Wheel_FR_Roll_P', -0.8, 1.43);
  const rollB = mkRoll('Wheel_B_Roll_P', 0, -1.26);
  const paint = { name: 'CarPaint_Body', isMesh: true, material: {}, castShadow: false, receiveShadow: false };
  const glass = { name: 'WindowGlass_Ext', isMesh: true, material: { transparent: false, opacity: 1 }, castShadow: false, receiveShadow: false };
  const nodes = [rollFL, rollFR, rollB, paint, glass];
  return {
    position: pos(),
    traverse(fn) { nodes.forEach(fn); },
    updateMatrixWorld() {},
    _rolls: [rollFL, rollFR, rollB],
  };
}

async function main() {
  const html = fs.readFileSync(path.join(APP, 'public/index.html'), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  window.THREE = THREE;
  window.MeshoptDecoder = {};
  // jsdom 没装 canvas 包：2d 上下文桩掉（环境贴图/地面阴影只用它画渐变）
  const gradient = { addColorStop() {} };
  window.HTMLCanvasElement.prototype.getContext = () => ({
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    fillRect() {},
    fillStyle: '',
  });
  window.eval(fs.readFileSync(path.join(APP, 'public/viewer3d.js'), 'utf8'));
  await sleep(150);
  if (!window.Changan3D) throw new Error('Changan3D 未挂载，viewer3d 启动失败');

  // ① 按需加载：启动不预载任何车模（Three 也不初始化），等当前车下发
  check('启动不预载车模', loads.length === 0);

  // ② 未知车型回默认 C236，走自有服务器地址
  window.Changan3D.setModel('zzz');
  await sleep(150);
  check('未知车型回默认 C236（自有服务器）', loads.length === 1 && loads[0].url === 'https://wwd.yxmama.com/models/C236.glb');

  // ③ 加载中换型不丢请求：再叫 c211 只排队、不新开加载
  window.Changan3D.setModel('c211');
  check('加载中换型只排队、不重复加载', loads.length === 1);

  // ④ 第一次加载完成 → 排队的 c211 立刻开始加载
  loads[0].onLoad({ scene: fakeScene(), animations: [] });
  await sleep(50);
  check('排队的换型在加载完成后执行', loads.length === 2 && loads[1].url === 'https://wwd.yxmama.com/models/C211.glb');

  // ⑤ c211 加载完成；再叫 c211 不重复加载，换回 c236 走缓存不重复下载/解析
  const scene2 = fakeScene();
  loads[1].onLoad({ scene: scene2, animations: [] });
  await sleep(50);
  window.Changan3D.setModel('c211');
  check('已是当前车型时不重复加载', loads.length === 2);
  window.Changan3D.setModel('c236');
  await sleep(50);
  check('换回已加载车型走缓存', loads.length === 2);
  window.Changan3D.setModel('c211');
  await sleep(50);
  check('缓存切回 c211 也不重新加载', loads.length === 2);

  // ⑥ 新车型加载失败只显示失败提示，不悄悄换模型
  window.Changan3D.setModel('c281');
  await sleep(50);
  check('换新车型才新加载', loads.length === 3 && loads[2].url === 'https://wwd.yxmama.com/models/C281.glb');
  loads[2].onError(new Error('net down'));
  await sleep(50);
  check('加载失败显示失败提示', !window.document.getElementById('stageFallback').classList.contains('hidden'));

  // ⑦ 轮胎：driving && speed>0 才转；停下就停；driving 真但 speed=0 也不转
  const roll = scene2._rolls[0];
  window.Changan3D.setCarState({ driving: true, speedKmh: 36 });
  let spun = false;
  for (let i = 0; i < 20; i++) { await sleep(50); if (roll.rotation.x < -0.1) { spun = true; break; } }
  check('行驶时轮胎转动', spun);
  window.Changan3D.setCarState({ driving: false, speedKmh: 0 });
  const x0 = roll.rotation.x;
  await sleep(300);
  check('停车后轮胎停转', roll.rotation.x === x0);
  window.Changan3D.setCarState({ driving: true, speedKmh: 0 });
  const x1 = roll.rotation.x;
  await sleep(300);
  check('driving 真但速度 0 时轮胎不转', roll.rotation.x === x1);

  // ⑧ 相机不自己乱转：闲置超过旧版 4 秒自动旋转阈值后，相机位置必须纹丝不动
  // （旧 bug：idleTimer>4 后 orbit.tAz += dt*.05，车模被转到侧面/背面，看着像卡到一边）
  const c0 = window.Changan3D._testCamera();
  await sleep(4000);
  const c1 = window.Changan3D._testCamera();
  const drift = Math.max(Math.abs(c1.x - c0.x), Math.abs(c1.y - c0.y), Math.abs(c1.z - c0.z));
  check('闲置 6 秒相机位置不动（无自动旋转）', drift < 0.05);

  // ⑨ 纵向居中：取景目标点与原版一致为 (0,0,0)；透视投影算车体中心 (0,0.74,0)
  // 在 iPhone 画幅 390×278、FOV 10 下应落在画面上方区域（轮子约 50%，车体中心约 35%）；
  // 旧值目标点 y=0.55 时轮子落到 61%、车体中心 46%，整车被压到画面下方看着卡在下面
  const tgt = window.Changan3D._testTarget();
  check('取景目标点与原版一致 (0,0,0)', tgt.x === 0 && tgt.y === 0 && tgt.z === 0);
  const cam = window.Changan3D._testCamera();
  function screenY(px, py, pz) {
    // 透视投影：forward = normalize(target - camPos)，up = (0,1,0)，FOV 10
    const fx = tgt.x - cam.x, fy = tgt.y - cam.y, fz = tgt.z - cam.z;
    const fl = Math.hypot(fx, fy, fz);
    const f = [fx / fl, fy / fl, fz / fl];
    const rl = Math.hypot(f[2], f[0]);
    const r = [-f[2] / rl, 0, f[0] / rl];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const dx = px - cam.x, dy = py - cam.y, dz = pz - cam.z;
    const zc = dx * f[0] + dy * f[1] + dz * f[2];
    const yc = dx * u[0] + dy * u[1] + dz * u[2];
    return ((1 - yc / (zc * Math.tan(5 * Math.PI / 180))) / 2) * 100;
  }
  const bodyY = screenY(0, 0.74, 0);
  const wheelY = screenY(0, 0, 0);
  check(`车体中心在画面上方区域 (${bodyY.toFixed(1)}% 处)`, bodyY > 25 && bodyY < 45);
  check(`轮子在画面中部 (${wheelY.toFixed(1)}% 处)`, wheelY > 40 && wheelY < 60);

  const failed = results.filter((r) => !r.ok);
  console.log(`总计：${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) failed.forEach((r) => console.log(`  失败：${r.name}`));
  dom.window.close();
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
