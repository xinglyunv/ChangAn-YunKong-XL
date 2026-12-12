// 已废弃（2026-12-12）：代理已迁入管理后台 app/admin/api/changan/route.ts，
// 本文件保留备查，不再部署。
// 免费版长安车控 — 长安官方接口代理（Vercel Serverless Function）
// 作用：前端只调同源 /api/changan，不直连长安，避免 CORS；
// 请求头、client_id 等由服务端补齐；不存用户数据、不存 token，
// token 由前端随每次请求带来、只在内存里转发。
// 接口复刻自岁岁长安 v7.8.1 拆包（com.icar.core），走长安官方云。

const crypto = require('node:crypto');

const INCALL = 'https://incallapi.changan.com.cn';
const MIOV = 'https://m.iov.changan.com.cn';
const OPEN = 'https://open.iov.changan.com.cn';

// 长安官方 App 的 client_id（从官方 App 公开提取，原版也是这么用的；
// 不是用户密钥。服务端持有，前端不出现）。
const MIOV_CLIENT_ID = '2c918082632162010163388048d60158';
const OPEN_CLIENT_ID = 'b235afd313004785bfde580c188c47bb';
const OPEN_BASIC = 'Basic YjIzNWFmZDMxMzAwNDc4NQ=='; // 官方开放网关 Basic 凭证（APK 公开字符串）

// 高频字面量收成短名：部署包 131072 字节上限，minify 不去重，重复字面量只能手写收拢。
const E = encodeURIComponent;
const YX = '已下发', NJ = '非 JSON 响应', FC = 'application/x-www-form-urlencoded', CT = 'Content-Type';

// 原版 App 的请求头，原样复刻
const H_INCALL = {
  'Accept': 'application/json, text/plain, */*',
  'vcs-app-id': 'inCall',
  'X-Requested-With': 'cn.com.changan.cvim',
  'User-Agent': 'okhttp/4.12.0',
};

const form = (obj) => new URLSearchParams(obj).toString();

async function postForm(url, body, extraHeaders = {}) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { ...H_INCALL, [CT]: FC, ...extraHeaders },
    body: typeof body === 'string' ? body : form(body),
  });
  const text = await r.text();
  try { return JSON.parse(text); } catch { return { code: -1, msg: NJ, raw: text.slice(0, 500) }; }
}

async function getJson(url, extraHeaders = {}) {
  const r = await fetch(url, { method: 'GET', headers: { ...H_INCALL, ...extraHeaders } });
  const text = await r.text();
  try { return JSON.parse(text); } catch { return { code: -1, msg: NJ, raw: text.slice(0, 500) }; }
}

function ok(res, data) { res.status(200).json({ ok: true, ...data }); }
function fail(res, message, extra = {}) { res.status(200).json({ ok: false, message, ...extra }); }
function tok(j) { return { newToken: j._newToken, newRefreshToken: j._newRefreshToken }; }

// ---- code==2（token 过期）时自动刷新一次再重试（复刻原版 b.j 的逻辑）----
// fn(token) 返回长安原始 JSON；若 code==2 且给了 refreshToken，就刷新后重试一次，
// 成功时把 newToken 带回，前端更新本地存储。
// 注意：参数名不能叫 refreshToken，否则会遮住下面同名的刷新函数，导致
// "refreshToken is not a function"——这就是之前所有数据拉不到的根因：
// 注意 2：appserver 系接口（track/history/location）返回的 code 是字符串 "2"，
// app2 系（trips/status/cars）返回的是数字 2。严格相等 j.code === 2 会漏掉
// appserver 的过期，track/history/location 就永远刷不了 token——这就是
// “行程列表能出来，点轨迹和操作记录却报 token expired”的根因。
// 所以过期判断必须同时认数字 2、字符串 "2"，以及 msg 里的 token expired。
function isExpired(j) {
  if (!j) return false;
  if (j.code === 2 || j.code === '2') return true;
  var m = String(j.msg || j.message || '');
  return /token/i.test(m) && /(expir|invalid|已过期|失效)/i.test(m);
}
async function withRefresh(fn, token, refreshTokenValue) {
  let j = await fn(token);
  if (j && isExpired(j) && refreshTokenValue) {
    // 刷新本身网络失败（抛错、或网关回了非 JSON）：这是网络问题不是 token 死了，
    // 返回网络错误让前端重试，绝不能写成“请重新登录”把登录态清掉。
    let r = null, rNet = false;
    try { r = await refreshToken(refreshTokenValue); } catch (e) { rNet = true; }
    if (r && r.code === -1) rNet = true;
    if (rNet) return { code: -1, msg: '网络请求失败', _netErr: true };
    if (r && r.code === 0 && r.data && r.data.access_token) {
      const nt = r.data.access_token;
      j = await fn(nt);
      if (j) j._newToken = nt;
      if (r.data.refresh_token) j._newRefreshToken = r.data.refresh_token;
    }
  }
  // 刷新后仍过期、或没 refreshToken 可刷：统一成“需重新登录”，
  // 前端看到就清掉旧 token 回登录页，别再拿 "token expired" 原文糊弄用户。
  // 刷新拿到的新 token 若也被拒，一并丢掉（重登拿到的才是全接口可用的 token）。
  if (j && isExpired(j)) {
    j = Object.assign({}, j, { code: 2, msg: '登录已过期，请重新登录' });
    delete j._newToken;
    delete j._newRefreshToken;
  }
  return j;
}

// ---- token 刷新：m.iov refresh_token ----
// 注意：该端点只支持 GET，POST 会返回 405 Method Not Allowed。
// 参数全放 query（client_id / refresh_token / grant_type），不带 body。
async function refreshToken(refreshToken) {
  const url = `${MIOV}/cac/api/v1/oauth2/refresh_token?client_id=${MIOV_CLIENT_ID}&refresh_token=${E(refreshToken)}&grant_type=refresh_token`;
  const j = await getJson(url);
  // 该端点回扁平 OAuth 格式 {status_code,message,access_token,expires_in,
  // refresh_token}，没有 code/data 包裹（2026-12-11 实测）。旧代码按
  // {code:0,data:{}} 认，刷新次次成功却被当失败丢弃。归一成旧形状，调用方不用改。
  if (j && !j.data && typeof j.access_token === 'string' && j.access_token) {
    return { code: 0, msg: j.message || '', data: { access_token: j.access_token, refresh_token: j.refresh_token || null, expires_in: Number(j.expires_in) || 0 } };
  }
  if (j && !j.data && (j.status_code !== undefined || j.message)) {
    const dead = String(j.status_code) === '40007' || /不合法|失效|过期|invalid|expired/i.test(j.message || '');
    return { code: dead ? 2 : (j.status_code || -1), msg: j.message || '' };
  }
  return j;
}

// ---- 开放网关 open_token：open.iov oauth/token ----
async function getOpenToken(refreshToken) {
  const url = `${OPEN}/oauth/token`;
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': OPEN_BASIC,
      [CT]: FC,
      'User-Agent': 'Dart/3.6 (dart:io)',
    },
    body: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: OPEN_CLIENT_ID, client_secret: '' }),
  });
  const text = await r.text();
  try { return JSON.parse(text); } catch { return { code: -1, msg: NJ, raw: text.slice(0, 300) }; }
}

// ---- 控车 v3：security key -> PIN 验证码 -> RSA 加密 -> execute -> 轮询 ----
// 总时限哨兵：control case 用 Promise.race 卡 9 秒（Vercel 10 秒上限内收敛），
// 超时时按 st（controlExecute 边跑边写的阶段）判断 execute 过没有：
// 已下发回“已下发”中间态，没下发回控制超时 + 阶段。
const DL_ERR = new Error('控制超时，请检查网络后重试');
let RACE_MS = 9000; // control 整段总时限；测试用 _testSetRaceMs 调小
async function controlExecute({ token, carId, cmd, pin, temp }, st) {
  st = st || {};
  st.stage = 'pin';
  // 1) PIN 验证码
  const pinRes = await postForm(`${INCALL}/app2/api/control/createPinVerifyCode`, form({ token }));
  if (pinRes.code !== 0) throw new Error(pinRes.msg || 'PIN 获取失败');
  const pinVerifyCode = typeof pinRes.data === 'string' ? pinRes.data : (pinRes.data && pinRes.data.pinVerifyCode) || '';

  // 2) 控车公钥（注意原版拼写就是 moblie，空值）
  st.stage = 'key';
  const keyRes = await getJson(`${INCALL}/app2/api/v2/security/key?carId=${E(carId)}&moblie=&token=${E(token)}`);
  if (keyRes.code !== 0) throw new Error(keyRes.msg || '公钥获取失败');
  const pubB64 = typeof keyRes.data === 'string' ? keyRes.data : (keyRes.data && (keyRes.data.publicKey || keyRes.data.key)) || '';
  if (!pubB64) throw new Error('公钥获取失败');

  // 3) RSA-OAEP(SHA-256/MGF1) 加密 {pinVerifyCode, cmd, type, pin, wifiPassword[, temperature]}
  // 2.0.9 B2：空调官方通道（openAir/closeAir）把设定温度放指令 JSON 的 temperature 字段。
  const pl = { pinVerifyCode, cmd, type: cmd, pin, wifiPassword: '' };
  if (temp !== undefined && temp !== null) pl.temperature = temp;
  const payload = JSON.stringify(pl);
  const pubKey = crypto.createPublicKey({ key: Buffer.from(pubB64, 'base64'), format: 'der', type: 'spki' });
  const cipher = crypto.publicEncrypt(
    { key: pubKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    Buffer.from(payload, 'utf8')
  );
  const s = cipher.toString('base64');

  // 4) execute
  st.stage = 'execute';
  const ex = await postForm(`${INCALL}/app2/api/v3/control/execute`, form({ carId, token, isNev: '0', s }));
  if (ex.code !== 0) throw new Error((ex.data && ex.data.msg) || ex.msg || '指令发送失败');
  const taskId = ex.data && ex.data.taskId;
  st.executed = true;
  st.taskId = taskId || null;
  if (!taskId) return { result: YX };

  // 5) 轮询 getControlInfo（单次 postForm 抛错就下一轮，不杀整单；8 轮未回执
  // 回“已下发”由前端继续查；总时限由 control case 的 race 卡 9 秒，宁可少轮几轮）
  st.stage = 'poll';
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 500));
    let info = await postForm(`${INCALL}/api/car/getControlInfo`, form({ token, carId, id: taskId, isNev: '0' })).catch(() => null);
    if (!info) continue;
    if (info.code === 0 && info.data) {
      const st2 = info.data.handleStatus;
      if (st2 === 'Completed') return { result: '成功', taskId };
      if (st2 === 'Failed') throw new Error(info.data.handleStatusDesc || '执行失败');
    }
  }
  return { result: YX, taskId, _uncertain: true };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', CT);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, message: '仅支持 POST' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const { action } = body;
  // 高频字段收成短名（与文件头 E/YX 同款做法）：minify 不去重，重复字面量只能手写收拢。
  const cid = body.carId || '', tk = body.token, rt = body.refreshToken;
  const fj = (j, m) => fail(res, j.msg || m, { raw: j });

  try {
    switch (action) {
      case 'sendCode': {
        // POST /api/sms/sendAuthcode body: phone=<手机号>
        if (!/^1\d{10}$/.test(body.phone || '')) return fail(res, '手机号格式不对');
        const j = await postForm(`${INCALL}/api/sms/sendAuthcode`, form({ phone: body.phone }));
        return res.status(200).json({ ok: j.code === 0, message: j.msg || '', raw: j });
      }
      case 'login': {
        // POST /app2/api/oauth2login/token/stageOne body: mobile=&vercode=
        if (!/^1\d{10}$/.test(body.phone || '') || !/^\d{4,6}$/.test(body.code || '')) {
          return fail(res, '手机号或验证码格式不对');
        }
        const j = await postForm(`${INCALL}/app2/api/oauth2login/token/stageOne`, form({ mobile: body.phone, vercode: body.code }));
        if (j.code !== 0 || !j.data || !j.data.access_token) {
          return fail(res, (j.data && j.data.msg) || j.msg || '登录失败', { raw: j });
        }
        return ok(res, {
          token: j.data.access_token,
          refreshToken: j.data.refresh_token || '',
          expiresIn: j.data.expires_in || 0,
          phone: body.phone,
        });
      }
      case 'refresh': {
        const j = await refreshToken(rt || '');
        if (j.code !== 0 || !j.data || !j.data.access_token) {
          return fail(res, (j.data && j.data.msg) || j.msg || '刷新 token 失败', { raw: j });
        }
        return ok(res, { token: j.data.access_token, refreshToken: j.data.refresh_token || rt, expiresIn: j.data.expires_in || 0 });
      }
      case 'cars': {
        const j = await withRefresh(
          (t) => getJson(`${INCALL}/app2/api/user/cars?type=0&token=${E(t || '')}`),
          tk, rt
        );
        if (j.code !== 0) return fj(j, '车辆列表读取失败');
        return ok(res, { cars: j.data || [], ...tok(j) });
      }
      case 'status': {
        const j = await withRefresh(
          (t) => postForm(
            `${INCALL}/app2/api/car/data?carId=${E(cid)}&ErrorAutoProjectile=false&toast=false&keys=*&isNev=0&token=${E(t || '')}`,
            ''
          ),
          tk, rt
        );
        if (j.code !== 0) return fj(j, '车况读取失败');
        return ok(res, { data: j.data || null, ...tok(j) });
      }
      case 'location': {
        const j = await withRefresh(
          (t) => postForm(
            `${INCALL}/appserver/api/cardata/getCarLocation?carId=${E(cid)}&mapType=AMap&loading=false&ErrorAutoProjectile=false&token=${E(t || '')}`,
            ''
          ),
          tk, rt
        );
        if (j.code !== 0) return fj(j, '定位失败');
        return ok(res, { data: j.data || null, ...tok(j) });
      }
      case 'trips': {
        const { startDate, endDate } = body;
        const j = await withRefresh(
          (t) => getJson(
            `${INCALL}/app2/api/driving?carId=${E(cid)}&startDate=${E(startDate || '')}&endDate=${E(endDate || '')}&loading=false&toast=false&ErrorAutoProjectile=false&token=${E(t || '')}`
          ),
          tk, rt
        );
        if (j.code !== 0) return fj(j, '行程读取失败');
        const d = j.data;
        return ok(res, { trips: Array.isArray(d) ? d : (d && d.list) || [], ...tok(j) });
      }
      case 'track': {
        const { startDate, endDate } = body;
        const j = await withRefresh(
          (t) => postForm(
            `${INCALL}/appserver/api/cardata/historyTrackFromDayTableByDate?carId=${E(cid)}&startDate=${E(startDate || '')}&endDate=${E(endDate || '')}&loading=false&toast=false&ErrorAutoProjectile=false&token=${E(t || '')}`,
            ''
          ),
          tk, rt
        );
        if (j.code !== 0) return fj(j, '轨迹读取失败');
        return ok(res, { data: j.data || null, ...tok(j) });
      }
      case 'history': {
        const page = body.page || 0, pageSize = body.pageSize || 20;
        const now = new Date();
        const fmt = (d) => d.toISOString().slice(0, 19).replace(/:/g, '%3A').replace('T', '+');
        const endTime = fmt(now);
        const start = new Date(now.getTime() - 30 * 24 * 3600 * 1000);
        const startTime = fmt(start);
        const j = await withRefresh(
          (t) => getJson(
            `${INCALL}/appserver/api/car/getControlActionHistory?carId=${E(cid)}&pageSize=${pageSize}&page=${page}&startTime=${startTime}&endTime=${endTime}&loading=false&toast=false&ErrorAutoProjectile=false&token=${E(t || '')}`
          ),
          tk, rt
        );
        if (j.code !== 0) return fj(j, '操作记录读取失败');
        const d = j.data;
        return ok(res, { list: Array.isArray(d) ? d : (d && d.list) || [], ...tok(j) });
      }
      case 'control': {
        // 控车 v3：cmd ∈ LockDoor/UnLockDoor/OpenWindow/CloseWindow/WindowSlit/
        // SkyWindowLiftUp/OpenDormer/CloseDormer/RemoteSearchCar/OpenEngine/CloseEngine/FlashLight
        const allowed = ['LockDoor', 'UnLockDoor', 'OpenWindow', 'CloseWindow', 'WindowSlit', 'SkyWindowLiftUp', 'OpenDormer', 'CloseDormer', 'RemoteSearchCar', 'OpenEngine', 'CloseEngine', 'FlashLight', 'photograph'];
        if (!allowed.includes(body.cmd)) return fail(res, '不支持的指令');
        if (!cid) return fail(res, '未绑定车辆，请先登录');
        if (!/^\d{4,8}$/.test(body.pin || '')) return fail(res, '请先输入车辆 PIN 码');
        // 总时限 9 秒 race：超时时看 st——execute 已过回“已下发”中间态，
        // 没过回控制超时；失败返回带 _stage（pin/key/execute/poll）与 executed，
        // 前端只凭它判断“到底下发没”，不再拿“网络请求失败”糊弄用户。
        const st = { stage: 'pin', executed: false, taskId: null };
        try {
          const r = await Promise.race([
            controlExecute({ token: tk, carId: cid, cmd: body.cmd, pin: body.pin }, st),
            new Promise((_, rj) => setTimeout(() => rj(DL_ERR), RACE_MS)),
          ]);
          return ok(res, r);
        } catch (e) {
          if (e === DL_ERR && st.executed) return ok(res, { result: YX, taskId: st.taskId, _uncertain: true });
          return fail(res, e.message || '执行失败', { _stage: st.stage, executed: st.executed });
        }
      }
      case 'controlStatus': {
        const j = await postForm(`${INCALL}/api/car/getControlInfo`, form({ token: tk, carId: cid, id: body.taskId, isNev: '0' }));
        if (j.code !== 0 || !j.data) return fj(j, '状态查询失败');
        return ok(res, { handleStatus: j.data.handleStatus || '', desc: j.data.handleStatusDesc || '' });
      }
      case 'air': {
        // 2.0.9 B1/B2：空调开关，两个通道。
        // 开放通道：开放网关 car-control，温度放 mapArgsJson {"temperature": N}（18–32℃）。
        // 官方通道：v3 control/execute，命令 openAir/closeAir，温度放指令 JSON 的 temperature 字段，要 PIN。
        const cmd = body.open ? 'openAir' : 'closeAir';
        const temp = (typeof body.temp === 'number' && body.temp >= 18 && body.temp <= 32) ? body.temp : null;
        if (body.channel === 'official') {
          if (!cid) return fail(res, '未绑定车辆，请先登录');
          if (!/^\d{4,8}$/.test(body.pin || '')) return fail(res, '请先输入车辆 PIN 码');
          const r = await controlExecute({ token: tk, carId: cid, cmd, pin: body.pin, temp });
          return ok(res, r);
        }
        const ot = await getOpenToken(rt || '');
        const openToken = ot.open_token || (ot.data && ot.data.open_token) || '';
        if (!openToken) return fail(res, (ot.data && ot.data.msg) || ot.msg || '换取 open_token 失败', { raw: ot });
        const r = await fetch(`${OPEN}/openc-apigw/vrtm-agent/api/v2/open/car-control/`, {
          method: 'POST',
          headers: {
            'x-vcs-nonce': 'WYYL',
            'x-vcs-timestamp': String(Math.floor(Date.now() / 1000)),
            'x-vcs-user-access-token': openToken,
            [CT]: 'application/json; charset=utf-8',
            'User-Agent': 'okhttp/3.10.0',
          },
          body: JSON.stringify({ carId: cid, mapArgsJson: temp === null ? '{}' : JSON.stringify({ temperature: temp }), senderType: 'APP', cmd }),
        });
        const text = await r.text();
        let jj; try { jj = JSON.parse(text); } catch { jj = { raw: text.slice(0, 300) }; }
        if (jj.code !== 0 && jj.code !== undefined) return fail(res, jj.msg || '空调指令失败', { raw: jj });
        return ok(res, { result: YX, raw: jj });
      }
      case 'oprec': {
        // 2.0.9 B7：操作记录。GET /appserver/api/remotecontrol/operation/getOperationByToken（token 参数），
        // 返回最近 20 条远程指令（tboxCmd/cmdSendTime/handleStatus/resultDesc）。轮询判定与记录页共用。
        const j = await withRefresh(
          (t) => getJson(`${INCALL}/appserver/api/remotecontrol/operation/getOperationByToken?token=${E(t || '')}`),
          tk, rt
        );
        if (j.code !== 0) return fj(j, '操作记录读取失败');
        const d = j.data;
        return ok(res, { list: Array.isArray(d) ? d : (d && d.list) || [], ...tok(j) });
      }
      case 'pano': {
        // 2.0.9 A6：360 全景照片。POST /appserver/api/file/getMediaFilesByUserIdAndCarId，
        // 返回车存在云上的照片（360 环视 + 车外拍照），是车端上传到云的历史照片，不是实时拍照。
        // 2.1.8：参数按原版查询串对齐——pageIndex=0&pageSize=40&carId&fileType=1&
        // ErrorAutoProjectile=false&token&isNev=0&deviceId=固定值；去掉 userId 与随机 deviceId。
        const j = await withRefresh(
          (t) => postForm(
            `${INCALL}/appserver/api/file/getMediaFilesByUserIdAndCarId`,
            form({ pageIndex: 0, pageSize: 40, carId: cid, fileType: 1, ErrorAutoProjectile: false, token: t || '', isNev: 0, deviceId: '00000000-4627-0c29-ffff-ffffef05ac4a' })
          ),
          tk, rt
        );
        if (j.code !== 0) return fj(j, '全景照片读取失败');
        return ok(res, { data: j.data || null, ...tok(j) });
      }
      default:
        return fail(res, '未知 action');
    }
  } catch (e) {
    return fail(res, e.message || '请求失败');
  }
};

// 测试用：覆盖 control 总时限（毫秒），生产代码不调用。
module.exports._testSetRaceMs = function (ms) { if (ms > 0) RACE_MS = ms; };
