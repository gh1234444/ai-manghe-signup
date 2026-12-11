'use strict';
/**
 * 成都 AI 盲盒饭局 · 对外报名站
 * 零依赖 Node.js（仅内置模块）。node server.js 直接跑。
 * 环境变量：PORT（默认 3000）、DATA_PATH（默认 ./data.json）、ADMIN_PASS（管理口令，未设则管理页禁用）
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = parseInt(process.env.PORT || '3000', 10);
const DATA_PATH = process.env.DATA_PATH || path.join(__dirname, 'data.json');
const ADMIN_PASS = process.env.ADMIN_PASS || '';
const PUBLIC_DIR = path.join(__dirname, 'public');

/* ---------------- 数据存取（JSON 文件） ---------------- */
function loadData() {
  try {
    const raw = fs.readFileSync(DATA_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.signups)) return parsed;
  } catch (_) { /* 文件不存在或损坏时从空开始 */ }
  return { signups: [] };
}
function saveData(data) {
  const dir = path.dirname(DATA_PATH);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = DATA_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_PATH); // 原子替换，避免写一半损坏
}
let db = loadData();

/* ---------------- 工具 ---------------- */
function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function csvCell(v) {
  let s = String(v == null ? '' : v);
  // 防 CSV 公式注入：以 = + - @ 开头加单引号
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limitBytes) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd) return fwd.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

/* ---------------- 限流（内存，单实例够用） ---------------- */
const rateBuckets = new Map(); // ip -> [timestamps]
function rateLimited(ip, max, windowMs) {
  const now = Date.now();
  const arr = (rateBuckets.get(ip) || []).filter((t) => now - t < windowMs);
  arr.push(now);
  rateBuckets.set(ip, arr);
  return arr.length > max;
}

/* ---------------- 管理员 session ---------------- */
const sessions = new Map(); // token -> expiresAt
function makeSession() {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + 12 * 60 * 60 * 1000);
  return token;
}
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function isAdmin(req) {
  if (!ADMIN_PASS) return false;
  const token = parseCookies(req).admin_session;
  if (!token) return false;
  const exp = sessions.get(token);
  if (!exp || exp < Date.now()) { sessions.delete(token); return false; }
  return true;
}
function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/* ---------------- 报名校验 ---------------- */
const AGE_RANGES = ['20-24', '25-28', '29-32', '33-36', '37以上'];
const GENDERS = ['女', '男', '不愿透露'];
const TABLE_TYPES = ['男女各半', '三男三女', '全女生桌', '都可以'];
const DISTRICTS = ['锦江区', '青羊区', '金牛区', '武侯区', '成华区', '高新区', '天府新区', '双流区', '郫都区', '温江区', '龙泉驿区', '新都区', '其他'];

function cleanStr(v, maxLen) {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, maxLen);
}
function validateSignup(body) {
  const errors = [];
  const d = {
    district: cleanStr(body.district, 20),
    nickname: cleanStr(body.nickname, 20),
    ageRange: cleanStr(body.ageRange, 10),
    gender: cleanStr(body.gender, 10),
    tableType: cleanStr(body.tableType, 10),
    topic: cleanStr(body.topic, 60),
    avoid: cleanStr(body.avoid, 100),
    occupation: cleanStr(body.occupation, 40),
    bookOrShow: cleanStr(body.bookOrShow, 60),
    firstTime: cleanStr(body.firstTime, 5),
    phone: cleanStr(body.phone, 20).replace(/[\s-]/g, ''),
    wechat: cleanStr(body.wechat, 40),
  };
  if (!DISTRICTS.includes(d.district)) errors.push('请选择所在区');
  if (!d.nickname) errors.push('请填昵称');
  if (!AGE_RANGES.includes(d.ageRange)) errors.push('请选择年龄段');
  if (!GENDERS.includes(d.gender)) errors.push('请选择性别');
  if (!TABLE_TYPES.includes(d.tableType)) errors.push('请选择想参加的桌型');
  if (!d.topic) errors.push('请写最想聊的一个话题');
  if ([...d.topic].length > 30) errors.push('话题请控制在 30 字以内');
  if (!['是', '不是'].includes(d.firstTime)) errors.push('请选择是否第一次参加');
  if (!/^1[3-9]\d{9}$/.test(d.phone)) errors.push('手机号格式不对，请填 11 位大陆手机号');
  return { d, errors };
}

/* ---------------- 静态文件 ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };
function serveStatic(res, fileName) {
  const filePath = path.join(PUBLIC_DIR, fileName);
  // 防目录穿越
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(filePath, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

/* ---------------- CSV 导出 ---------------- */
const CSV_COLUMNS = ['昵称', '年龄段', '性别', '桌型', '话题', '回避项', '职业方向', '书或剧', '第一次参加', '所在区', '手机号', '微信号', '报名时间'];
function buildCsv(signups) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const s of signups) {
    lines.push([
      s.nickname, s.ageRange, s.gender, s.tableType, s.topic, s.avoid,
      s.occupation, s.bookOrShow, s.firstTime, s.district, s.phone, s.wechat,
      s.createdAt,
    ].map(csvCell).join(','));
  }
  return '﻿' + lines.join('\r\n') + '\r\n'; // BOM 让 Excel 正确识别中文
}

/* ---------------- 路由 ---------------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  try {
    if (req.method === 'GET' && pathname === '/health') {
      return sendJson(res, 200, { ok: true, signups: db.signups.length, adminEnabled: !!ADMIN_PASS });
    }
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      return serveStatic(res, 'index.html');
    }
    if (req.method === 'GET' && pathname === '/admin') {
      return serveStatic(res, 'admin.html');
    }

    /* 报名提交 */
    if (req.method === 'POST' && pathname === '/api/signup') {
      if (rateLimited(clientIp(req), 20, 10 * 60 * 1000)) {
        return sendJson(res, 429, { ok: false, error: '提交太频繁了，请稍后再试' });
      }
      const raw = await readBody(req, 16 * 1024);
      let body;
      try { body = JSON.parse(raw); } catch (_) { return sendJson(res, 400, { ok: false, error: '请求格式不对' }); }
      const { d, errors } = validateSignup(body || {});
      if (errors.length) return sendJson(res, 400, { ok: false, errors });
      const now = new Date().toISOString();
      const existing = db.signups.find((s) => s.phone === d.phone);
      if (existing) {
        Object.assign(existing, d, { updatedAt: now });
        saveData(db);
        return sendJson(res, 200, { ok: true, updated: true, message: '已更新你的报名信息' });
      }
      db.signups.push(Object.assign({ id: crypto.randomUUID(), createdAt: now, updatedAt: now }, d));
      saveData(db);
      return sendJson(res, 201, { ok: true, updated: false, message: '报名成功' });
    }

    /* 管理登录 */
    if (req.method === 'POST' && pathname === '/api/admin/login') {
      if (!ADMIN_PASS) return sendJson(res, 403, { ok: false, error: '管理页未启用：服务器未设置 ADMIN_PASS 环境变量' });
      if (rateLimited('login:' + clientIp(req), 10, 10 * 60 * 1000)) {
        return sendJson(res, 429, { ok: false, error: '尝试太频繁，请稍后再试' });
      }
      const raw = await readBody(req, 4 * 1024);
      let body;
      try { body = JSON.parse(raw); } catch (_) { return sendJson(res, 400, { ok: false, error: '请求格式不对' }); }
      if (!timingSafeEqualStr(body && body.password, ADMIN_PASS)) {
        return sendJson(res, 401, { ok: false, error: '口令不对' });
      }
      const token = makeSession();
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': `admin_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${12 * 60 * 60}`,
      });
      return res.end(JSON.stringify({ ok: true }));
    }
    if (req.method === 'POST' && pathname === '/api/admin/logout') {
      const token = parseCookies(req).admin_session;
      if (token) sessions.delete(token);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': 'admin_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0',
      });
      return res.end(JSON.stringify({ ok: true }));
    }

    /* 管理接口（需登录） */
    if (pathname.startsWith('/api/admin/')) {
      if (!ADMIN_PASS) return sendJson(res, 403, { ok: false, error: '管理页未启用：服务器未设置 ADMIN_PASS 环境变量' });
      if (!isAdmin(req)) return sendJson(res, 401, { ok: false, error: '未登录' });

      if (req.method === 'GET' && pathname === '/api/admin/signups') {
        // 列表输出前统一转义，管理页再用 textContent 渲染，双保险防 XSS
        const list = db.signups.map((s) => {
          const out = {};
          for (const k of Object.keys(s)) out[k] = typeof s[k] === 'string' ? escapeHtml(s[k]) : s[k];
          return out;
        });
        const genderCount = { '女': 0, '男': 0, '不愿透露': 0 };
        for (const s of db.signups) if (genderCount[s.gender] != null) genderCount[s.gender]++;
        return sendJson(res, 200, { ok: true, total: db.signups.length, genderCount, signups: list });
      }
      if (req.method === 'GET' && pathname === '/api/admin/export.csv') {
        const csv = buildCsv(db.signups);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="manghe-signups.csv"',
          'Cache-Control': 'no-store',
        });
        return res.end(csv);
      }
      const delMatch = pathname.match(/^\/api\/admin\/signups\/([A-Za-z0-9-]+)$/);
      if (req.method === 'DELETE' && delMatch) {
        const before = db.signups.length;
        db.signups = db.signups.filter((s) => s.id !== delMatch[1]);
        if (db.signups.length === before) return sendJson(res, 404, { ok: false, error: '没找到这条报名' });
        saveData(db);
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 404, { ok: false, error: 'Not Found' });
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  } catch (err) {
    if (err && err.message === 'body too large') return sendJson(res, 413, { ok: false, error: '提交内容太长了' });
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: '服务器出错，请稍后再试' });
  }
});

server.listen(PORT, () => {
  console.log(`AI 盲盒饭局报名站已启动: http://localhost:${PORT}`);
  console.log(`数据文件: ${DATA_PATH}`);
  console.log(ADMIN_PASS ? '管理页: /admin（已启用）' : '管理页: 未启用（未设置 ADMIN_PASS）');
});
