import './lib/env.js';
import { createRouter, HttpError, readJson, sendError, sendJson } from './lib/http.js';
import { authenticate } from './lib/auth.js';
import { getDb } from './db/index.js';
import { registerAuth } from './routes/auth.js';
import { registerMeta } from './routes/meta.js';
import { registerChild } from './routes/child.js';
import { registerParent } from './routes/parent.js';
import { registerAdmin } from './routes/admin.js';
import { registerSpec } from './routes/spec.js';
import { registerRepairer } from './routes/repairer.js';

const router = createRouter();
registerAuth(router);
registerMeta(router);
registerChild(router);
registerParent(router);
registerAdmin(router);
registerSpec(router);
registerRepairer(router);

router.get('/api/meta/routes', () => ({
  routes: router.list().sort((a, b) => a.path.localeCompare(b.path))
}));

/**
 * 处理一次 API 请求（本地 http server 与 Vercel serverless function 共用）。
 * req / res 均为 Node 原生 http.IncomingMessage / http.ServerResponse。
 */
export async function handleApi(req, res) {
  // 冷启动时建表 + 写入演示数据（幂等，重复执行安全）
  await getDb();

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    const match = router.match(req.method, pathname);
    if (!match) {
      throw new HttpError(404, 'route_not_found', `没有这个接口：${req.method} ${pathname}`, {
        hint: '接口清单见 GET /api/meta/routes'
      });
    }
    const query = Object.fromEntries(url.searchParams.entries());
    let body = {};
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      body = await readJson(req);
    }
    const ctx = {
      req, res, query, body, params: match.params,
      user: await authenticate(req)
    };
    const out = await match.handler(ctx);
    sendJson(res, 200, out === undefined ? { ok: true } : out);
  } catch (err) {
    sendError(res, err instanceof HttpError ? err : Object.assign(err, { status: 500 }));
  }
}
