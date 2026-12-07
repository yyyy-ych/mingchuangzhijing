import './lib/env.js';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRouter, HttpError, readJson, sendError, sendJson, serveStatic } from './lib/http.js';
import { authenticate } from './lib/auth.js';
import { getDb } from './db/index.js';
import { registerAuth } from './routes/auth.js';
import { registerMeta } from './routes/meta.js';
import { registerChild } from './routes/child.js';
import { registerParent } from './routes/parent.js';
import { registerAdmin } from './routes/admin.js';
import { registerSpec } from './routes/spec.js';
import { closeLiveReload, handleDevRequest, initLiveReload, isDevPath } from './lib/devReload.js';
import { startSimulator, stopSimulator } from './engines/simulator.js';
import { ensureDailyRewards } from './engines/rewards.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 4310);

const router = createRouter();
registerAuth(router);
registerMeta(router);
registerChild(router);
registerParent(router);
registerAdmin(router);
registerSpec(router);

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (isDevPath(pathname)) {
    handleDevRequest(req, res, pathname);
    return;
  }

  if (pathname.startsWith('/api/')) {
    try {
      const match = router.match(req.method, pathname);
      if (!match) throw new HttpError(404, 'route_not_found', `没有这个接口：${req.method} ${pathname}`, {
        hint: '接口清单见 GET /api/meta/routes'
      });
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
    return;
  }

  if (req.method === 'GET' && serveStatic(res, PUBLIC_DIR, pathname)) return;
  sendJson(res, 404, { error: { code: 'not_found', message: '页面不存在' } });
});

router.get('/api/meta/routes', () => ({
  routes: router.list().sort((a, b) => a.path.localeCompare(b.path))
}));

initLiveReload(server);

server.listen(PORT, '127.0.0.1', async () => {
  await getDb();
  await ensureDailyRewards();
  startSimulator();
  const line = '─'.repeat(58);
  console.log(`\n\x1b[34m${line}\x1b[0m`);
  console.log('  \x1b[1m明窗·智学舱\x1b[0m  一张桌子，一个伴');
  console.log(`  本地服务已启动：\x1b[36mhttp://127.0.0.1:${PORT}\x1b[0m`);
  console.log(`  接口总览：\x1b[36mhttp://127.0.0.1:${PORT}/api/meta/routes\x1b[0m`);
  console.log(`\x1b[34m${line}\x1b[0m`);
  console.log('  演示账号（密码统一 1234）');
  console.log('    孩子端    xiaoyu   三年级 小雨');
  console.log('              xiaozhou 一年级 小舟（看学段差异）');
  console.log('    家长端    mama / baba');
  console.log('    管理端    admin');
  console.log(`\x1b[34m${line}\x1b[0m\n`);
});

const shutdown = () => {
  stopSimulator();
  closeLiveReload();
  console.log('\n收工。');
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
