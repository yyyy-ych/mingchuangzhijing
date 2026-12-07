import './lib/env.js';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendJson, serveStatic } from './lib/http.js';
import { getDb } from './db/index.js';
import { handleApi } from './app.js';
import { closeLiveReload, handleDevRequest, initLiveReload, isDevPath } from './lib/devReload.js';
import { startSimulator, stopSimulator } from './engines/simulator.js';
import { ensureDailyRewards } from './engines/rewards.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 4310);

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (isDevPath(pathname)) {
    handleDevRequest(req, res, pathname);
    return;
  }

  if (pathname.startsWith('/api/')) {
    await handleApi(req, res);
    return;
  }

  if (req.method === 'GET' && serveStatic(res, PUBLIC_DIR, pathname)) return;
  sendJson(res, 404, { error: { code: 'not_found', message: '页面不存在' } });
});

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
