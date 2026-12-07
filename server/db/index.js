import { createClient } from '@libsql/client';
import { AsyncLocalStorage } from 'node:async_hooks';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seed, ROOM_DEVICE_DEFS } from './seed.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', '..', 'data');
const DB_PATH = process.env.XUECANG_DB || join(DATA_DIR, 'xuecang.db');
const TURSO_URL = process.env.TURSO_URL;
const TURSO_TOKEN = process.env.TURSO_TOKEN;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS families (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT UNIQUE,
  city TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  family_id TEXT,
  name TEXT NOT NULL,
  role TEXT NOT NULL,             -- child | parent | admin
  grade INTEGER,
  username TEXT UNIQUE,
  pin TEXT,
  avatar TEXT,
  phone TEXT,
  role_scope TEXT,               -- 管理端角色：admin | support
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS parent_child_links (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  parent_id TEXT NOT NULL,
  child_id TEXT NOT NULL,
  relation TEXT,
  is_primary INTEGER DEFAULT 0,
  created_at TEXT,
  UNIQUE(parent_id, child_id)
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  family_id TEXT,
  sn TEXT UNIQUE,
  model TEXT,
  status TEXT,                    -- online | offline
  active_state TEXT,              -- pending | active | rejected | disabled
  firmware TEXT,
  app_version TEXT,
  bound_child_id TEXT,
  last_seen TEXT,
  activation_code TEXT,
  chip TEXT,
  note TEXT,
  created_at TEXT
);

-- 房间部件：台灯/机械臂/椅子/升降桌/镜头挡片/麦克风/采集指示灯，按孩子归属，家庭可见
CREATE TABLE IF NOT EXISTS room_devices (
  id TEXT PRIMARY KEY,
  child_id TEXT,                   -- 主归属孩子（child_ids 的第一个），兼容保留
  child_ids TEXT NOT NULL DEFAULT '[]',  -- 绑定的全部孩子（JSON 数组），部件可绑多个孩子
  family_id TEXT NOT NULL,
  kind TEXT NOT NULL,              -- lamp/arm/chair/desk/cover/mic/led
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  is_on INTEGER NOT NULL DEFAULT 0,
  is_gate INTEGER NOT NULL DEFAULT 0,   -- cover/mic/led 为 1（隐私门控部件）
  active_state TEXT DEFAULT 'active',
  updated_at TEXT
);

-- 单独同意：不满十四周岁未成年人信息需监护人单独同意（PIPL 第三十一条）
CREATE TABLE IF NOT EXISTS consents (
  id TEXT PRIMARY KEY,
  family_id TEXT,
  child_id TEXT,
  guardian_id TEXT,
  kind TEXT,
  version TEXT,
  agreed_at TEXT,
  channel TEXT
);

CREATE TABLE IF NOT EXISTS textbooks (
  id TEXT PRIMARY KEY,
  subject TEXT,
  edition TEXT,
  grade INTEGER,
  term TEXT
);

CREATE TABLE IF NOT EXISTS knowledge_points (
  id TEXT PRIMARY KEY,
  subject TEXT,
  grade INTEGER,
  code TEXT,
  name TEXT,
  parent_id TEXT,
  level INTEGER,
  hint_line TEXT,                 -- 课本上那句话（一级提示用）
  description TEXT
);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  kp_id TEXT,
  kind TEXT,                      -- original | variant | extra
  stem TEXT,
  answer TEXT,
  steps TEXT,                     -- JSON 数组，三级提示拆步骤用
  difficulty INTEGER,
  source TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  family_id TEXT,
  child_id TEXT,
  date TEXT,
  subject TEXT,
  title TEXT,
  kp_ids TEXT,                    -- JSON
  est_minutes INTEGER,
  source TEXT,                    -- parent_text | parent_photo | parent_template | child | system
  status TEXT,                    -- todo | doing | done
  order_index INTEGER,
  split_of TEXT,
  segments TEXT,                  -- JSON：拆分后的段
  planned_by TEXT,                -- child | parent
  note TEXT,
  done_at TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS objections (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  child_id TEXT,
  reason TEXT,
  note TEXT,
  status TEXT,                    -- pending | approved | kept | compromise
  parent_reply TEXT,
  reply_note TEXT,
  child_reply TEXT,               -- 家长答复后，孩子端收到的一句解释
  date TEXT,
  created_at TEXT,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS daily_plans (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  date TEXT,
  authority TEXT,
  free_ratio REAL,
  total_minutes INTEGER,
  deadline TEXT,
  sleep_at TEXT,
  order_json TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS quotas (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  date TEXT,
  negotiate_limit INTEGER,
  negotiated_used INTEGER
);

CREATE TABLE IF NOT EXISTS focus_sessions (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  task_id TEXT,
  date TEXT,
  started_at TEXT,
  ended_at TEXT,
  planned_minutes INTEGER,
  focused_minutes REAL,
  state TEXT,                     -- running | paused | done
  coins INTEGER,
  pauses INTEGER,
  distraction_events TEXT,
  rest_invites INTEGER,
  mode TEXT                       -- 写作业 | 看书 | 提问 | 休息
);

CREATE TABLE IF NOT EXISTS posture_samples (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  child_id TEXT,
  ts TEXT,
  eye_cm REAL,
  chest_cm REAL,
  head_deg REAL,
  shoulder_deg REAL,
  feet INTEGER,
  back_deg REAL,
  lux INTEGER,
  remind_level INTEGER,
  zone TEXT
);

CREATE TABLE IF NOT EXISTS zone_segments (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  date TEXT,
  zone TEXT,
  start_at TEXT,
  end_at TEXT,
  source TEXT,                    -- inferred | privacy_key | manual
  content_visible INTEGER,
  care_flag INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS privacy_events (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  ts TEXT,
  kind TEXT,
  duration_sec INTEGER
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  ts TEXT,
  role TEXT,                      -- child | xiaoman
  text TEXT,
  intent TEXT,
  template_id TEXT,
  checks TEXT,                    -- JSON：五条规矩校验结果
  emotion TEXT,
  safety TEXT
);

CREATE TABLE IF NOT EXISTS hints (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  child_id TEXT,
  level INTEGER,
  payload TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS error_records (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  task_id TEXT,
  question_id TEXT,
  kp_id TEXT,
  wrong_step TEXT,
  ts TEXT,
  redo_done INTEGER DEFAULT 0,
  redo_correct INTEGER
);

CREATE TABLE IF NOT EXISTS coin_ledger (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  delta INTEGER,
  reason TEXT,
  balance_after INTEGER,
  ts TEXT
);

CREATE TABLE IF NOT EXISTS coin_issuances (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  session_id TEXT,
  date TEXT,
  formula_version TEXT,
  reason TEXT,
  focused_minutes REAL,
  pauses INTEGER,
  heavy_distractions INTEGER,
  posture_samples INTEGER,
  posture_rate REAL,
  completed INTEGER,
  base_coins INTEGER,
  duration_bonus INTEGER,
  continuity_bonus INTEGER,
  posture_bonus INTEGER,
  completion_bonus INTEGER,
  plan_bonus INTEGER,
  delta INTEGER,
  balance_after INTEGER,
  breakdown TEXT,
  ts TEXT
);

CREATE TABLE IF NOT EXISTS reward_redemptions (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL,
  reward_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  cost INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS llm_outputs (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  kind TEXT,
  model TEXT,
  prompt_hash TEXT,
  output TEXT,
  status TEXT,
  ts TEXT
);

CREATE TABLE IF NOT EXISTS homework_corrections (
  id TEXT PRIMARY KEY,
  family_id TEXT,
  child_id TEXT,
  task_id TEXT,
  source TEXT,
  summary TEXT,
  items TEXT,
  model TEXT,
  ts TEXT
);

CREATE TABLE IF NOT EXISTS daily_reports (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  date TEXT,
  payload TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS weekly_reports (
  id TEXT PRIMARY KEY,
  child_id TEXT,
  week TEXT,
  payload TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS time_rules (
  id TEXT PRIMARY KEY,
  family_id TEXT,
  child_id TEXT,
  weekdays TEXT,
  start_time TEXT,
  end_time TEXT,
  max_single_minutes INTEGER,
  break_minutes INTEGER,
  sleep_at TEXT,
  enabled INTEGER,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  family_id TEXT,
  device_id TEXT,
  kind TEXT,
  title TEXT,
  body TEXT,
  status TEXT,                    -- open | processing | resolved
  priority TEXT,
  assignee TEXT,                  -- 维修人员姓名（展示用）
  repairer_id TEXT,               -- 维修人员 id（精确关联，工单只归该维修人员）
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  device_id TEXT,
  level TEXT,                     -- info | warn | critical
  code TEXT,
  kind TEXT,
  message TEXT,
  ts TEXT,
  ack INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  actor_name TEXT,
  role TEXT,
  action TEXT,
  target TEXT,
  allowed INTEGER,
  detail TEXT,
  ip TEXT,
  ts TEXT
);

CREATE TABLE IF NOT EXISTS signal_log (
  id TEXT PRIMARY KEY,
  device_id TEXT,
  child_id TEXT,
  ts TEXT,
  zone TEXT,
  payload TEXT,
  decision TEXT
);

CREATE TABLE IF NOT EXISTS link_events (
  id TEXT PRIMARY KEY,
  link_id TEXT NOT NULL,
  from_end TEXT NOT NULL,
  to_end TEXT NOT NULL,
  event TEXT NOT NULL,
  payload TEXT,
  level TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  ts TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  family_id TEXT,
  child_id TEXT,
  audience TEXT NOT NULL,         -- parent | child
  kind TEXT NOT NULL,             -- task.completed | objection.pending | mood.care | report.ready ...
  title TEXT NOT NULL,
  body TEXT,
  level TEXT,                     -- info | good | warn
  payload TEXT,
  read INTEGER DEFAULT 0,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  plan TEXT NOT NULL,             -- monthly | annual
  price INTEGER NOT NULL,
  status TEXT NOT NULL,           -- active | cancelled | expired | refund_requested | refunded
  started_at TEXT,
  expires_at TEXT,
  auto_renew INTEGER DEFAULT 1,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  family_id TEXT,
  kind TEXT NOT NULL,             -- hardware | subscription
  item TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL,           -- created | paid | refunding | refunded
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id TEXT PRIMARY KEY,
  code TEXT,                      -- 对应 subscriptions.plan 的键；自定义套餐可为空
  name TEXT NOT NULL,
  price INTEGER NOT NULL,
  months INTEGER DEFAULT 1,       -- 时长（月），12 = 年付
  description TEXT,
  status TEXT DEFAULT 'active',   -- active 在售 | off 已下架
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS room_items (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL,
  kind TEXT NOT NULL,             -- lamp | plant | desk | shelf | rug
  label TEXT NOT NULL,
  pos TEXT,                       -- JSON：{x,y}
  unlocked INTEGER DEFAULT 0,
  placed INTEGER DEFAULT 0,
  cost INTEGER DEFAULT 0,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS free_redemptions (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,             -- late_start_10 | weekend_20
  minutes INTEGER NOT NULL,
  status TEXT DEFAULT 'used',
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS config_overrides (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,            -- bands | negotiation | tone | content
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT,
  UNIQUE(scope, key)
);

CREATE TABLE IF NOT EXISTS content_allowlist (
  id TEXT PRIMARY KEY,
  kp_id TEXT,
  answer TEXT,
  source TEXT,
  status TEXT DEFAULT 'approved',
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS content_audits (
  id TEXT PRIMARY KEY,
  item_type TEXT NOT NULL,
  item_id TEXT,
  reviewer TEXT,
  verdict TEXT NOT NULL,          -- pass | reject
  note TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS compliance_filings (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,             -- children_data_rule | guardian_consent | app_filing | content_review
  title TEXT NOT NULL,
  reference TEXT,
  status TEXT NOT NULL,           -- filed | pending | expired
  note TEXT,
  filed_at TEXT
);

CREATE TABLE IF NOT EXISTS ticket_replies (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL,
  author TEXT,
  role TEXT,
  body TEXT,
  created_at TEXT
);

-- 维修人员台账：管理端维护，工单 assignee 按姓名关联统计负载；username/pin 用于维修端独立登录
CREATE TABLE IF NOT EXISTS repairers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT,
  pin TEXT,
  phone TEXT,
  specialty TEXT,                 -- 擅长领域：机械臂 / 电子纸 / 主控板…
  status TEXT DEFAULT 'active',   -- active 在岗 | leave 休假 | off 离职
  note TEXT,
  created_at TEXT
);

-- 维修现场上报：维修端拍照上报到管理后台
CREATE TABLE IF NOT EXISTS repairer_reports (
  id TEXT PRIMARY KEY,
  repairer_id TEXT,
  repairer_name TEXT,
  title TEXT,
  body TEXT,
  image TEXT,                     -- 压缩后的 base64 dataURL（jpeg）
  status TEXT DEFAULT 'pending',  -- pending 待处理 | read 已读 | resolved 已处理
  created_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_link_events_link_ts ON link_events(link_id, ts);
CREATE INDEX IF NOT EXISTS idx_tasks_child_date ON tasks(child_id, date);
CREATE INDEX IF NOT EXISTS idx_posture_session ON posture_samples(session_id);
CREATE INDEX IF NOT EXISTS idx_zone_child_date ON zone_segments(child_id, date);
CREATE INDEX IF NOT EXISTS idx_coin_child ON coin_ledger(child_id, ts);
CREATE INDEX IF NOT EXISTS idx_chat_child ON chat_messages(child_id, ts);
`;

let client = null;
let initPromise = null;
const txStore = new AsyncLocalStorage();

function rawClient() {
  if (!TURSO_URL || !TURSO_TOKEN) {
    throw new Error('缺少 TURSO_URL / TURSO_TOKEN 环境变量（请在 .env 配置）');
  }
  if (!client) client = createClient({ url: TURSO_URL, authToken: TURSO_TOKEN });
  return client;
}

/** 当前查询客户端：处于事务中时用事务连接，否则用全局连接。 */
function dbc() {
  return txStore.getStore() || rawClient();
}

export const all = async (sql, ...params) =>
  (await dbc().execute({ sql, args: params })).rows;

export const get = async (sql, ...params) =>
  (await dbc().execute({ sql, args: params })).rows[0] ?? null;

export const run = async (sql, ...params) => {
  const r = await dbc().execute({ sql, args: params });
  return { changes: Number(r.rowsAffected ?? 0), lastInsertRowid: Number(r.lastInsertRowid ?? 0) };
};

async function initDb() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const c = rawClient();
    // 建表（幂等）
    const stmts = SCHEMA.split(';').map((s) => s.trim()).filter(Boolean);
    await c.batch(stmts, 'write');

    // 迁移：旧库 repairers 表补 username / pin 列（列已存在时报错忽略）
    for (const col of ['username', 'pin']) {
      try { await c.execute(`ALTER TABLE repairers ADD COLUMN ${col} TEXT`); } catch { /* 已存在 */ }
    }
    // 迁移：工单表补 repairer_id 列（精确关联维修人员）
    try { await c.execute(`ALTER TABLE tickets ADD COLUMN repairer_id TEXT`); } catch { /* 已存在 */ }
    // 兜底：演示维修人员补登录账号（旧数据 username 为空时补齐，密码统一 1234）
    for (const [id, username] of [['rp_demo_wang', 'wang'], ['rp_demo_li', 'li'], ['rp_demo_zhao', 'zhao']]) {
      const rp = await get(`SELECT id FROM repairers WHERE id = ? AND (username IS NULL OR username = '')`, id);
      if (rp) await run(`UPDATE repairers SET username = ?, pin = '1234' WHERE id = ?`, username, id);
    }

    const stampNow = new Date().toISOString();
    // 预置默认套餐（已存在则跳过）
    for (const [id, code, name, price, months, desc] of [
      ['plan_monthly', 'monthly', '基础版', 39, 1, '单孩 · 包月'],
      ['plan_annual', 'annual', '标准版', 399, 12, '单孩 · 年付'],
      ['plan_family', 'family', '家庭版', 59, 1, '多孩同享 · 包月']
    ]) {
      await run(`INSERT OR IGNORE INTO subscription_plans (id, code, name, price, months, description, status, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`, id, code, name, price, months, desc, stampNow, stampNow);
    }
    // 演示数据（仅家庭为空时写入）
    if (!Number((await get('SELECT COUNT(*) AS n FROM families'))?.n || 0)) await seed(run);
    // 兜底：空表补种（seed 已含，防老库为空）
    if (!Number((await get('SELECT COUNT(*) AS n FROM subscriptions'))?.n || 0)) {
      await run(`INSERT INTO subscriptions (id, family_id, plan, price, status, started_at, expires_at, auto_renew, created_at)
                 VALUES (?, ?, 'monthly', 39, 'active', ?, ?, 1, ?)`, 'sub_bootstrap', 'fam_1', stampNow, stampNow, stampNow);
    }
    if (!Number((await get('SELECT COUNT(*) AS n FROM room_items'))?.n || 0)) {
      for (const [kind, label, x, y, unlocked, placed, cost] of [
        ['lamp', '小台灯', 22, 18, 1, 1, 2], ['plant', '绿植', 78, 20, 1, 1, 2],
        ['desk', '书桌', 50, 55, 1, 1, 0], ['shelf', '书架', 85, 58, 0, 0, 3],
        ['rug', '地毯', 50, 82, 0, 0, 3]
      ]) {
        await run(`INSERT INTO room_items (id, child_id, kind, label, pos, unlocked, placed, cost, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          `ri_boot_${kind}`, 'u_child_yu', kind, label, JSON.stringify({ x, y }), unlocked, placed, cost, stampNow);
      }
    }
    if (!Number((await get('SELECT COUNT(*) AS n FROM compliance_filings'))?.n || 0)) {
      await run(`INSERT INTO compliance_filings (id, kind, title, reference, status, note, filed_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`, 'cf_boot_1', 'children_data_rule', '儿童个人信息处理规则', 'PIPL-31', 'filed', '监护人单独同意已留档', stampNow);
    }
    // 维修人员演示数据（空表时补种）；pin 存明文「1234」，verifyPin 兼容明文
    if (!Number((await get('SELECT COUNT(*) AS n FROM repairers'))?.n || 0)) {
      for (const [id, name, username, phone, specialty, status, note] of [
        ['rp_demo_wang', '王师傅', 'wang', '13800000001', '机械臂 / 舵机校准', 'active', '负责华东片区上门维修'],
        ['rp_demo_li', '李工', 'li', '13800000002', '电子纸副屏 / 显示排线', 'active', ''],
        ['rp_demo_zhao', '赵工', 'zhao', '13800000003', '主控板 / 传感器', 'leave', '预计下周一返岗']
      ]) {
        await run(`INSERT INTO repairers (id, name, username, pin, phone, specialty, status, note, created_at)
                   VALUES (?, ?, ?, '1234', ?, ?, ?, ?, ?)`, id, name, username, phone, specialty, status, note, stampNow);
      }
    }
    if (!Number((await get('SELECT COUNT(*) AS n FROM room_devices'))?.n || 0)) {
      const kids = await all("SELECT id, family_id FROM users WHERE role = 'child'");
      for (const kid of kids) {
        for (const def of ROOM_DEVICE_DEFS) {
          await run(`INSERT OR IGNORE INTO room_devices (id, child_id, family_id, kind, name, icon, is_on, is_gate, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`, `rd_${kid.id}_${def.kind}`, kid.id, kid.family_id, def.kind, def.name, def.icon, def.is_gate, stampNow);
        }
      }
    }
    // 数据规整（与本地版保持一致）
    await run("UPDATE devices SET active_state = 'active' WHERE active_state = 'pending'");
    await run("UPDATE room_devices SET active_state = 'active' WHERE active_state = 'pending'");
    await run("DELETE FROM alerts WHERE code != 'PARENT_FEEDBACK'");
    // 多孩子绑定回填：child_ids 为空时从主归属 child_id 生成
    for (const rd of await all("SELECT id, child_id, child_ids FROM room_devices WHERE child_id IS NOT NULL AND (child_ids IS NULL OR child_ids = '[]')")) {
      await run('UPDATE room_devices SET child_ids = ? WHERE id = ?', JSON.stringify([rd.child_id]), rd.id);
    }
    await run("DELETE FROM room_devices WHERE child_ids IS NULL OR child_ids = '[]'");
    await run("DELETE FROM alerts WHERE device_id NOT IN (SELECT id FROM room_devices) AND device_id LIKE 'rd_%'");
    await run('DELETE FROM devices WHERE bound_child_id IS NULL');
    await run("DELETE FROM alerts WHERE device_id NOT IN (SELECT id FROM devices) AND device_id LIKE 'dev_%'");
    // 统一自动编号：房间部件按「家庭+类型」，终端按家庭
    const KIND_LABELS = { lamp: '台灯', arm: '机械臂', chair: '智能椅子', desk: '升降桌', cover: '镜头挡片', mic: '麦克风', led: '采集指示灯' };
    const counters = {};
    for (const r of await all('SELECT id, family_id, kind FROM room_devices ORDER BY family_id, kind, rowid')) {
      const key = `${r.family_id}|${r.kind}`;
      counters[key] = (counters[key] || 0) + 1;
      await run('UPDATE room_devices SET name = ? WHERE id = ?', `${KIND_LABELS[r.kind] || r.kind}${counters[key]}`, r.id);
    }
    const devCount = {};
    for (const d of await all('SELECT id, family_id FROM devices ORDER BY family_id, rowid')) {
      const key = d.family_id || 'none';
      devCount[key] = (devCount[key] || 0) + 1;
      await run('UPDATE devices SET model = ? WHERE id = ?', `学习终端${devCount[key]}`, d.id);
    }
  })().catch((e) => { initPromise = null; throw e; });
  return initPromise;
}

export async function getDb() {
  await initDb();
  return rawClient();
}

/** 读取管理端规则配置台的覆盖值；无覆盖时返回 fallback。兼容 'global.全键' 与 '分组.子键' 两种存法。 */
export async function configValue(key, fallback) {
  try {
    let row = null;
    if (key.includes('.')) {
      const [prefix, ...rest] = key.split('.');
      row = await get('SELECT value FROM config_overrides WHERE scope = ? AND key = ?', prefix, rest.join('.'));
    }
    if (!row) row = await get('SELECT value FROM config_overrides WHERE scope = ? AND key = ?', 'global', key);
    if (!row) return fallback;
    const n = Number(row.value);
    return (row.value !== '' && Number.isFinite(n)) ? n : row.value;
  } catch {
    return fallback;
  }
}

/** 事务：内部对 all/get/run 的调用自动走同一事务连接（AsyncLocalStorage 隔离）。 */
export async function transaction(fn) {
  const c = rawClient();
  const tx = await c.transaction('write');
  return txStore.run(tx, async () => {
    try {
      const out = await fn();
      await tx.commit();
      return out;
    } catch (e) {
      try { await tx.rollback(); } catch { /* ignore */ }
      throw e;
    }
  });
}

export async function resetDb() {
  const tables = (await all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_litestream%'"))
    .map((r) => r.name);
  for (const t of tables) await run(`DROP TABLE IF EXISTS "${t}"`);
  initPromise = null;
  await initDb();
}

export const dbPath = () => DB_PATH;
export { DB_PATH };
