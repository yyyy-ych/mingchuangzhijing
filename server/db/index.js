import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seed, ROOM_DEVICE_DEFS } from './seed.js';
import { localDate } from '../lib/http.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', '..', 'data');
const DB_PATH = process.env.XUECANG_DB || join(DATA_DIR, 'xuecang.db');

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
  title TEXT,
  body TEXT,
  status TEXT,                    -- open | processing | resolved
  priority TEXT,
  assignee TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  device_id TEXT,
  level TEXT,                     -- info | warn | critical
  code TEXT,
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

CREATE INDEX IF NOT EXISTS idx_link_events_link_ts ON link_events(link_id, ts);
CREATE INDEX IF NOT EXISTS idx_tasks_child_date ON tasks(child_id, date);
CREATE INDEX IF NOT EXISTS idx_posture_session ON posture_samples(session_id);
CREATE INDEX IF NOT EXISTS idx_zone_child_date ON zone_segments(child_id, date);
CREATE INDEX IF NOT EXISTS idx_coin_child ON coin_ledger(child_id, ts);
CREATE INDEX IF NOT EXISTS idx_chat_child ON chat_messages(child_id, ts);
`;

let db = null;

export function getDb() {
  if (db) return db;
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const addColumn = (table, column, def) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  };
  addColumn('users', 'role_scope', 'TEXT');
  addColumn('objections', 'child_reply', 'TEXT');
  addColumn('focus_sessions', 'mode', 'TEXT');
  addColumn('coin_issuances', 'reason', 'TEXT');
  addColumn('alerts', 'kind', 'TEXT');
  addColumn('tickets', 'kind', 'TEXT');
  // 房间部件激活状态列；新建设备默认已激活，不再人工审核。
  addColumn('room_devices', 'active_state', "TEXT DEFAULT 'active'");
  // 多孩子绑定：room_devices.child_ids 存 JSON 数组。
  addColumn('room_devices', 'child_ids', "TEXT NOT NULL DEFAULT '[]'");
  db.exec("UPDATE devices SET active_state = 'active' WHERE active_state = 'pending'");
  db.exec("UPDATE room_devices SET active_state = 'active' WHERE active_state = 'pending'");
  // 预置默认套餐（已存在则跳过），管理端可在「订阅管理 → 套餐管理」里增改上下架
  const seedPlans = [
    ['plan_monthly', 'monthly', '基础版', 39, 1, '单孩 · 包月'],
    ['plan_annual', 'annual', '标准版', 399, 12, '单孩 · 年付'],
    ['plan_family', 'family', '家庭版', 59, 1, '多孩同享 · 包月']
  ];
  const insPlan = db.prepare(
    `INSERT OR IGNORE INTO subscription_plans (id, code, name, price, months, description, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`
  );
  for (const [id, code, name, price, months, desc] of seedPlans) {
    insPlan.run(id, code, name, price, months, desc, new Date().toISOString(), new Date().toISOString());
  }
  // 允许同一孩子拥有多台同类型房间部件（管理端可手工新建设备）。
  db.exec('DROP INDEX IF EXISTS idx_room_devices_child_kind');
  // 老库升级：room_devices.child_id 改为可空（支持解绑后未归属状态），需整表重建。
  {
    const childCol = db.prepare('PRAGMA table_info(room_devices)').all().find((c) => c.name === 'child_id');
    if (childCol && childCol.notnull) {
      db.exec(`
        CREATE TABLE room_devices_new (
          id TEXT PRIMARY KEY,
          child_id TEXT,
          child_ids TEXT NOT NULL DEFAULT '[]',
          family_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          name TEXT NOT NULL,
          icon TEXT NOT NULL,
          is_on INTEGER NOT NULL DEFAULT 0,
          is_gate INTEGER NOT NULL DEFAULT 0,
          active_state TEXT DEFAULT 'active',
          updated_at TEXT
        );
        INSERT INTO room_devices_new (id, child_id, child_ids, family_id, kind, name, icon, is_on, is_gate, active_state, updated_at)
          SELECT id, child_id, child_ids, family_id, kind, name, icon, is_on, is_gate, active_state, updated_at
          FROM room_devices ORDER BY rowid;
        DROP TABLE room_devices;
        ALTER TABLE room_devices_new RENAME TO room_devices;
      `);
    }
  }
  const stampNow = new Date().toISOString();
  if (!Number(db.prepare('SELECT COUNT(*) AS n FROM subscriptions').get()?.n || 0)) {
    db.prepare(`INSERT INTO subscriptions (id, family_id, plan, price, status, started_at, expires_at, auto_renew, created_at)
                VALUES (?, ?, 'monthly', 39, 'active', ?, ?, 1, ?)`)
      .run('sub_bootstrap', 'fam_1', stampNow, stampNow, stampNow);
  }
  if (!Number(db.prepare('SELECT COUNT(*) AS n FROM room_items').get()?.n || 0)) {
    const insertRoom = db.prepare(`INSERT INTO room_items (id, child_id, kind, label, pos, unlocked, placed, cost, created_at)
                                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    [['lamp', '小台灯', 22, 18, 1, 1, 2], ['plant', '绿植', 78, 20, 1, 1, 2],
      ['desk', '书桌', 50, 55, 1, 1, 0], ['shelf', '书架', 85, 58, 0, 0, 3],
      ['rug', '地毯', 50, 82, 0, 0, 3]].forEach(([kind, label, x, y, unlocked, placed, cost], i) => {
      insertRoom.run(`ri_boot_${i}`, 'u_child_yu', kind, label, JSON.stringify({ x, y }), unlocked, placed, cost, stampNow);
    });
  }
  if (!Number(db.prepare('SELECT COUNT(*) AS n FROM compliance_filings').get()?.n || 0)) {
    db.prepare(`INSERT INTO compliance_filings (id, kind, title, reference, status, note, filed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run('cf_boot_1', 'children_data_rule', '儿童个人信息处理规则', 'PIPL-31', 'filed', '监护人单独同意已留档', stampNow);
  }
  const issuanceCount = Number(db.prepare('SELECT COUNT(*) AS n FROM coin_issuances').get()?.n || 0);
  if (!issuanceCount) {
    const balances = db.prepare(
      `SELECT l.child_id, l.balance_after AS b FROM coin_ledger l
        JOIN (SELECT child_id, MAX(rowid) AS r FROM coin_ledger GROUP BY child_id) x
          ON x.child_id = l.child_id AND x.r = l.rowid`
    ).all();
    const stamp = new Date().toISOString();
    const insert = db.prepare(
      `INSERT INTO coin_issuances
        (id, child_id, session_id, date, formula_version, reason, focused_minutes, pauses, heavy_distractions,
         posture_samples, posture_rate, completed, base_coins, duration_bonus, continuity_bonus,
         posture_bonus, completion_bonus, plan_bonus, delta, balance_after, breakdown, ts)
       VALUES (?, ?, NULL, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ?, ?, ?, ?)`
    );
    for (const item of balances) {
      const delta = Number(item.b || 0);
      if (!delta) continue;
      insert.run(
        `ci_legacy_${item.child_id}`, item.child_id, localDate(), 'legacy-balance',
        '历史余额迁移', delta, delta,
        JSON.stringify({ formulaVersion: 'legacy-balance', note: '升级前账本余额，按原记录保留' }), stamp
      );
    }
  }
  db.prepare("UPDATE coin_issuances SET date = ? WHERE formula_version = 'legacy-balance'").run(localDate());
  db.exec(
    `UPDATE coin_issuances
        SET delta = (SELECT balance_after FROM coin_ledger l WHERE l.child_id = coin_issuances.child_id ORDER BY l.ts DESC, l.rowid DESC LIMIT 1),
            balance_after = delta
      WHERE formula_version = 'legacy-balance'`
  );
  const linkCount = Number(db.prepare('SELECT COUNT(*) AS n FROM parent_child_links').get()?.n || 0);
  if (!linkCount) {
    db.prepare(
      `INSERT OR IGNORE INTO parent_child_links (id, family_id, parent_id, child_id, relation, is_primary, created_at)
       SELECT 'pcl_' || p.id || '_' || c.id, p.family_id, p.id, c.id, '家长', 0, ?
         FROM users p JOIN users c ON c.family_id = p.family_id AND c.role = 'child'
        WHERE p.role = 'parent'`
    ).run(new Date().toISOString());
  }
  const row = db.prepare('SELECT COUNT(*) AS n FROM families').get();
  if (!row || Number(row.n) === 0) seed(db);
  // 房间部件补种：老库升级时 room_devices 为空，为每个孩子补 7 条默认部件。
  if (!Number(db.prepare('SELECT COUNT(*) AS n FROM room_devices').get()?.n || 0)) {
    const kids = db.prepare("SELECT id, family_id FROM users WHERE role = 'child'").all();
    const insRoomDevice = db.prepare(
      `INSERT OR IGNORE INTO room_devices (id, child_id, family_id, kind, name, icon, is_on, is_gate, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    );
    const stamp = new Date().toISOString();
    for (const kid of kids) {
      for (const def of ROOM_DEVICE_DEFS) {
        insRoomDevice.run(`rd_${kid.id}_${def.kind}`, kid.id, kid.family_id, def.kind, def.name, def.icon, def.is_gate, stamp);
      }
    }
  }
  // 告警只保留家长端反馈：清掉历史自动检测生成的告警。
  db.exec("DELETE FROM alerts WHERE code != 'PARENT_FEEDBACK'");
  // 多孩子绑定回填：child_ids 为空时从主归属 child_id 生成。
  db.exec("UPDATE room_devices SET child_ids = JSON_ARRAY(child_id) WHERE child_id IS NOT NULL AND (child_ids IS NULL OR child_ids = '[]')");
  // 没有归属孩子的设备不应存在：部件与终端一律清理。
  db.exec("DELETE FROM room_devices WHERE child_ids IS NULL OR child_ids = '[]'");
  db.exec('DELETE FROM alerts WHERE device_id NOT IN (SELECT id FROM room_devices) AND device_id LIKE \'rd_%\'');
  db.exec('DELETE FROM devices WHERE bound_child_id IS NULL');
  db.exec("DELETE FROM alerts WHERE device_id NOT IN (SELECT id FROM devices) AND device_id LIKE 'dev_%'");
  // 统一自动编号：房间部件按「家庭+类型」命名为 台灯1/台灯2…，终端按家庭命名为 学习终端1/2…。
  {
    const KIND_LABELS = { lamp: '台灯', arm: '机械臂', chair: '智能椅子', desk: '升降桌', cover: '镜头挡片', mic: '麦克风', led: '采集指示灯' };
    const updRoom = db.prepare('UPDATE room_devices SET name = ? WHERE id = ?');
    const counters = {};
    for (const r of db.prepare('SELECT id, family_id, kind FROM room_devices ORDER BY family_id, kind, rowid').all()) {
      const key = `${r.family_id}|${r.kind}`;
      counters[key] = (counters[key] || 0) + 1;
      updRoom.run(`${KIND_LABELS[r.kind] || r.kind}${counters[key]}`, r.id);
    }
    const updDev = db.prepare('UPDATE devices SET model = ? WHERE id = ?');
    const devCount = {};
    for (const d of db.prepare('SELECT id, family_id FROM devices ORDER BY family_id, rowid').all()) {
      const key = d.family_id || 'none';
      devCount[key] = (devCount[key] || 0) + 1;
      updDev.run(`学习终端${devCount[key]}`, d.id);
    }
  }
  return db;
}

export const all = (sql, ...params) => getDb().prepare(sql).all(...params);
export const get = (sql, ...params) => getDb().prepare(sql).get(...params);
export const run = (sql, ...params) => getDb().prepare(sql).run(...params);

/** 读取管理端规则配置台的覆盖值；无覆盖时返回 fallback。兼容 'global.全键' 与 '分组.子键' 两种存法。 */
export function configValue(key, fallback) {
  try {
    let row = null;
    if (key.includes('.')) {
      const [prefix, ...rest] = key.split('.');
      row = get('SELECT value FROM config_overrides WHERE scope = ? AND key = ?', prefix, rest.join('.'));
    }
    if (!row) row = get('SELECT value FROM config_overrides WHERE scope = ? AND key = ?', 'global', key);
    if (!row) return fallback;
    const n = Number(row.value);
    return (row.value !== '' && Number.isFinite(n)) ? n : row.value;
  } catch {
    return fallback;
  }
}
export function transaction(fn) {
  const d = getDb();
  d.exec('BEGIN');
  try {
    const out = fn();
    d.exec('COMMIT');
    return out;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

export function resetDb() {
  if (db) {
    try { db.close(); } catch { /* ignore */ }
    db = null;
  }
  const p = DB_PATH;
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(p + suffix)) {
      try { unlinkSync(p + suffix); } catch { /* ignore */ }
    }
  }
}

export const dbPath = () => DB_PATH;
export { DB_PATH };
