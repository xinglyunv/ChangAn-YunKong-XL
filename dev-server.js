// 本地联调服务器（模拟 Vercel：静态前端 + serverless API），仅供本地测试。
// 用法：node /home/hatch/workspace/changan-app/dev-server.js
// 打开 http://localhost:3000
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = '/home/hatch/workspace/changan-app';
const PUB = path.join(ROOT, 'public');

// 读本地 .env（600）
for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) process.env[m[1].trim()] = m[2].trim();
}

const changan = require(path.join(ROOT, 'api/changan.js'));
const verify = require(path.join(ROOT, 'api/verify.js'));

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json' };

function mockRes(raw) {
  const res = {
    statusCode: 200, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(o) { raw.writeHead(this.statusCode, { 'Content-Type': 'application/json', ...this.headers }); raw.end(JSON.stringify(o)); },
    send(t) { raw.writeHead(this.statusCode, { 'Content-Type': this.headers['Content-Type'] || 'application/json', ...this.headers }); raw.end(t); },
    end() { raw.writeHead(this.statusCode, this.headers); raw.end(); },
  };
  return res;
}

const server = http.createServer(async (req, raw) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/changan' || url.pathname === '/api/verify') {
      let body = '';
      for await (const c of req) body += c;
      let parsed = body;
      try { parsed = body ? JSON.parse(body) : {}; } catch { parsed = {}; }
      const mockReq = { method: req.method, url: req.url, body: parsed, headers: req.headers };
      const handler = url.pathname === '/api/changan' ? changan : verify;
      return handler(mockReq, mockRes(raw));
    }
    // 静态文件
    let fp = path.join(PUB, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!fp.startsWith(PUB) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      raw.writeHead(404, { 'Content-Type': 'text/plain' });
      return raw.end('404');
    }
    raw.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(raw);
  } catch (e) {
    raw.writeHead(500, { 'Content-Type': 'application/json' });
    raw.end(JSON.stringify({ ok: false, message: e.message }));
  }
});

server.listen(3000, () => console.log('本地联调 http://localhost:3000'));
