import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';

/* ---------------------------------- 时间 ---------------------------------- */
const CST_OFFSET = 8 * 60 * 60 * 1000;
export const nowIso = () => new Date().toISOString();
export const localDate = (d = new Date()) =>
  new Date(d.getTime() + CST_OFFSET).toISOString().slice(0, 10);
export const localTime = (d = new Date()) =>
  new Date(d.getTime() + CST_OFFSET).toISOString().slice(11, 16);
export const addMinutes = (iso, min) => new Date(new Date(iso).getTime() + min * 60000).toISOString();
export const minutesBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 60000);
export const uid = (prefix = '') =>
  prefix + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/* --------------------------------- 错误类型 -------------------------------- */
export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
export const badRequest = (msg, code = 'bad_request', extra) => new HttpError(400, code, msg, extra);
export const unauthorized = (msg = '请先登录') => new HttpError(401, 'unauthorized', msg);
export const forbidden = (msg, code = 'forbidden', extra) => new HttpError(403, code, msg, extra);
export const notFound = (msg = '没有找到这个资源') => new HttpError(404, 'not_found', msg);
export const conflict = (msg, code = 'conflict') => new HttpError(409, code, msg);

/* ---------------------------------- 路由 ---------------------------------- */
export function createRouter() {
  const routes = [];
  const add = (method, path, handler) => {
    const keys = [];
    const pattern = path.replace(/\/:([A-Za-z_]+)/g, (_, k) => {
      keys.push(k);
      return '/([^/]+)';
    });
    routes.push({ method, rx: new RegExp(`^${pattern}$`), keys, handler });
  };
  const router = {
    get: (p, h) => add('GET', p, h),
    post: (p, h) => add('POST', p, h),
    put: (p, h) => add('PUT', p, h),
    patch: (p, h) => add('PATCH', p, h),
    delete: (p, h) => add('DELETE', p, h),
    match(method, pathname) {
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = pathname.match(r.rx);
        if (!m) continue;
        const params = {};
        r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
        return { handler: r.handler, params };
      }
      return null;
    },
    list: () => routes.map((r) => ({
      method: r.method,
      path: r.rx.source.replace(/^\^|\$$/g, '').replace(/\/\(\[\^\/\]\+\)/g, '/:param')
    }))
  };
  return router;
}

/* ---------------------------------- 请求体 --------------------------------- */
export async function readJson(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'too_large', '请求体过大');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw badRequest('请求体不是合法的 JSON');
  }
}

/* ---------------------------------- 响应 ---------------------------------- */
export function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

export function sendError(res, err) {
  const status = err.status || 500;
  const payload = {
    error: {
      code: err.code || 'internal_error',
      message: err.message || '服务器出错了',
      ...(err.extra || {})
    }
  };
  if (status >= 500) console.error('[error]', err);
  sendJson(res, status, payload);
}

/* --------------------------------- 静态资源 -------------------------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

export function serveStatic(res, rootDir, pathname) {
  let rel = decodeURIComponent(pathname.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = normalize(join(rootDir, rel));
  if (!filePath.startsWith(normalize(rootDir) + sep) && filePath !== normalize(rootDir)) {
    return false;
  }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    // 单页应用回退
    const fallback = join(rootDir, 'index.html');
    if (existsSync(fallback)) {
      const body = statSync(fallback);
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Content-Length': body.size });
      createReadStream(fallback).pipe(res);
      return true;
    }
    return false;
  }
  const stat = statSync(filePath);
  res.writeHead(200, {
    'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache'
  });
  createReadStream(filePath).pipe(res);
  return true;
}
