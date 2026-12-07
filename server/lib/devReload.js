import { watch } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(__dirname, '..', '..');

const SESSION_TOKEN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const WATCHED_EXT = /\.(js|mjs|cjs|css|html|json)$/i;
const clients = new Set();
let watchers = [];

const CLIENT_SCRIPT = `(() => {
  const KEY = 'xc_dev_token';
  let timer = null;
  const scheduleReload = () => {
    clearTimeout(timer);
    timer = setTimeout(() => location.reload(), 120);
  };
  const es = new EventSource('/__dev/events');
  es.addEventListener('hello', (e) => {
    try {
      const { token } = JSON.parse(e.data);
      const old = sessionStorage.getItem(KEY);
      sessionStorage.setItem(KEY, token);
      if (old && old !== token) scheduleReload();
    } catch {}
  });
  es.addEventListener('reload', scheduleReload);
  es.addEventListener('data', (e) => {
    try { window.dispatchEvent(new CustomEvent('xc:data', { detail: JSON.parse(e.data) })); } catch {}
  });
  es.addEventListener('ping', () => {});
})();
`;

function writeEvent(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function broadcast(event, data = {}) {
  for (const res of clients) writeEvent(res, event, data);
}

/** 仿真器写入新数据后通知所有页面刷新当前视图。 */
export function broadcastData(detail = {}) {
  broadcast('data', detail);
}

export function initLiveReload(server) {
  for (const dir of [join(ROOT, 'public'), join(ROOT, 'server')]) {
    const watcher = watch(dir, { recursive: true }, (_event, filename) => {
      if (!filename || !WATCHED_EXT.test(filename)) return;
      broadcast('reload', { file: String(filename) });
    });
    watcher.on('error', () => {});
    watchers.push(watcher);
  }

  const ping = setInterval(() => broadcast('ping'), 25_000);
  ping.unref();

  server.on('close', closeLiveReload);
}

export function isDevPath(pathname) {
  return pathname === '/__dev/events' || pathname === '/__dev/live-reload.js';
}

export function handleDevRequest(req, res, pathname) {
  if (pathname === '/__dev/live-reload.js') {
    const body = Buffer.from(CLIENT_SCRIPT, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store'
    });
    res.end(body);
    return;
  }

  if (pathname === '/__dev/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 500\n\n');
    writeEvent(res, 'hello', { token: SESSION_TOKEN });
    clients.add(res);
    req.on('close', () => clients.delete(res));
  }
}

export function closeLiveReload() {
  for (const watcher of watchers) watcher.close();
  watchers = [];
  for (const res of clients) res.end();
  clients.clear();
}
