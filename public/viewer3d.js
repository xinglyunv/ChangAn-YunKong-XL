/* 3D 车模查看器 — Three.js 实时渲染，加载长安官方车模包里的真车 GLB。
   模型按车型匹配（seriesCode → GLB），没绑定时用默认轿车 C236（三代逸动）。
   模型加载：App（Capacitor 原生）优先读本地打包的 models/*.glb，失败回落自有服务器
   wwd.yxmama.com/models/；浏览器 H5 直接走自有服务器。按需加载：启动不预载任何
   车模，app.js 按当前车（或手动选择）调 setModel 才加载那一个；Three.js 三件套
   也不在壳里同步加载，本文件空闲时动态加载，首页先出、不等车模。已加载过的
   模型缓存解析结果，换回去不重复下载/解析。
   灯光按原版做法：_LOn 网格平时隐藏，亮灯时显示；车漆统一换银色。
   相机不自动转：原版 OrbitControls 没有闲置自动旋转；之前闲置 4 秒后相机
   自己转圈，车模一直处在随机角度（侧面/背面），看着像位置异常卡到一边，
   所以只保留用户拖动旋转，不再自己转。
   取景目标点：原版看向 (0,0,0)；车模原点在地面、车体中心约 0.74，目标点
   抬高会把整车往画面下方压，看着卡在下面，所以目标点与原版一致取 (0,0,0)。
   对外接口：window.Changan3D.setCarState({...}) / .reset() / .setModel(key) / .topView()。
   Three.js + MeshoptDecoder + GLTFLoader 走包内 vendor/（r147 UMD），失败回落码云，
   再失败显示 fallback。 */
(function () {
  'use strict';
  var canvas = document.getElementById('vehicle3d');
  var stage = document.getElementById('stage');
  var overlay = document.getElementById('overlay');
  var fallback = document.getElementById('stageFallback');
  var topBtn = document.getElementById('topViewBtn');
  var hint = document.getElementById('stageHint');
  if (!canvas || !stage) return;

  var carState = { engineOn: false, drl: false, lowBeam: false, highBeam: false, hazard: false, driving: false, speedKmh: 0 };
  var tirePressures = [null, null, null, null]; // FL FR RL RR
  var bodyState = {}; // DoorOpen_FL/FR/BL/BR, WindowOpen_*, LuggageDoorOpen: 0/1

  // 3D 车模开关（设置页 changan_show3d，默认开）：关着就跳过模型加载，
  // 渲染循环里也跳过重活，只留空转的 rAF；app.js 切回来时调 setVisible(true) 恢复。
  var show3d = true;
  try { show3d = localStorage.getItem('changan_show3d') !== '0'; } catch (e) { show3d = true; }

  function showFallback() { if (fallback) fallback.classList.remove('hidden'); }
  function hideFallback() { if (fallback) fallback.classList.add('hidden'); }

  /* ---------- 车型 → 模型文件（长安官方车模包，真车 GLB，13 个全打包本地） ---------- */
  var MODEL_FILES = {
    c211: 'C211.glb', c236: 'C236.glb', c281: 'C281.glb', c281_p: 'C281_P.glb',
    c589: 'C589.glb', c589_p: 'C589_P.glb', cd569: 'CD569.glb', s202: 'S202.glb',
    s203: 'S203.glb', s203_p: 'S203_P.glb', s311: 'S311.glb', s311_p: 'S311_P.glb',
    s311mca: 'S311MCA.glb'
  };
  var DEFAULT_MODEL = 'c236';
  var MODEL_BASE = 'https://wwd.yxmama.com/models/'; // H5 与 App 本地失败回落都走自有服务器
  function isNativeApp() { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); }
  function modelUrlFor(key) {
    if (isNativeApp() && MODEL_FILES[key]) return 'models/' + MODEL_FILES[key];
    return MODEL_BASE + MODEL_FILES[key];
  }
  function canonKey(key) {
    var k = (key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    // 两边都去掉 _ 再比：c281_p 这类带下划线的码，归一化后是 c281p，直接查表永远
    // 对不上（1.0.7 的潜 bug：四个 _P 插混车型永远选不到，只能默认 c236）
    var keys = Object.keys(MODEL_FILES);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].replace(/[^a-z0-9]/g, '') === k) return keys[i];
    }
    return DEFAULT_MODEL;
  }

  /* ---------- 懒初始化：先挂桩接口，Three.js 空闲时才加载 ---------- */
  var impl = null;            // initViewer 跑完后填入真实现
  var initStarted = false;
  var desiredModel = null;    // 当前要显示的车型（手动选择优先，其次 app.js 按当前车下发）
  var pendingTop = false;
  try {
    var manual = localStorage.getItem('changan_car_model');
    if (manual && manual !== 'auto' && MODEL_FILES[manual]) desiredModel = manual;
  } catch (e) {}

  function mergeState(st) {
    if (!st) return;
    ['engineOn', 'drl', 'lowBeam', 'highBeam', 'hazard', 'driving'].forEach(function (k) {
      if (st[k] !== undefined) carState[k] = !!st[k];
    });
    if (st.speedKmh !== undefined) carState.speedKmh = +st.speedKmh || 0;
    if (st.tirePressures && Array.isArray(st.tirePressures)) tirePressures = st.tirePressures;
    if (st.body) bodyState = st.body;
  }
  window.Changan3D = {
    setCarState: function (st) { mergeState(st); if (impl) impl.setCarState(st); },
    setModel: function (key) {
      desiredModel = canonKey(key);
      if (impl) impl.setModel(desiredModel);
      else ensureInit();
    },
    setVisible: function (on) {
      show3d = !!on;
      if (impl) impl.setVisible(on);
      else if (show3d && desiredModel) ensureInit();
    },
    reset: function () {
      mergeState({ engineOn: false, drl: false, lowBeam: false, highBeam: false, hazard: false, driving: false, speedKmh: 0 });
      if (impl) impl.reset();
    },
    topView: function () { if (impl) impl.topView(); else { pendingTop = true; ensureInit(); } },
    _testCamera: function () { return impl ? impl._testCamera() : { x: 0, y: 0, z: 0 }; },
    _testTarget: function () { return impl ? impl._testTarget() : { x: 0, y: 0, z: 0 }; }
  };

  function ensureInit() {
    if (impl || initStarted || !show3d) return;
    initStarted = true;
    // 首页先出：空闲时再拉 Three.js 三件套（约 700KB），不阻塞首屏与控车
    var go = function () { loadVendor(function (ok) {
      if (!ok) { initStarted = false; showFallback(); return; }
      try { initViewer(); } catch (e) { initStarted = false; showFallback(); }
    }); };
    if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 2000 });
    else setTimeout(go, 50);
  }
  function loadVendor(done) {
    if (typeof THREE !== 'undefined' && THREE.GLTFLoader && typeof MeshoptDecoder !== 'undefined') { done(true); return; }
    var files = ['three.min.js', 'meshopt_decoder.js', 'GLTFLoader.js'];
    var bases = ['vendor/', 'https://gitee.com/xinglyunx/ChangAn-YunKong-XL/releases/download/update/'];
    (function nextBase(bi) {
      if (bi >= bases.length) { done(false); return; }
      (function nextFile(fi) {
        if (fi >= files.length) { done(typeof THREE !== 'undefined' && !!THREE.GLTFLoader); return; }
        var sc = document.createElement('script');
        var settled = false;
        var timer = setTimeout(function () { if (!settled) { settled = true; nextBase(bi + 1); } }, 8000);
        sc.onload = function () { if (settled) return; settled = true; clearTimeout(timer); nextFile(fi + 1); };
        sc.onerror = function () { if (settled) return; settled = true; clearTimeout(timer); nextBase(bi + 1); };
        sc.src = bases[bi] + files[fi];
        document.head.appendChild(sc);
      })(0);
    })(0);
  }

  function initViewer() {
  /* ---------- 渲染器 / 场景 ---------- */
  var renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
  } catch (e) { showFallback(); return; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  var scene = new THREE.Scene();
  // 窄视角长焦（原版做法）：FOV 10，距离 28，产品图式取景
  var camera = new THREE.PerspectiveCamera(10, 1, .3, 200);

  // 程序化环境贴图：竖向渐变 + 柔光带，给金属漆做反射
  (function makeEnv() {
    var c = document.createElement('canvas'); c.width = 512; c.height = 256;
    var g = c.getContext('2d');
    var grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#3a4a6b'); grad.addColorStop(.42, '#8b98ad');
    grad.addColorStop(.55, '#2a2f3a'); grad.addColorStop(1, '#0a0c10');
    g.fillStyle = grad; g.fillRect(0, 0, 512, 256);
    g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(60, 60, 130, 26); g.fillRect(330, 60, 120, 26);
    g.fillStyle = 'rgba(120,160,255,.5)'; g.fillRect(200, 40, 110, 18);
    var tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    var pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromEquirectangular(tex).texture;
    tex.dispose(); pmrem.dispose();
  })();

  scene.add(new THREE.AmbientLight(0xffffff, .4));
  var hemi = new THREE.HemisphereLight(0xffffff, 0x444444, .4); scene.add(hemi);
  var key = new THREE.DirectionalLight(0xffffff, .6);
  key.position.set(0, 10, 0); scene.add(key);
  var key2 = new THREE.DirectionalLight(0xffffff, .3);
  key2.position.set(5, 5, 5); scene.add(key2);
  var pt = new THREE.PointLight(0xffffff, 1.2);
  pt.position.set(0, 8, 0); scene.add(pt);

  /* ---------- 地面柔和阴影 ---------- */
  (function ground() {
    var c = document.createElement('canvas'); c.width = c.height = 256;
    var g = c.getContext('2d');
    var rg = g.createRadialGradient(128, 128, 10, 128, 128, 128);
    rg.addColorStop(0, 'rgba(0,0,0,.55)'); rg.addColorStop(.6, 'rgba(0,0,0,.28)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 256, 256);
    var tex = new THREE.CanvasTexture(c);
    var m = new THREE.Mesh(
      new THREE.PlaneGeometry(7.5, 4.6),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
    );
    m.rotation.x = -Math.PI / 2; m.position.y = .005; scene.add(m);
  })();

  /* ---------- 模型加载 ---------- */
  var model = null;         // 当前 GLB 场景
  var mixer = null;         // 动画混合器（车门/车窗/后备箱）
  var animations = {};      // 动画名 -> clip
  var playedAnims = {};     // 已播动画名 -> true
  var lightMeshes = {};     // 灯名 -> mesh（_LOn）
  var wheelRolls = [];      // 轮毂转动枢轴（Wheel_*_Roll_P）
  var wheelPos = [];        // 4 个轮的世界坐标（俯视胎压标注用）[{x,y,z}]
  var paintMats = [];       // 车漆材质（统一换银色）
  var beamLow = null, beamHigh = null; // 近光 / 远光光锥
  var currentModelKey = null;
  var loadingModel = false;
  var pendingModelKey = null; // 加载中收到的换型请求：排队，当前加载完成后再换，绝不悄悄丢弃

  var loader = new THREE.GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  // 灯光部件：平时隐藏，亮灯时显示（原版做法）
  var LIGHT_NAMES = [
    'Light_DRL_LOn_Ext',
    'Light_HL_LOn_Ext',
    'Light_BL_LOn_Ext',
    'Light_TL_LOn_Ext',
    'Light_L_LOn_Ext',
    'Light_R_LOn_Ext',
    'Light_L_LOn_Door_FL',
    'Light_R_LOn_Door_FR',
    'Light_L_LOn_LuggageDoor',
    'Light_R_LOn_LuggageDoor',
    'Light_TL_LOn_LuggageDoor',
    'Light_BL_LOn_LuggageDoor'
  ];

  var modelCache = {}; // key -> 已解析 gltf，换回去直接复用，不重复下载/解析
  function loadModel(key, url) {
    // 正在加载时不丢请求：记下最新要换的车型，等这次加载结束再换
    if (loadingModel) { pendingModelKey = key; return; }
    if (modelCache[key]) { hideFallback(); applyModel(key, modelCache[key]); drainPending(); return; }
    loadingModel = true;
    hideFallback();
    loader.load(url, function (gltf) {
      loadingModel = false;
      modelCache[key] = gltf;
      applyModel(key, gltf);
      drainPending();
    }, undefined, function (err) {
      loadingModel = false;
      // App 内本地模型加载失败时回落自有服务器直链（只重试一次）
      if (url && url.indexOf('models/') === 0 && MODEL_FILES[key]) {
        loadModel(key, MODEL_BASE + MODEL_FILES[key]);
        return;
      }
      // 加载失败只显示失败提示，不悄悄换成别的车型
      showFallback();
      drainPending();
    });
  }
  function applyModel(key, gltf) {
      if (model) { scene.remove(model); model = null; }
      model = gltf.scene;
      // 模型原点在地面（轮胎底部 y=0），直接放地面上
      model.position.set(0, 0, 0);
      // 移除模型自带灯光
      var rm = [];
      model.traverse(function (o) { if (o.isLight) rm.push(o); });
      rm.forEach(function (l) { if (l.parent) l.parent.remove(l); });
      // 收集灯光 / 轮毂 / 车漆，并做初始处理
      lightMeshes = {}; wheelRolls = []; wheelPos = []; paintMats = [];
      model.traverse(function (child) {
        if (!child.isMesh) return;
        var name = child.name || '';
        // 车窗玻璃半透明
        if (name === 'WindowGlass_Ext' || name.indexOf('WindowGlass') === 0) {
          if (child.material) { child.material.transparent = true; child.material.opacity = .6; }
        }
        // 灯光部件：加色混合，默认隐藏
        if (LIGHT_NAMES.indexOf(name) !== -1) {
          if (child.material) child.material.blending = THREE.AdditiveBlending;
          child.visible = false;
          lightMeshes[name] = child;
        }
        // 车漆：换银色清漆材质（轮毂的 GreyCarPaint 不跟着变）
        var isPaint = (name.indexOf('CarPaint') !== -1 || name.indexOf('Body') !== -1) && !/wheel/i.test(name);
        if (isPaint) {
          var pm = new THREE.MeshPhysicalMaterial({
            color: 0xd7dade, metalness: .1, roughness: .4,
            clearcoat: 1, clearcoatRoughness: .2,
            envMapIntensity: .5
          });
          child.material = pm;
          paintMats.push(pm);
        }
        child.castShadow = true; child.receiveShadow = true;
      });
      // 轮毂转动枢轴
      model.traverse(function (o) {
        if (/Roll_P/.test(o.name || '')) wheelRolls.push(o);
      });
      // 4 个轮的世界坐标（俯视胎压标注）：前左/前右/后左/后右
      model.updateMatrixWorld(true);
      var wp = {};
      model.traverse(function (o) {
        if (o.name === 'Wheel_FL_Roll_P') wp.fl = worldPos(o);
        if (o.name === 'Wheel_FR_Roll_P') wp.fr = worldPos(o);
        if (o.name === 'Wheel_B_Roll_P') wp.b = worldPos(o);
      });
      // 后轮共用一个枢轴，左右按车宽分开估算
      wheelPos = [
        wp.fl || { x: .8, y: .32, z: 1.43 },
        wp.fr || { x: -.8, y: .32, z: 1.43 },
        wp.b ? { x: .8, y: wp.b.y, z: wp.b.z } : { x: .8, y: .32, z: -1.26 },
        wp.b ? { x: -.8, y: wp.b.y, z: wp.b.z } : { x: -.8, y: .32, z: -1.26 }
      ];
      // 动画
      mixer = new THREE.AnimationMixer(model);
      animations = {};
      (gltf.animations || []).forEach(function (clip) { animations[clip.name] = clip; });
      playedAnims = {};
      scene.add(model);
      currentModelKey = key;
      applyLights();
      applyBodyState();
      resize();
  }
  function drainPending() {
    if (pendingModelKey && pendingModelKey !== currentModelKey) {
      var pk = pendingModelKey; pendingModelKey = null;
      loadModel(pk, modelUrlFor(pk));
    } else pendingModelKey = null;
  }
  function worldPos(o) {
    var v = new THREE.Vector3();
    o.getWorldPosition(v);
    return { x: v.x, y: v.y, z: v.z };
  }

  // 近光 / 远光光锥（车头前方，+Z 为车头方向）
  function makeBeam(len, r) {
    var geo = new THREE.ConeGeometry(r, len, 24, 1, true);
    var mat = new THREE.MeshBasicMaterial({
      color: 0xfff6d8, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    });
    var cone = new THREE.Mesh(geo, mat);
    cone.rotation.x = Math.PI / 2; // 朝 +Z（车头）
    cone.position.set(0, .55, 2.4 + len / 2);
    scene.add(cone);
    return cone;
  }
  beamLow = makeBeam(2.2, .55);
  beamHigh = makeBeam(4.2, .9);

  function setModel(key) {
    var k = canonKey(key);
    desiredModel = k;
    if (!show3d) { pendingModelKey = k; return; } // 关着不加载，只记下要换的车型
    if (k === currentModelKey && model) return;
    loadModel(k, modelUrlFor(k));
  }

  /* ---------- 相机轨道（自写，带阻尼） ---------- */
  // 车头朝 +Z，相机在前右 3/4（原版取景）：方位 0.765，俯仰 1.489，距离 28
  // 目标点与原版一致取 (0,0,0)：C236 车体包围盒 y 0~1.49、中心 0.74，目标点
  // 抬到 0.55 会把整车往画面下方压约 11% 画幅（轮子落到 61% 处），看着卡在下面
  var target = new THREE.Vector3(0, 0, 0);
  var orbit = { az: .765, pol: 1.489, dist: 28, tAz: .765, tPol: 1.489, tDist: 28 };
  var HOME = { az: .765, pol: 1.489, dist: 28 };
  var TOP = { az: Math.PI, pol: .10, dist: 34 };
  var topView = false;
  function baseDist() {
    var w = stage.clientWidth || 1, h = stage.clientHeight || 1;
    return 28 / Math.min(w / h, 1);
  }
  function applyCam() {
    var sp = Math.sin(orbit.pol), cp = Math.cos(orbit.pol);
    camera.position.set(
      target.x + orbit.dist * sp * Math.sin(orbit.az),
      target.y + orbit.dist * cp,
      target.z + orbit.dist * sp * Math.cos(orbit.az)
    );
    camera.lookAt(target);
  }
  function flyTo(pose, done) {
    orbit.tAz = pose.az; orbit.tPol = pose.pol; orbit.tDist = pose.dist;
    if (done) setTimeout(done, 650);
  }
  var ptrs = new Map(); var lastPinch = 0; var dragging = false; var moved = 0;
  canvas.addEventListener('pointerdown', function (e) {
    canvas.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragging = true; moved = 0;
    if (ptrs.size === 2) lastPinch = pinchDist();
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!ptrs.has(e.pointerId)) return;
    var p = ptrs.get(e.pointerId);
    var dx = e.clientX - p.x, dy = e.clientY - p.y;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) {
      var d = pinchDist();
      if (lastPinch > 0) orbit.tDist = clamp(orbit.tDist * (lastPinch / d), 18, 46);
      lastPinch = d;
    } else if (dragging) {
      moved += Math.abs(dx) + Math.abs(dy);
      orbit.tAz -= dx * .005;
      orbit.tPol = clamp(orbit.tPol - dy * .004, .10, 1.52);
      if (topView && moved > 12) exitTopView();
    }
  });
  function endPtr(e) {
    ptrs.delete(e.pointerId);
    if (ptrs.size === 0) dragging = false;
    if (ptrs.size < 2) lastPinch = 0;
  }
  canvas.addEventListener('pointerup', endPtr);
  canvas.addEventListener('pointercancel', endPtr);
  function pinchDist() {
    var a = Array.from(ptrs.values());
    return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  /* ---------- 俯视胎压：数值放车身外侧、车旁边（从车中心向外推，不盖车身） ---------- */
  var tpEls = [];
  var TP_L = ['左前', '右前', '左后', '右后'];
  function buildOverlay() {
    overlay.innerHTML = '';
    tpEls = [];
    var labels = TP_L;
    for (var i = 0; i < 4; i++) {
      var el = document.createElement('div');
      el.className = 'tp';
      el.innerHTML = '<span class="box">' + labels[i] + ' --<small>kPa</small></span>';
      overlay.appendChild(el); tpEls.push(el);
    }
  }
  buildOverlay();
  function updateOverlay() {
    if (!topView || !model) return;
    var w = stage.clientWidth, h = stage.clientHeight;
    // 车中心在屏幕上的位置（俯视时车头朝上，+Z 为车头）：用取景目标点，不硬编码
    var c = new THREE.Vector3(target.x, target.y, target.z).project(camera);
    var cx = (c.x * .5 + .5) * w, cy = (-c.y * .5 + .5) * h;
    for (var i = 0; i < 4; i++) {
      var p = wheelPos[i]; if (!p) continue;
      var v = new THREE.Vector3(p.x, p.y, p.z).project(camera);
      var sx = (v.x * .5 + .5) * w, sy = (-v.y * .5 + .5) * h;
      // 从车中心指向轮子的方向再向外推 64px，数值落在车身外侧
      var dx = sx - cx, dy = sy - cy;
      var len = Math.hypot(dx, dy) || 1;
      var lx = sx + dx / len * 64, ly = sy + dy / len * 64;
      lx = Math.max(48, Math.min(w - 48, lx));
      ly = Math.max(18, Math.min(h - 18, ly));
      var el = tpEls[i];
      el.style.left = lx + 'px';
      el.style.top = ly + 'px';
      // 胎压精确映射（kPa）：lfTyrePressure / rfTyrePressure / lrTyrePressure / rrTyrePressure；
      // 缺失或 ≤0 显示未获取，不拿别字段顶
      var t = tirePressures[i];
      var ok = t != null && t > 0;
      var box = el.querySelector('.box');
      box.innerHTML = TP_L[i] + ' ' + (ok ? t : '未获取') + '<small>kPa</small>';
      box.classList.toggle('bad', ok && (t < 200 || t > 300));
      box.classList.toggle('ok', ok && t >= 200 && t <= 300);
    }
  }
  function enterTopView() {
    topView = true; topBtn.classList.add('on'); topBtn.textContent = '返回 3D';
    hint.textContent = '俯视图 · 胎压';
    overlay.classList.add('show');
    flyTo(TOP);
  }
  function exitTopView() {
    topView = false; topBtn.classList.remove('on'); topBtn.textContent = '俯视 · 胎压';
    hint.textContent = '拖动旋转 · 点击俯视看胎压';
    overlay.classList.remove('show');
    flyTo({ az: HOME.az, pol: HOME.pol, dist: baseDist() });
  }
  topBtn.addEventListener('click', function () { topView ? exitTopView() : enterTopView(); });

  /* ---------- 状态驱动 ---------- */
  var flashT = 0;
  function setLight(name, on) {
    var m = lightMeshes[name];
    if (m) m.visible = !!on;
  }
  function applyLights() {
    var on = carState.engineOn;
    setLight('Light_DRL_LOn_Ext', on || carState.drl);
    setLight('Light_HL_LOn_Ext', carState.lowBeam || carState.highBeam);
    setLight('Light_TL_LOn_Ext', carState.lowBeam || carState.highBeam || on);
    setLight('Light_BL_LOn_Ext', carState.lowBeam || carState.highBeam);
    setLight('Light_TL_LOn_LuggageDoor', carState.lowBeam || carState.highBeam || on);
    setLight('Light_BL_LOn_LuggageDoor', carState.lowBeam || carState.highBeam);
    // 双闪时转向灯由渲染循环闪烁；不双闪时全部熄灭
    if (!carState.hazard) {
      setLight('Light_L_LOn_Ext', false); setLight('Light_R_LOn_Ext', false);
      setLight('Light_L_LOn_Door_FL', false); setLight('Light_R_LOn_Door_FR', false);
      setLight('Light_L_LOn_LuggageDoor', false); setLight('Light_R_LOn_LuggageDoor', false);
    }
    if (beamLow) beamLow.material.opacity = carState.lowBeam ? .16 : 0;
    if (beamHigh) beamHigh.material.opacity = carState.highBeam ? .20 : 0;
  }
  function playAnim(name, reverse) {
    if (!mixer || !animations[name]) return;
    var clip = animations[name];
    var action = mixer.clipAction(clip);
    action.reset();
    action.setLoop(THREE.LoopOnce);
    action.clampWhenFinished = true;
    if (reverse) { action.timeScale = -1; action.time = clip.duration; }
    else { action.timeScale = 1; action.time = 0; }
    action.play();
  }
  function applyBodyState() {
    if (!mixer) return;
    var map = {
      DoorOpen_FL: bodyState.doorFL, DoorOpen_FR: bodyState.doorFR,
      DoorOpen_BL: bodyState.doorBL, DoorOpen_BR: bodyState.doorBR,
      WindowOpen_FL: bodyState.winFL, WindowOpen_FR: bodyState.winFR,
      WindowOpen_BL: bodyState.winBL, WindowOpen_BR: bodyState.winBR,
      WindowOpen_T: bodyState.sunroof, LuggageDoorOpen: bodyState.trunk
    };
    Object.keys(map).forEach(function (anim) {
      var open = map[anim] === 1;
      if (open && !playedAnims[anim]) { playAnim(anim, false); playedAnims[anim] = true; }
      else if (!open && playedAnims[anim]) { playAnim(anim, true); delete playedAnims[anim]; }
    });
  }
  function setCarState(s) {
    if (!s) return;
    if (s.engineOn !== undefined) carState.engineOn = !!s.engineOn;
    if (s.drl !== undefined) carState.drl = !!s.drl;
    if (s.lowBeam !== undefined) carState.lowBeam = !!s.lowBeam;
    if (s.highBeam !== undefined) carState.highBeam = !!s.highBeam;
    if (s.hazard !== undefined) carState.hazard = !!s.hazard;
    if (s.driving !== undefined) carState.driving = !!s.driving;
    if (s.speedKmh !== undefined) carState.speedKmh = +s.speedKmh || 0;
    if (s.tirePressures && Array.isArray(s.tirePressures)) tirePressures = s.tirePressures;
    if (s.body) { bodyState = s.body; applyBodyState(); }
    applyLights();
  }
  impl = {
    setCarState: setCarState,
    setModel: setModel,
    setVisible: function (on) {
      show3d = !!on;
      if (!show3d) return;
      if (!model && !loadingModel && (pendingModelKey || desiredModel)) {
        var k = pendingModelKey || desiredModel;
        pendingModelKey = null;
        loadModel(k, modelUrlFor(k));
      } else resize();
    },
    reset: function () { setCarState({ engineOn: false, drl: false, lowBeam: false, highBeam: false, hazard: false, driving: false, speedKmh: 0 }); },
    topView: enterTopView,
    // 测试钩子：只读相机位置，供 tests/viewer3d-queue.cjs 断言相机不自己乱转
    _testCamera: function () { return { x: camera.position.x, y: camera.position.y, z: camera.position.z }; },
    // 测试钩子：只读取景目标点，供 tests/viewer3d-queue.cjs 断言纵向居中
    _testTarget: function () { return { x: target.x, y: target.y, z: target.z }; }
  };

  /* ---------- 尺寸与渲染循环 ---------- */
  function resize() {
    var w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    var bd = baseDist();
    orbit.dist = bd; orbit.tDist = bd;
    HOME.dist = bd;
    if (topView) { orbit.tDist = TOP.dist; orbit.dist = TOP.dist; }
  }
  if (window.ResizeObserver) new ResizeObserver(resize).observe(stage);
  window.addEventListener('resize', resize);
  resize(); applyCam();

  var last = performance.now();
  function loop(now) {
    requestAnimationFrame(loop);
    if (!show3d) { last = now; return; } // 开关关着：跳过混合器/相机/渲染重活
    var dt = Math.min(.05, (now - last) / 1000); last = now;
    if (mixer) mixer.update(dt);
    orbit.az += (orbit.tAz - orbit.az) * .12;
    orbit.pol += (orbit.tPol - orbit.pol) * .12;
    orbit.dist += (orbit.tDist - orbit.dist) * .12;
    applyCam();
    // 双闪
    if (carState.hazard) {
      flashT += dt;
      var on = Math.sin(flashT * 9) > 0;
      setLight('Light_L_LOn_Ext', on); setLight('Light_R_LOn_Ext', on);
      setLight('Light_L_LOn_Door_FL', on); setLight('Light_R_LOn_Door_FR', on);
      setLight('Light_L_LOn_LuggageDoor', on); setLight('Light_R_LOn_LuggageDoor', on);
    }
    // 行驶轮毂转（轮胎半径约 0.32m）
    if (carState.driving && carState.speedKmh > 0) {
      var w = (carState.speedKmh / 3.6) / .32;
      wheelRolls.forEach(function (p) { p.rotation.x -= w * dt; });
    }
    updateOverlay();
    renderer.render(scene, camera);
  }
  requestAnimationFrame(loop);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) resize(); });

  // 只加载当前车那一个：手动选择优先，其次 app.js 按当前车 series 码调 setModel 下发的；
  // 还没下发就不加载任何车模（不再默认预载 C236 再换，避免下两个 GLB）。
  // 3D 开关关着时不加载，等 setVisible(true) 再按当时要换的车型加载。
  if (show3d && desiredModel) setModel(desiredModel);
  if (pendingTop) { pendingTop = false; enterTopView(); }
  }

  // 手动选过车模：启动空闲后直接初始化并加载那一个；自动识别等 app.js 下发当前车
  if (show3d && desiredModel) ensureInit();
})();
