/* 3D 车模查看器 — Three.js 实时渲染，加载长安官方车模包里的真车 GLB。
   模型按车型匹配（seriesCode → GLB），没绑定时用默认轿车 C236（三代逸动）。
   模型加载：App（Capacitor 原生）优先读本地打包的 models/*.glb，失败回落 pixeldrain 直链；
   浏览器 H5 直接走 pixeldrain 直链（部署包塞不下几 MB 的模型）。
   灯光按原版做法：_LOn 网格平时隐藏，亮灯时显示；车漆统一换银色。
   对外接口：window.Changan3D.setCarState({...}) / .reset() / .setModel(key) / .topView()。
   Three.js + MeshoptDecoder + GLTFLoader 走 CDN（r147 UMD），加载失败显示 fallback。 */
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

  function showFallback() { if (fallback) fallback.classList.remove('hidden'); }
  function hideFallback() { if (fallback) fallback.classList.add('hidden'); }

  if (typeof THREE === 'undefined' || typeof THREE.GLTFLoader === 'undefined') { showFallback(); return; }
  if (typeof MeshoptDecoder === 'undefined') { showFallback(); return; }

  /* ---------- 车型 → 模型 URL（长安官方车模包，真车 GLB） ---------- */
  var MODEL_URLS = {
    c211:    'https://pixeldrain.com/api/file/UZFEM8YG',  // 逸动PLUS · 轿车
    c236:    'https://pixeldrain.com/api/file/VHaMFwUS',  // 三代逸动（默认）
    c281:    'https://pixeldrain.com/api/file/aXq35Er8',  // 轿车
    c281_p:  'https://pixeldrain.com/api/file/dnBa3n8k',  // 轿车 · 插混
    c589:    'https://pixeldrain.com/api/file/AaWTiW4f',  // 轿车
    c589_p:  'https://pixeldrain.com/api/file/jmXZXuoA',  // 轿车 · 插混
    cd569:   'https://pixeldrain.com/api/file/qymSC93d',  // SUV
    s202:    'https://pixeldrain.com/api/file/c3zgwnFT',  // SUV
    s203:    'https://pixeldrain.com/api/file/zyRwWKcv',  // SUV
    s203_p:  'https://pixeldrain.com/api/file/XB2wY2BP',  // SUV · 插混
    s311:    'https://pixeldrain.com/api/file/D33SvF4C',  // SUV
    s311_p:  'https://pixeldrain.com/api/file/q4i212Qf',  // SUV · 插混
    s311mca: 'https://pixeldrain.com/api/file/LJw9ZyjK'   // SUV
  };
  var DEFAULT_MODEL = 'c236';
  /* App 内本地模型文件名（public/models/，打包进 App）；H5 不用本地路径 */
  var MODEL_FILES = {
    c211: 'C211.glb', c236: 'C236.glb', c281: 'C281.glb', c281_p: 'C281_P.glb',
    c589: 'C589.glb', c589_p: 'C589_P.glb', cd569: 'CD569.glb', s202: 'S202.glb',
    s203: 'S203.glb', s203_p: 'S203_P.glb', s311: 'S311.glb', s311_p: 'S311_P.glb',
    s311mca: 'S311MCA.glb'
  };
  function isNativeApp() { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); }
  function modelUrlFor(key) {
    if (isNativeApp() && MODEL_FILES[key]) return 'models/' + MODEL_FILES[key];
    return MODEL_URLS[key];
  }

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
  var camera = new THREE.PerspectiveCamera(10, 1, 0.3, 200);

  // 程序化环境贴图：竖向渐变 + 柔光带，给金属漆做反射
  (function makeEnv() {
    var c = document.createElement('canvas'); c.width = 512; c.height = 256;
    var g = c.getContext('2d');
    var grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#3a4a6b'); grad.addColorStop(0.42, '#8b98ad');
    grad.addColorStop(0.55, '#2a2f3a'); grad.addColorStop(1, '#0a0c10');
    g.fillStyle = grad; g.fillRect(0, 0, 512, 256);
    g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(60, 60, 130, 26); g.fillRect(330, 60, 120, 26);
    g.fillStyle = 'rgba(120,160,255,.5)'; g.fillRect(200, 40, 110, 18);
    var tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    var pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromEquirectangular(tex).texture;
    tex.dispose(); pmrem.dispose();
  })();

  scene.add(new THREE.AmbientLight(0xffffff, 0.4));
  var hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.4); scene.add(hemi);
  var key = new THREE.DirectionalLight(0xffffff, 0.6);
  key.position.set(0, 10, 0); scene.add(key);
  var key2 = new THREE.DirectionalLight(0xffffff, 0.3);
  key2.position.set(5, 5, 5); scene.add(key2);
  var pt = new THREE.PointLight(0xffffff, 1.2);
  pt.position.set(0, 8, 0); scene.add(pt);

  /* ---------- 地面柔和阴影 ---------- */
  (function ground() {
    var c = document.createElement('canvas'); c.width = c.height = 256;
    var g = c.getContext('2d');
    var rg = g.createRadialGradient(128, 128, 10, 128, 128, 128);
    rg.addColorStop(0, 'rgba(0,0,0,.55)'); rg.addColorStop(0.6, 'rgba(0,0,0,.28)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 256, 256);
    var tex = new THREE.CanvasTexture(c);
    var m = new THREE.Mesh(
      new THREE.PlaneGeometry(7.5, 4.6),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
    );
    m.rotation.x = -Math.PI / 2; m.position.y = 0.005; scene.add(m);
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

  function loadModel(key, url) {
    if (loadingModel) return;
    loadingModel = true;
    hideFallback();
    loader.load(url, function (gltf) {
      loadingModel = false;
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
          if (child.material) { child.material.transparent = true; child.material.opacity = 0.6; }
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
            color: 0xd7dade, metalness: 0.1, roughness: 0.4,
            clearcoat: 1, clearcoatRoughness: 0.2,
            envMapIntensity: 0.5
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
        wp.fl || { x: 0.8, y: 0.32, z: 1.43 },
        wp.fr || { x: -0.8, y: 0.32, z: 1.43 },
        wp.b ? { x: 0.8, y: wp.b.y, z: wp.b.z } : { x: 0.8, y: 0.32, z: -1.26 },
        wp.b ? { x: -0.8, y: wp.b.y, z: wp.b.z } : { x: -0.8, y: 0.32, z: -1.26 }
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
    }, undefined, function (err) {
      loadingModel = false;
      // App 内本地模型加载失败时回落 pixeldrain 直链（只重试一次）
      if (url && url.indexOf('models/') === 0 && MODEL_URLS[key]) {
        console.warn('本地模型加载失败，回落远程', key);
        loadModel(key, MODEL_URLS[key]);
        return;
      }
      console.error('模型加载失败', key, err);
      showFallback();
    });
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
    cone.position.set(0, 0.55, 2.4 + len / 2);
    scene.add(cone);
    return cone;
  }
  beamLow = makeBeam(2.2, 0.55);
  beamHigh = makeBeam(4.2, 0.9);

  function setModel(key) {
    var k = (key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!MODEL_URLS[k]) k = DEFAULT_MODEL;
    if (k === currentModelKey && model) return;
    loadModel(k, modelUrlFor(k));
  }

  /* ---------- 相机轨道（自写，带阻尼） ---------- */
  // 车头朝 +Z，相机在前右 3/4（原版取景）：方位 0.765，俯仰 1.489，距离 28
  var target = new THREE.Vector3(0, 0.55, 0);
  var orbit = { az: 0.765, pol: 1.489, dist: 28, tAz: 0.765, tPol: 1.489, tDist: 28 };
  var HOME = { az: 0.765, pol: 1.489, dist: 28 };
  var TOP = { az: Math.PI, pol: 0.10, dist: 34 };
  var topView = false;
  var idleTimer = 0;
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
    dragging = true; moved = 0; idleTimer = 0;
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
      orbit.tAz -= dx * 0.005;
      orbit.tPol = clamp(orbit.tPol - dy * 0.004, 0.10, 1.52);
      if (topView && moved > 12) exitTopView();
    }
    idleTimer = 0;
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
  function buildOverlay() {
    overlay.innerHTML = '';
    tpEls = [];
    var labels = ['左前', '右前', '左后', '右后'];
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
    // 车中心在屏幕上的位置（俯视时车头朝上，+Z 为车头）
    var c = new THREE.Vector3(0, 0.55, 0).project(camera);
    var cx = (c.x * 0.5 + 0.5) * w, cy = (-c.y * 0.5 + 0.5) * h;
    for (var i = 0; i < 4; i++) {
      var p = wheelPos[i]; if (!p) continue;
      var v = new THREE.Vector3(p.x, p.y, p.z).project(camera);
      var sx = (v.x * 0.5 + 0.5) * w, sy = (-v.y * 0.5 + 0.5) * h;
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
      box.innerHTML = ['左前', '右前', '左后', '右后'][i] + ' ' + (ok ? t : '未获取') + '<small>kPa</small>';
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
    if (beamLow) beamLow.material.opacity = carState.lowBeam ? 0.16 : 0;
    if (beamHigh) beamHigh.material.opacity = carState.highBeam ? 0.20 : 0;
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
  window.Changan3D = {
    setCarState: setCarState,
    setModel: setModel,
    reset: function () { setCarState({ engineOn: false, drl: false, lowBeam: false, highBeam: false, hazard: false, driving: false, speedKmh: 0 }); },
    topView: enterTopView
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
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (mixer) mixer.update(dt);
    orbit.az += (orbit.tAz - orbit.az) * 0.12;
    orbit.pol += (orbit.tPol - orbit.pol) * 0.12;
    orbit.dist += (orbit.tDist - orbit.dist) * 0.12;
    idleTimer += dt;
    if (!dragging && !topView && idleTimer > 4) orbit.tAz += dt * 0.05;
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
      var w = (carState.speedKmh / 3.6) / 0.32;
      wheelRolls.forEach(function (p) { p.rotation.x -= w * dt; });
    }
    updateOverlay();
    renderer.render(scene, camera);
  }
  requestAnimationFrame(loop);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) resize(); });

  // 默认先加载通用轿车 C211；绑定车辆后 app.js 按 seriesCode 调 setModel 换型
  loadModel(DEFAULT_MODEL, modelUrlFor(DEFAULT_MODEL));
})();
