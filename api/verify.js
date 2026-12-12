// 已废弃（2026-12-12）：代理已迁入管理后台 app/admin/api/changan/route.ts，
// 本文件保留备查，不再部署。
// 免费版长安车控 — 验证代理（Vercel Serverless Function）
// 作用：前端只调同源 /api/verify，由服务端带应用标识转发到验证平台，
// 既解决浏览器跨域白名单问题，也让应用标识不出现在前端代码里。
// 后台配置（登录模式、公告、版本、云变量）已由用户配好。

const VERIFY_BASE = 'https://api.xxauth.com/open/v1';

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Anon-ID');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const appId = process.env.XXAUTH_APP_ID || '';
  if (!appId) return res.status(200).json({ ok: false, message: '服务端未配置应用标识' });

  // 路径来自 ?path=init 或 ?path=announcements 等；其余 query 原样透传
  const url = new URL(req.url, 'http://localhost');
  const path = (url.searchParams.get('path') || 'init').replace(/^\/+/, '');
  url.searchParams.delete('path');
  const target = `${VERIFY_BASE}/${path}${url.search ? '?' + url.searchParams.toString() : ''}`;

  const headers = { 'app_id': appId, 'Accept': 'application/json' };
  const anon = req.headers['x-anon-id'];
  if (anon) headers['X-Anon-ID'] = anon;
  if (req.headers['x-card-no']) headers['card_no'] = req.headers['x-card-no'];
  if (req.headers['x-user-id']) headers['user_id'] = req.headers['x-user-id'];

  try {
    const init = { method: req.method, headers };
    if (req.method === 'POST' && req.body !== undefined && req.body !== '') {
      init.headers['Content-Type'] = 'application/json';
      init.body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    }
    const r = await fetch(target, init);
    const text = await r.text();
    res.setHeader('Content-Type', 'application/json');
    return res.status(r.status).send(text);
  } catch (e) {
    return res.status(200).json({ ok: false, code: -1, message: '验证请求失败：' + (e.message || '') });
  }
};
