/* 2.1.8 第二批修复 · 360 全景测试：Node + jsdom 跑真实 public/app.js + public/features209.js + index.html。
   覆盖：取图参数对齐（原版查询串/固定 deviceId/无 userId）、parsePano 白名单（含 thumbnail 等）与
   相对路径只记日志不补全、空缓存不粘滞（空数组不短路 + 60 秒 TTL）、进全景页强制重拉、
   shootPhoto 首张 URL 变化判定新照片、60 秒无新照片提示“已下发、稍后刷新查看”而非判失败、
   图片 onerror 兜底（隐藏裂图 + “照片加载失败” + 脱敏日志只记 host）、取图脱敏日志、
   首次登录后拉一次全景、原始数据页状态诊断区、首页常驻状态行。
   运行：node tests/pano-218.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(APP, 'public', 'app.js'), 'utf8');
const F209_SRC = fs.readFileSync(path.join(APP, 'public', 'features209.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(APP, 'public', 'index.html'), 'utf8');
const API_SRC = fs.readFileSync(path.join(APP, 'api', 'changan.js'), 'utf8');
const DIRECT_SRC = fs.readFileSync(path.join(APP, 'public', 'changan-direct.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIXED_DEV = '00000000-4627-0c29-ffff-ffffef05ac4a';

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

function makeFetch(env) {
  return async function fetch(url, opts = {}) {
    const u = String(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    env.calls.push({ url: u, body });
    if (u.indexOf('/Api') !== -1) {
      return { ok: true, status: 200, json: async () => ({ Time: 0, Status: 0, Msg: 'ok', Data: {} }) };
    }
    if (u.indexOf('/admin/api/') !== -1 && u.indexOf('/api/changan') === -1) return { ok: true, status: 200, json: async () => ({}) };
    if (u.indexOf('/api/changan') !== -1) {
      const a = (body || {}).action;
      if (a === 'cars') return { ok: true, status: 200, json: async () => ({ ok: true, cars: [{ carId: 'c1', carName: '逸动', seriesCode: 'C236', seriesName: '', plateNo: '京A12345', vin: 'VIN1' }] }) };
      if (a === 'status') return { ok: true, status: 200, json: async () => ({ ok: true, data: env.statusData }) };
      if (a === 'location') return { ok: true, status: 200, json: async () => ({ ok: true, data: { address: '测试地址', longitude: 116.4, latitude: 39.9, speed: 0, updatetime: '2026-12-07 10:00:00' } }) };
      if (a === 'trips') return { ok: true, status: 200, json: async () => ({ ok: true, trips: [] }) };
      if (a === 'oprec') {
        const now = new Date(Date.now() + 1000).toISOString().replace('T', ' ').slice(0, 19);
        return { ok: true, status: 200, json: async () => ({ ok: true, list: [{ tboxCmd: 'photograph', handleStatus: 'Completed', cmdSendTime: now }] }) };
      }
      if (a === 'pano') {
        env.panoCalls.push(body);
        const data = env.panoQueue.length ? env.panoQueue.shift() : env.panoLast;
        env.panoLast = data;
        return { ok: true, status: 200, json: async () => ({ ok: true, data }) };
      }
      if (a === 'control') return { ok: true, status: 200, json: async () => ({ ok: true, result: '已下发' }) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    throw new Error('unexpected fetch: ' + u);
  };
}

async function boot(env) {
  const dom = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  if (typeof window.AbortSignal.timeout !== 'function') {
    window.AbortSignal.timeout = (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  window.fetch = makeFetch(env);
  window.open = (u) => { env.opened.push(u); return null; };
  window.Changan3D = { setModel: () => {}, setCarState: () => {}, setVisible: () => {}, reset: () => {} };
  window.CAULOG = { log: (c, m) => { env.logs.push(c + ':' + m); }, scrub: (m) => m, call: () => {} };
  window.localStorage.setItem('changan_token', 'CT-TEST');
  window.localStorage.setItem('changan_refresh', 'CR-TEST');
  window.localStorage.setItem('changan_phone', '13800000000');
  window.eval(APP_SRC);
  window.eval(F209_SRC);
  await sleep(400);
  return { env, dom, window, document: window.document, ls: window.localStorage, close: () => dom.window.close() };
}

async function waitFor(fn, timeout = 5000, step = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (fn()) return true; await sleep(step); }
  return fn();
}

function newEnv(statusData, panoQueue) {
  return {
    calls: [], opened: [], logs: [], panoCalls: [], panoQueue: panoQueue || [], panoLast: [],
    statusData: statusData || { remainingfuel: 60, fuelleftover: 30, remainedoilmile: 400, fuelconsumption100km: 7.5, lftyrepressure: 240, rftyrepressure: 242, lrtyrepressure: 238, rrtyrepressure: 241, environmentaltemp: 12, totalmileage: 12345, enginestatus: 0, vehicletemperature: 13, updatetime: '2026-12-08 10:00:00' },
  };
}

(async function main() {
  // 静态：取图参数对齐（代理 + 原生）
  check('api/changan.js pano 用固定 deviceId', API_SRC.includes("deviceId: '" + FIXED_DEV + "'"));
  check('api/changan.js pano 有 pageIndex/pageSize/fileType/isNev', API_SRC.includes('pageIndex: 0') && API_SRC.includes('pageSize: 40') && API_SRC.includes('fileType: 1') && API_SRC.includes('isNev: 0'));
  check('api/changan.js pano 有 ErrorAutoProjectile=false', API_SRC.includes('ErrorAutoProjectile: false'));
  check('api/changan.js pano 不再传 userId/deviceId 参数', !/case 'pano'[\s\S]{0,900}userId: body/.test(API_SRC) && !/case 'pano'[\s\S]{0,900}deviceId: body/.test(API_SRC));
  check('changan-direct.js pano 用固定 deviceId', DIRECT_SRC.includes("deviceId: '" + FIXED_DEV + "'"));
  check('changan-direct.js pano 有 pageIndex/pageSize/fileType/isNev', DIRECT_SRC.includes('pageIndex: 0') && DIRECT_SRC.includes('pageSize: 40') && DIRECT_SRC.includes('fileType: 1') && DIRECT_SRC.includes('isNev: 0'));
  check('changan-direct.js pano 不再传 userId/deviceId 参数', !/case 'pano'[\s\S]{0,600}userId: extra/.test(DIRECT_SRC) && !/case 'pano'[\s\S]{0,600}deviceId: extra/.test(DIRECT_SRC));
  check('features209.js 不再传 userId/deviceId 取图', !F209_SRC.includes("userId: ''") && !F209_SRC.includes("deviceId: LSget('changan_device_id')"));

  // 启动 A：取图 + 解析 + 日志 + 诊断区 + 首页状态行
  const envA = newEnv(
    { remainingfuel: 60, fuelleftover: 30, remainedoilmile: 400, fuelconsumption100km: 7.5, lftyrepressure: 240, rftyrepressure: 242, lrtyrepressure: 238, rrtyrepressure: 241, environmentaltemp: 12, totalmileage: 12345, enginestatus: 2, enginespeed: 850, driverdoorlock: 1, frontleftwindow: 0, skywindowsstatus: 2, updatetime: new Date().toISOString().replace('T', ' ').slice(0, 19) },
    [[{ url: 'https://img.example.com/a.jpg', createTime: '2026-12-10 10:00:00' }]]
  );
  const tA = await boot(envA);
  const docA = tA.document;
  await waitFor(() => !docA.getElementById('app').classList.contains('hidden'), 5000);
  await waitFor(() => envA.panoCalls.length >= 1, 5000);
  await waitFor(() => envA.logs.some((l) => l.indexOf('取图 ok') !== -1), 5000);
  check('首次登录成功后自动拉一次全景', envA.panoCalls.length >= 1, 'panoCalls=' + envA.panoCalls.length);
  check('取图调用不带 userId/deviceId', envA.panoCalls.length > 0 && !('userId' in envA.panoCalls[0]) && !('deviceId' in envA.panoCalls[0]), JSON.stringify(envA.panoCalls[0] || {}));
  check('取图脱敏日志：返回/解析条数 + 首条只记 host', envA.logs.some((l) => /^pano:取图 ok 返回条数=1 解析后=1 首条=https:\/\/img\.example\.com$/.test(l)), envA.logs.filter((l) => l.indexOf('取图 ok') !== -1).join(' | '));
  check('取图日志不含图片路径/query', !envA.logs.some((l) => l.indexOf('/a.jpg') !== -1));

  // parsePano 白名单 + 相对路径只记日志
  const parsed = tA.window.CA209._testParsePano({ list: [
    { thumbnail: 'https://img.example.com/t.jpg', createTime: '2026-12-10 10:00:00' },
    { thumb: 'https://img.example.com/th.png' },
    { imgurl: 'https://img.example.com/i.webp' },
    { downloadurl: 'https://img.example.com/d.jpg' },
    { previewurl: 'https://img.example.com/p.jpg' },
    { url: '/rel/f.jpg' },
    { url: 'https://img.example.com/g.jpg' },
  ] });
  check('parsePano 认 thumbnail/thumb/imgurl/downloadurl/previewurl', parsed.length === 6, 'len=' + parsed.length);
  check('parsePano 首条是时间最新的 thumbnail', parsed[0] && parsed[0].url === 'https://img.example.com/t.jpg', parsed[0] && parsed[0].url);
  check('parsePano 相对路径不补全、不进列表', parsed.every((p) => p.url.indexOf('/rel/') === -1));
  check('parsePano 相对路径记日志', envA.logs.some((l) => l.indexOf('相对路径图片值未补全 key=url') !== -1), envA.logs.filter((l) => l.indexOf('相对路径') !== -1).join(' | '));

  // 一条记录含 url+thumbnail 只解析出 1 张：网格用缩略图、大图用原图
  const dual = tA.window.CA209._testParsePano([
    { url: 'https://img.example.com/full1.jpg', thumbnail: 'https://img.example.com/thumb1.jpg', createTime: '2026-12-10 11:00:00', dir: 'P' },
    { url: 'https://img.example.com/full2.jpg', thumbnail: 'https://img.example.com/thumb2.jpg', createTime: '2026-12-10 11:00:00', dir: 'F' },
    { url: 'https://img.example.com/full3.jpg', previewurl: 'https://img.example.com/thumb3.jpg', createTime: '2026-12-10 11:00:00', direction: 'left' },
    { url: 'https://img.example.com/full4.jpg', thumb: 'https://img.example.com/thumb4.jpg', createTime: '2026-12-10 11:00:00', fileName: 'car_R_1.jpg' },
  ]);
  check('一条记录含 url+thumbnail 只解析出 1 张（4 条记录=4 张）', dual.length === 4, 'len=' + dual.length);
  check('同组按方向排序 前/左/后/右', dual.map((p) => p.dir).join('') === 'FDRP', dual.map((p) => p.dir).join(','));
  check('条目保留双地址：url=原图 thumb=缩略图', dual[0].url === 'https://img.example.com/full2.jpg' && dual[0].thumb === 'https://img.example.com/thumb2.jpg', JSON.stringify(dual[0]));
  check('条目记字段名 urlKey/thumbKey', dual[0].urlKey === 'url' && dual[0].thumbKey === 'thumbnail', JSON.stringify(dual[0]));
  const nested = tA.window.CA209._testParsePano({ data: { list: [{ url: 'https://img.example.com/n.jpg', thumbnail: 'https://img.example.com/nt.jpg', extra: { url: 'https://img.example.com/n.jpg', thumbnail: 'https://img.example.com/nt.jpg' } }] } });
  check('嵌套重复结构不数重', nested.length === 1, 'len=' + nested.length);

  // 首页常驻状态行（真实形态 mock：2+850→872 转速波动判运行中、driverDoorLock:1 未锁、天窗 2 全开、窗 0 已关、门无字段未获取）
  tA.window.CA.rs(Object.assign({}, envA.statusData, { enginespeed: 872, updatetime: new Date(Date.now() + 60000).toISOString().replace('T', ' ').slice(0, 19) }));
  await sleep(200);
  const hs = (docA.getElementById('hsRow') || {}).textContent || '';
  check('首页状态行：锁未锁', hs.indexOf('锁 未锁') !== -1, hs);
  check('首页状态行：发动机运行中（2+850）', hs.indexOf('发动机 运行中') !== -1, hs);
  check('首页状态行：车窗已关（单扇 0）', hs.indexOf('车窗 已关') !== -1, hs);
  check('首页状态行：天窗全开（枚举 2）', hs.indexOf('天窗 全开') !== -1, hs);
  check('首页状态行：门未获取（无门字段）', hs.indexOf('门 未获取') !== -1, hs);
  check('控车页发动机格：运行中', (docA.getElementById('cs-OpenEngine') || {}).textContent === '发动机运行中', (docA.getElementById('cs-OpenEngine') || {}).textContent);
  check('控车页天窗格：天窗全开', (docA.getElementById('cs-OpenDormer') || {}).textContent === '天窗全开', (docA.getElementById('cs-OpenDormer') || {}).textContent);

  // 原始数据页状态诊断区
  tA.window.CA209.onPane('rawdata');
  await sleep(200);
  const raw = (docA.getElementById('rawList') || {}).textContent || '';
  check('原始数据页有状态诊断区', raw.indexOf('状态诊断') !== -1);
  check('诊断区：锁命中 driverdoorlock=1', raw.indexOf('driverdoorlock = 1') !== -1, raw.slice(0, 400));
  check('诊断区：发动机命中 enginestatus=2', raw.indexOf('enginestatus = 2') !== -1);
  check('诊断区：天窗命中 skywindowsstatus=2', raw.indexOf('skywindowsstatus = 2') !== -1);
  check('诊断区：挡位未命中并列出候选', raw.indexOf('挡位') !== -1 && raw.indexOf('未命中，候选：gear') !== -1);
  check('诊断区：驻车未命中并列出候选（不编字段）', raw.indexOf('驻车') !== -1 && raw.indexOf('未命中，候选：parkstatus') !== -1);
  tA.close();

  // 启动 B：空缓存不粘滞 + 进全景页强制重拉 + onerror 兜底
  const envB = newEnv(undefined, [[], [{ url: 'https://img.example.com/new.jpg', createTime: '2026-12-10 10:05:00' }]]);
  const tB = await boot(envB);
  const docB = tB.document;
  await waitFor(() => !docB.getElementById('app').classList.contains('hidden'), 5000);
  await waitFor(() => envB.panoCalls.length >= 1, 5000);
  await waitFor(() => envB.logs.some((l) => l.indexOf('取图 ok') !== -1), 5000);
  const n0 = envB.panoCalls.length;
  await tB.window.CA209._testLoadPhotos(false);
  await sleep(200);
  check('空缓存不粘滞：loadPhotos(false) 再次发请求', envB.panoCalls.length === n0 + 1, 'before=' + n0 + ' after=' + envB.panoCalls.length);
  const gridImgs = docB.querySelectorAll('#panoGrid img');
  check('空缓存后重拉出照片进网格', gridImgs.length === 1, 'imgs=' + gridImgs.length);
  const n1 = envB.panoCalls.length;
  tB.window.CA209.onPane('pano');
  await sleep(300);
  check('进全景页强制重拉（loadPhotos(true)）', envB.panoCalls.length === n1 + 1, 'before=' + n1 + ' after=' + envB.panoCalls.length);
  const imgB = docB.querySelector('#panoGrid img');
  imgB.dispatchEvent(new tB.window.Event('error'));
  await sleep(100);
  check('图片加载失败隐藏裂图', imgB.style.display === 'none');
  check('图片加载失败显示提示文案', (docB.getElementById('panoGrid').textContent || '').indexOf('照片加载失败') !== -1);
  check('图片失败日志记字段名+host 不记完整 URL', envB.logs.some((l) => l === 'pano:图片加载失败 key=url https://img.example.com'), envB.logs.filter((l) => l.indexOf('图片加载失败') !== -1).join(' | '));
  check('图片失败日志不含图片路径', !envB.logs.some((l) => l.indexOf('/new.jpg') !== -1));
  tB.close();

  // 启动 C：shootPhoto 首张 URL 变化判定新照片
  const envC = newEnv(undefined, [[{ url: 'https://img.example.com/old.jpg', createTime: '2026-12-10 09:00:00' }]]);
  const tC = await boot(envC);
  const docC = tC.document;
  await waitFor(() => !docC.getElementById('app').classList.contains('hidden'), 5000);
  await waitFor(() => envC.panoCalls.length >= 1, 5000);
  await waitFor(() => envC.logs.some((l) => l.indexOf('取图 ok') !== -1), 5000);
  tC.window.sessionStorage.setItem('changan_pin', '1234');
  envC.panoQueue.push([{ url: 'https://img.example.com/new2.jpg', createTime: '2026-12-10 10:06:00' }]);
  const shootP = tC.window.CA209._testShootPhoto();
  await shootP;
  check('shootPhoto 首张 URL 变化判定新照片：toast 已上传', (docC.getElementById('toast').textContent || '') === '已上传', docC.getElementById('toast').textContent);
  check('shootPhoto 轮询日志记 verdict 与前后条数', envC.logs.some((l) => /^pano:photograph 轮询 verdict=新照片 前=1 后=1$/.test(l)), envC.logs.filter((l) => l.indexOf('轮询 verdict') !== -1).join(' | '));
  tC.close();

  // 启动 D：shootPhoto 60 秒无新照片 → “已下发、稍后刷新查看”（用 _testSetShootMs 缩短时限，不等 60 秒）
  const envD = newEnv(undefined, [[{ url: 'https://img.example.com/old.jpg', createTime: '2026-12-10 09:00:00' }]]);
  const tD = await boot(envD);
  const docD = tD.document;
  await waitFor(() => !docD.getElementById('app').classList.contains('hidden'), 5000);
  await waitFor(() => envD.panoCalls.length >= 1, 5000);
  await waitFor(() => envD.logs.some((l) => l.indexOf('取图 ok') !== -1), 5000);
  tD.window.sessionStorage.setItem('changan_pin', '1234');
  tD.window.CA209._testSetShootMs(100);
  await tD.window.CA209._testShootPhoto();
  check('shootPhoto 超时不判失败：toast 已下发、稍后刷新查看', (docD.getElementById('toast').textContent || '') === '已下发、稍后刷新查看', docD.getElementById('toast').textContent);
  check('shootPhoto 超时日志记 verdict=超时未见新照片', envD.logs.some((l) => l.indexOf('photograph 轮询 verdict=超时未见新照片') !== -1), envD.logs.filter((l) => l.indexOf('轮询 verdict') !== -1).join(' | '));
  tD.close();

  // 启动 E：双地址记录网格只出 1 张、用缩略图；裂图先换原图重试，再失败才提示
  const envE = newEnv(undefined, [[{ url: 'https://img.example.com/full.jpg', thumbnail: 'https://img.example.com/thumb.jpg', createTime: '2026-12-10 12:00:00', dir: 'F' }]]);
  const tE = await boot(envE);
  const docE = tE.document;
  await waitFor(() => !docE.getElementById('app').classList.contains('hidden'), 5000);
  await waitFor(() => envE.logs.some((l) => l.indexOf('取图 ok') !== -1), 5000);
  const gridE = docE.querySelectorAll('#panoGrid img');
  check('双地址记录网格只出 1 张', gridE.length === 1, 'imgs=' + gridE.length);
  check('网格用缩略图地址', gridE[0] && gridE[0].src === 'https://img.example.com/thumb.jpg', gridE[0] && gridE[0].src);
  check('计数显示共 1 张', (docE.getElementById('panoTime').textContent || '').indexOf('共 1 张') !== -1, docE.getElementById('panoTime').textContent);
  check('方向标签显示前', (docE.getElementById('panoGrid').textContent || '').indexOf('前') !== -1, docE.getElementById('panoGrid').textContent);
  gridE[0].dispatchEvent(new tE.window.Event('error'));
  await sleep(50);
  check('缩略图裂图先换原图重试', gridE[0].src === 'https://img.example.com/full.jpg' && gridE[0].style.display !== 'none', gridE[0].src);
  check('重试日志记两端字段名+host', envE.logs.some((l) => l === 'pano:图片加载失败换地址重试 key=thumbnail https://img.example.com -> key=url https://img.example.com'), envE.logs.filter((l) => l.indexOf('重试') !== -1).join(' | '));
  gridE[0].dispatchEvent(new tE.window.Event('error'));
  await sleep(50);
  check('重试再失败才隐藏+提示', gridE[0].style.display === 'none' && (docE.getElementById('panoGrid').textContent || '').indexOf('照片加载失败') !== -1);
  check('最终失败日志记原图字段名', envE.logs.some((l) => l === 'pano:图片加载失败 key=url https://img.example.com'), envE.logs.filter((l) => l.indexOf('图片加载失败') !== -1).join(' | '));
  tE.close();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n总计：${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) { console.log('失败项：'); failed.forEach((r) => console.log(`  ${r.name}`)); }
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
