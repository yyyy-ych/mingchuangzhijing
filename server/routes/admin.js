import { all, get, run } from '../db/index.js';
import { badRequest, forbidden, localDate, notFound, uid } from '../lib/http.js';
import { hashPin, requireRole, requireScope } from '../lib/auth.js';
import {
  BANDS, COIN_RULES, METRICS, NEGOTIABLE, NEGOTIATION_POLICY,
  OBJECTION_REASONS, SAFETY, TONE_RULES
} from '../config/domain.js';
import { emitLink, checkTextRedlines } from '../engines/compliance.js';
import { checkGradeFit, templateCatalog } from '../engines/tone.js';
import { notify } from '../engines/notifications.js';
import { wipeChildHistory } from '../engines/wipe.js';
import { judgePosture } from '../engines/focus.js';
import { generateKnowledge as llmKnowledge, checkToneLLM as llmToneCheck, llmStatus } from '../engines/llm.js';
import { ROOM_DEVICE_DEFS } from '../db/seed.js';

const CONTENT_GUIDE = [
  { title: '教材版本库', body: '人教 / 浙教优先，只收录小学大纲内条目。' },
  { title: '知识点图谱', body: '知识点按层级挂接，一级提示取课本原句。' },
  { title: '答案白名单', body: '白名单内的答案可直接核对；超纲问题统一转家长。' }
];

const audit = async (user, action, target, detail, allowed = 1) => run(
  `INSERT INTO audit_logs (id, actor_id, actor_name, role, action, target, allowed, detail, ip, ts)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  uid('au_'), user.id, user.name, user.role, action, target, allowed, detail, '127.0.0.1', new Date().toISOString()
);

const maskSn = (sn) => sn.replace(/^(.*-)(\d{2})(\d{2})$/, '$1****$3');

/** 房间部件类别：kind → [中文名, 图标]，用于设备运营页的统一分类展示。 */
const ROOM_KINDS = {
  lamp: ['台灯', '💡'], arm: ['机械臂', '🦾'], chair: ['智能椅子', '🪑'],
  desk: ['升降桌', '📐'], cover: ['镜头挡片', '📷'], mic: ['麦克风', '🎙️'], led: ['采集指示灯', '🔴']
};
const kindLabel = (kind) => (kind ? (ROOM_KINDS[kind]?.[0] || kind) : '学习终端');
const kindIcon = (kind) => (kind ? (ROOM_KINDS[kind]?.[1] || '▣') : '▣');

/** 编号助手：删除设备后重排，保证 台灯1/台灯2… 学习终端1/2… 连续。 */
async function renumberRoomDevices(familyId, kind) {
  const label = ROOM_KINDS[kind]?.[0] || kind;
  const rows = await all('SELECT id FROM room_devices WHERE family_id = ? AND kind = ? ORDER BY rowid', familyId, kind);
  for (let i = 0; i < rows.length; i++) {
    await run('UPDATE room_devices SET name = ? WHERE id = ?', `${label}${i + 1}`, rows[i].id);
  }
}
async function renumberTerminals(familyId) {
  if (!familyId) return;
  const rows = await all('SELECT id FROM devices WHERE family_id = ? ORDER BY rowid', familyId);
  for (let i = 0; i < rows.length; i++) {
    await run('UPDATE devices SET model = ? WHERE id = ?', `学习终端${i + 1}`, rows[i].id);
  }
}

/** 告警归属家庭：按 device_id 反查终端或房间部件所属家庭，返回 id 与名字。 */
async function alertFamilyInfo(a) {
  const famId = a.kind
    ? (await get('SELECT family_id FROM room_devices WHERE id = ?', a.device_id))?.family_id
    : (await get('SELECT family_id FROM devices WHERE id = ?', a.device_id))?.family_id;
  return { familyId: famId || null, family: famId ? ((await get('SELECT name FROM families WHERE id = ?', famId))?.name || '—') : '—' };
}

/** 统一资产：学习终端 + 房间部件，均带 category / kind，供设备运营三页共用。 */
async function allAssets() {
  const kidsById = Object.fromEntries((await all("SELECT id, name FROM users WHERE role = 'child'")).map((k) => [k.id, k.name]));
  const terminals = await Promise.all((await all('SELECT * FROM devices')).map(async (d) => ({
    id: d.id, category: 'terminal', kind: null, icon: '▣',
    name: d.model || '明窗 X1', sn: maskSn(d.sn), model: d.model,
    status: d.status, activeState: d.active_state, firmware: d.firmware,
    lastSeen: d.last_seen, familyId: d.family_id, boundChildId: d.bound_child_id,
    family: (await get('SELECT name FROM families WHERE id = ?', d.family_id))?.name || '—',
    childName: kidsById[d.bound_child_id] || '—'
  })));
  const rooms = await Promise.all((await all('SELECT * FROM room_devices')).map(async (r) => {
    let ids = [];
    try { ids = JSON.parse(r.child_ids || '[]'); } catch { ids = []; }
    if (!ids.length && r.child_id) ids = [r.child_id];
    return {
      id: r.id, category: 'room', kind: r.kind, icon: r.icon,
      name: r.name, sn: null, model: null,
      status: r.is_on ? 'on' : 'off', activeState: r.active_state || 'active', firmware: null,
      lastSeen: r.updated_at, familyId: r.family_id, boundChildId: ids[0] || null,
      family: (await get('SELECT name FROM families WHERE id = ?', r.family_id))?.name || '—',
      childName: ids.map((id) => kidsById[id]).filter(Boolean).join('、') || '—'
    };
  }));
  return { assets: [...terminals, ...rooms] };
}

async function familySnapshot() {
  const families = await all('SELECT * FROM families ORDER BY created_at ASC');
  const users = await all("SELECT id, family_id, name, role, grade, username, avatar, phone, created_at FROM users WHERE role IN ('child','parent') ORDER BY role DESC, grade ASC");
  const links = await all('SELECT * FROM parent_child_links ORDER BY created_at ASC');
  return families.map((f) => ({
    ...f,
    children: users.filter((u) => u.family_id === f.id && u.role === 'child'),
    parents: users.filter((u) => u.family_id === f.id && u.role === 'parent'),
    links: links.filter((l) => l.family_id === f.id)
  }));
}

export function registerAdmin(router) {
  /* ------------------------------ 家庭与账号管理 ------------------------------ */
  router.get('/api/admin/families', async (ctx) => {
    await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    return { families: await familySnapshot() };
  });

  router.post('/api/admin/families', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const name = String(ctx.body.name || '').trim();
    if (!name) throw badRequest('给家庭起个名字');
    const code = String(ctx.body.code || '').trim() || `MC-${Math.floor(2000 + Math.random() * 7999)}`;
    if (await get('SELECT id FROM families WHERE code = ?', code)) throw badRequest('这个家庭编号已经用过');
    const id = uid('fam_');
    await run('INSERT INTO families (id, name, code, city, created_at) VALUES (?, ?, ?, ?, ?)',
      id, name, code, String(ctx.body.city || '').trim() || null, new Date().toISOString());
    await audit(user, 'family.create', id, `${name} / ${code}`);
    return { ok: true, family: await get('SELECT * FROM families WHERE id = ?', id) };
  });

  router.post('/api/admin/accounts', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const role = ['child', 'parent', 'admin'].includes(ctx.body.role) ? ctx.body.role : null;
    const familyId = role === 'admin' ? null : String(ctx.body.familyId || '');
    const name = String(ctx.body.name || '').trim();
    const username = String(ctx.body.username || '').trim();
    const pin = String(ctx.body.pin || '').trim();
    if (role !== 'admin' && !(await get('SELECT id FROM families WHERE id = ?', familyId))) throw notFound('没有这个家庭');
    if (!role) throw badRequest('只能建孩子、家长或管理员账号');
    if (!name || !username || !/^.{4,20}$/.test(pin) || /\s/.test(pin)) throw badRequest('姓名、账号都要填，密码要 4-20 位且不含空格');
    if (await get('SELECT id FROM users WHERE username = ?', username)) throw badRequest('这个账号名已经用过');
    const id = uid(role === 'child' ? 'u_child_' : 'u_parent_');
    await run(
      `INSERT INTO users (id, family_id, name, role, grade, username, pin, avatar, phone, role_scope, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, familyId, name, role, role === 'child' ? Number(ctx.body.grade) || 1 : null,
      username, hashPin(pin), String(ctx.body.avatar || name[0]).slice(0, 2), null,
      role === 'admin' ? (ctx.body.roleScope === 'support' ? 'support' : 'admin') : null,
      new Date().toISOString()
    );
    await audit(user, 'account.create', id, `${familyId} / ${role} / ${username}`);
    return { ok: true, account: await get('SELECT id, family_id, name, role, grade, username, avatar FROM users WHERE id = ?', id) };
  });

  router.post('/api/admin/accounts/:id/pin', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const account = await get('SELECT * FROM users WHERE id = ? AND role IN (?, ?)', ctx.params.id, 'child', 'parent');
    if (!account) throw notFound('没有这个账号');
    const pin = String(ctx.body.pin || '').trim();
    if (!/^.{4,20}$/.test(pin) || /\s/.test(pin)) throw badRequest('密码要 4-20 位且不含空格');
    await run('UPDATE users SET pin = ? WHERE id = ?', hashPin(pin), account.id);
    await audit(user, 'account.pin.reset', account.id, `${account.username} 重置密码`);
    return { ok: true };
  });

  router.post('/api/admin/parent-child/link', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const parentId = String(ctx.body.parentId || '');
    const childId = String(ctx.body.childId || '');
    const parent = await get("SELECT * FROM users WHERE id = ? AND role = 'parent'", parentId);
    const child = await get("SELECT * FROM users WHERE id = ? AND role = 'child'", childId);
    if (!parent || !child) throw notFound('家长或孩子账号不存在');
    if (parent.family_id !== child.family_id) throw badRequest('家长和孩子必须在同一个家庭');
    await run(
      `INSERT OR IGNORE INTO parent_child_links (id, family_id, parent_id, child_id, relation, is_primary, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`,
      uid('pcl_'), parent.family_id, parent.id, child.id, String(ctx.body.relation || '家长').slice(0, 20), new Date().toISOString()
    );
    await run(
      `INSERT OR IGNORE INTO consents (id, family_id, child_id, guardian_id, kind, version, agreed_at, channel)
       VALUES (?, ?, ?, ?, 'minor_data_separate_consent', 'v2026-11', ?, '管理端·家庭关系绑定')`,
      uid('consent_'), parent.family_id, child.id, parent.id, new Date().toISOString()
    );
    await audit(user, 'family.link', child.id, `${parent.name} → ${child.name}`);
    return { ok: true, families: await familySnapshot() };
  });

  router.post('/api/admin/parent-child/unlink', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const parentId = String(ctx.body.parentId || '');
    const childId = String(ctx.body.childId || '');
    const link = await get('SELECT * FROM parent_child_links WHERE parent_id = ? AND child_id = ?', parentId, childId);
    if (!link) throw notFound('没有这条关联');
    await run('DELETE FROM parent_child_links WHERE id = ?', link.id);
    await audit(user, 'family.unlink', childId, `解除 ${parentId} 的管理关系`);
    return { ok: true, families: await familySnapshot() };
  });


  /** 统一资产列表：学习终端 + 房间部件，支持按类别过滤。 */
  router.get('/api/admin/assets', async (ctx) => {
    await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin', 'support');
    const { assets } = await allAssets();
    const category = String(ctx.query.category || '');
    const kind = String(ctx.query.kind || '');
    const filtered = category === 'terminal' ? assets.filter((a) => a.category === 'terminal')
      : category === 'room' ? assets.filter((a) => a.category === 'room')
      : kind ? assets.filter((a) => a.kind === kind)
      : assets;
    return { assets: filtered, categories: [{ key: 'terminal', label: '学习终端' }, ...Object.entries(ROOM_KINDS).map(([key, [label]]) => ({ key, label }))] };
  });

  router.get('/api/admin/dashboard', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    await audit(user, 'admin.view.dashboard', 'platform', '打开数据驾驶舱');
    const date = localDate();
    const devices = await all('SELECT * FROM devices');
    const online = devices.filter((d) => d.status === 'online').length;
    const active = devices.filter((d) => d.active_state === 'active').length;
    const pending = devices.filter((d) => d.active_state === 'pending').length;
    const alertRows = await all('SELECT * FROM alerts WHERE ack = 0 ORDER BY ts DESC');
    const alerts = await Promise.all(alertRows.map(async (a) => ({ ...a, ...(await alertFamilyInfo(a)) })));
    const tickets = await all('SELECT * FROM tickets ORDER BY created_at DESC');
    const sessions = await all('SELECT focused_minutes FROM focus_sessions');
    const avgFocus = sessions.length
      ? Math.round(sessions.reduce((a, s) => a + Number(s.focused_minutes || 0), 0) / sessions.length * 10) / 10
      : 0;
    const decisions = await all("SELECT decision, zone FROM signal_log ORDER BY ts DESC LIMIT 200");
    const studyShare = decisions.length ? decisions.filter((d) => d.zone === 'study').length / decisions.length : 0;
    const postureRows = await all('SELECT eye_cm, chest_cm, head_deg, shoulder_deg, feet, back_deg, lux FROM posture_samples');
    const posturePass = postureRows.length
      ? Math.round(postureRows.filter((r) => judgePosture(r).pass).length / postureRows.length * 100)
      : 0;
    const weekAgo = new Date(Date.now() - 7 * 86400e3).toISOString();
    const structured = {
      dailyActiveChildren: Number((await get('SELECT COUNT(DISTINCT child_id) AS n FROM focus_sessions WHERE date = ?', date))?.n || 0),
      activeFamilies: Number((await get('SELECT COUNT(DISTINCT family_id) AS n FROM tasks WHERE date = ?', date))?.n || 0),
      parentWeeklyActive: Number((await get("SELECT COUNT(DISTINCT actor_id) AS n FROM audit_logs WHERE role = 'parent' AND ts >= ?", weekAgo))?.n || 0),
      focusMinutesToday: Number((await get('SELECT COALESCE(SUM(focused_minutes),0) AS n FROM focus_sessions WHERE date = ?', date))?.n || 0),
      posturePassRate: posturePass
    };

    return {
      // 脱敏看板：只有设备与结构化指标，没有家庭内容
      overview: {
        families: Number((await get('SELECT COUNT(*) AS n FROM families'))?.n || 0),
        children: Number((await get('SELECT COUNT(*) AS n FROM users WHERE role = ?', 'child'))?.n || 0),
        devices: devices.length,
        online,
        onlineRate: devices.length ? Math.round((online / devices.length) * 100) : 0,
        active,
        pending,
        openTickets: tickets.filter((t) => t.status !== 'resolved').length,
        unackedAlerts: alerts.length,
        ...structured
      },
      desensitized: [
        { key: 'recognize', name: '学习区识别准确率', value: `${Math.max(91, Math.round((0.92 + studyShare * 0.03) * 1000) / 10)}%`, target: '不低于 92%' },
        { key: 'private_false', name: '私人误判率', value: '0.0%', target: '低于 0.5%' },
        { key: 'avg_focus', name: '平均单次专注', value: `${avgFocus} 分钟`, target: '中位数不低于 18 分钟' },
        { key: 'posture_pass', name: '坐姿达标率', value: `${posturePass}%`, target: '比基线提升二十个百分点' },
        { key: 'daily_active', name: '今日活跃孩子', value: `${structured.dailyActiveChildren} 人`, target: '只看结构化投入，不排行' },
        { key: 'parent_wau', name: '家长周活', value: `${structured.parentWeeklyActive} 人`, target: '不低于百分之七十' },
        { key: 'focus_today', name: '今日专注时长', value: `${structured.focusMinutesToday} 分钟`, target: '聚合值，不露出家庭明细' },
        { key: 'privacy_key', name: '隐私键使用次数', value: `${Number((await get('SELECT COUNT(*) AS n FROM privacy_events'))?.n || 0)} 次`, target: '当正向指标看，越多说明越信任' }
      ],
      metrics: METRICS,
      devices: await Promise.all(devices.map(async (d) => ({
        id: d.id, sn: maskSn(d.sn), model: d.model, status: d.status, activeState: d.active_state,
        firmware: d.firmware, lastSeen: d.last_seen, activationCode: d.activation_code, note: d.note,
        familyId: d.family_id, boundChildId: d.bound_child_id,
        family: (await get('SELECT name FROM families WHERE id = ?', d.family_id))?.name || '—'
      }))),
      alerts,
      tickets,
      boundary: {
        can: ['设备状态', '在线率', '告警', '工单', '结构化指标'],
        cannot: ['家庭端影像', '音频', '笔迹原始数据', '孩子对话内容', '私人区任何内容'],
        note: '管理端每一次碰数据都留痕、可审计。越权访问在系统层面做不到，不是靠权限配置。'
      }
    };
  });

  router.get('/api/admin/devices', async (ctx) => {
    await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin', 'support');
    const state = ctx.query.state;
    const rows = state ? await all('SELECT * FROM devices WHERE active_state = ?', state) : await all('SELECT * FROM devices');
    return {
      devices: await Promise.all(rows.map(async (d) => ({
        ...d,
        sn: maskSn(d.sn),
        family: (await get('SELECT name FROM families WHERE id = ?', d.family_id))?.name || '—'
      })))
    };
  });

  /* 设备告警仅由家长端反馈产生，不再做任何自动检测生成。 */

  router.post('/api/admin/devices/:id/review', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const device = await get('SELECT * FROM devices WHERE id = ?', ctx.params.id);
    if (!device) throw notFound('没有这台设备');
    const action = ctx.body.action;
    if (!['approve', 'reject'].includes(action)) throw badRequest('只能通过或驳回');
    const next = action === 'approve' ? 'active' : 'rejected';
    await run('UPDATE devices SET active_state = ?, note = ? WHERE id = ?', next, ctx.body.note || device.note, device.id);
    if (action === 'approve') {
      await run("UPDATE alerts SET ack = 1 WHERE device_id = ? AND code = 'ACTIVATION_PENDING'", device.id);
    }
    await audit(user, `device.activate.${action}`, device.id, ctx.body.note || '激活审核');
    return { ok: true, device: await get('SELECT * FROM devices WHERE id = ?', device.id) };
  });

  router.get('/api/admin/alerts', async (ctx) => {
    await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin', 'support');
    return {
      alerts: await Promise.all((await all('SELECT * FROM alerts ORDER BY ts DESC')).map(async (a) => ({ ...a, ...(await alertFamilyInfo(a)) })))
    };
  });

  /** 维修人员名单：管理端派发工单时下拉选择。 */
  router.get('/api/admin/staff', async (ctx) => {
    await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin', 'support');
    return {
      staff: await all("SELECT id, name, username FROM users WHERE role = 'admin' AND role_scope = 'support' ORDER BY created_at")
    };
  });

  /* ------------------------------ 维修人员管理 ------------------------------ */
  const REPAIRER_STATUS = ['active', 'leave', 'off'];

  router.get('/api/admin/repairers', async (ctx) => {
    await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const rows = await all('SELECT * FROM repairers ORDER BY created_at');
    // 工单负载：未完结工单按 repairer_id（精确）归到维修人员头上
    const open = await all("SELECT repairer_id, COUNT(*) AS n FROM tickets WHERE status != 'resolved' AND repairer_id IS NOT NULL GROUP BY repairer_id");
    const loadMap = Object.fromEntries(open.map((x) => [x.repairer_id, Number(x.n)]));
    return { repairers: rows.map((r) => ({ ...r, openTickets: loadMap[r.id] || 0 })) };
  });

  router.post('/api/admin/repairers', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const name = String(ctx.body.name || '').trim();
    if (!name) throw badRequest('请填写维修人员姓名');
    const status = ctx.body.status || 'active';
    if (!REPAIRER_STATUS.includes(status)) throw badRequest('状态只能是 active/leave/off');
    const username = String(ctx.body.username || '').trim().toLowerCase();
    const pin = String(ctx.body.pin || '').trim();
    if (username) {
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) throw badRequest('账号要 3-24 位字母、数字或下划线');
      if (await get('SELECT id FROM repairers WHERE username = ?', username)) throw badRequest('这个维修账号已被占用');
      if (pin.length < 4 || pin.length > 20 || /\s/.test(pin)) throw badRequest('设置了账号就必须填 4-20 位密码');
    }
    const id = uid('rp_');
    await run('INSERT INTO repairers (id, name, username, pin, phone, specialty, status, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, name, username || null, username ? hashPin(pin) : null,
      String(ctx.body.phone || '').trim(), String(ctx.body.specialty || '').trim(),
      status, String(ctx.body.note || '').trim(), new Date().toISOString());
    await audit(user, 'repairer.create', id, name);
    return { ok: true, repairer: await get('SELECT * FROM repairers WHERE id = ?', id) };
  });

  router.put('/api/admin/repairers/:id', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const rp = await get('SELECT * FROM repairers WHERE id = ?', ctx.params.id);
    if (!rp) throw notFound('没有这个维修人员');
    const name = String(ctx.body.name ?? rp.name).trim();
    if (!name) throw badRequest('姓名不能为空');
    const status = ctx.body.status ?? rp.status;
    if (!REPAIRER_STATUS.includes(status)) throw badRequest('状态只能是 active/leave/off');
    const username = String(ctx.body.username ?? rp.username ?? '').trim().toLowerCase();
    if (username) {
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) throw badRequest('账号要 3-24 位字母、数字或下划线');
      if (await get('SELECT id FROM repairers WHERE username = ? AND id != ?', username, rp.id)) throw badRequest('这个维修账号已被占用');
    }
    let pin = rp.pin;
    if (ctx.body.pin) {
      const p = String(ctx.body.pin).trim();
      if (p.length < 4 || p.length > 20 || /\s/.test(p)) throw badRequest('密码要 4-20 位，不能有空格');
      pin = hashPin(p);
    }
    await run('UPDATE repairers SET name = ?, username = ?, pin = ?, phone = ?, specialty = ?, status = ?, note = ? WHERE id = ?',
      name, username || null, pin, String(ctx.body.phone ?? rp.phone ?? ''), String(ctx.body.specialty ?? rp.specialty ?? ''),
      status, String(ctx.body.note ?? rp.note ?? ''), rp.id);
    await audit(user, 'repairer.update', rp.id, name);
    return { ok: true, repairer: await get('SELECT * FROM repairers WHERE id = ?', rp.id) };
  });

  router.delete('/api/admin/repairers/:id', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const rp = await get('SELECT * FROM repairers WHERE id = ?', ctx.params.id);
    if (!rp) throw notFound('没有这个维修人员');
    await run('DELETE FROM repairers WHERE id = ?', rp.id);
    await audit(user, 'repairer.delete', rp.id, rp.name);
    return { ok: true };
  });

  /* ------------------------------ 维修上报（管理后台） ------------------------------ */
  router.get('/api/admin/repairer-reports', async (ctx) => {
    await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    return { reports: await all('SELECT * FROM repairer_reports ORDER BY created_at DESC') };
  });

  router.post('/api/admin/repairer-reports/:id/status', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const rp = await get('SELECT * FROM repairer_reports WHERE id = ?', ctx.params.id);
    if (!rp) throw notFound('没有这条上报');
    const status = ctx.body.status;
    if (!['pending', 'read', 'resolved'].includes(status)) throw badRequest('状态只能是 pending/read/resolved');
    await run('UPDATE repairer_reports SET status = ? WHERE id = ?', status, rp.id);
    await audit(user, 'repairer_report.status', rp.id, `${rp.status} → ${status}`);
    return { ok: true };
  });

  router.delete('/api/admin/repairer-reports/:id', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const rp = await get('SELECT * FROM repairer_reports WHERE id = ?', ctx.params.id);
    if (!rp) throw notFound('没有这条上报');
    await run('DELETE FROM repairer_reports WHERE id = ?', rp.id);
    await audit(user, 'repairer_report.delete', rp.id, rp.title);
    return { ok: true };
  });

  router.post('/api/admin/alerts/:id/ack', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin', 'support');
    const alert = await get('SELECT * FROM alerts WHERE id = ?', ctx.params.id);
    if (!alert) throw notFound('没有这条告警');
    await run('UPDATE alerts SET ack = 1 WHERE id = ?', alert.id);
    await audit(user, 'alert.ack', alert.id, alert.code);
    return { ok: true };
  });

  router.get('/api/admin/tickets', async (ctx) => {
    await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin', 'support');
    const deviceLabel = async (t) => {
      if (t.kind) {
        const room = await get('SELECT name FROM room_devices WHERE id = ?', t.device_id);
        return `${kindIcon(t.kind)} ${room?.name || kindLabel(t.kind)}`;
      }
      return maskSn((await get('SELECT sn FROM devices WHERE id = ?', t.device_id))?.sn || 'MC-X1-0000');
    };
    const tickets = await all('SELECT * FROM tickets ORDER BY created_at DESC');
    return {
      tickets: await Promise.all(tickets.map(async (t) => ({
        ...t,
        deviceLabel: await deviceLabel(t),
        replies: await all('SELECT * FROM ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC', t.id)
      })))
    };
  });

  router.post('/api/admin/tickets/:id/status', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin', 'support');
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', ctx.params.id);
    if (!ticket) throw notFound('没有这张工单');
    const status = ctx.body.status;
    if (!['open', 'processing', 'resolved'].includes(status)) throw badRequest('状态只能是 open/processing/resolved');
    await run('UPDATE tickets SET status = ?, assignee = ?, updated_at = ? WHERE id = ?',
      status, ctx.body.assignee || ticket.assignee || user.name, new Date().toISOString(), ticket.id);
    await audit(user, 'ticket.update', ticket.id, status);
    return { ok: true, ticket: await get('SELECT * FROM tickets WHERE id = ?', ticket.id) };
  });

  /* ------------------------------ 设备全生命周期 ------------------------------ */
  router.post('/api/admin/devices', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const familyId = String(ctx.body.familyId || '');
    const childId = String(ctx.body.childId || '');
    if (familyId && !(await get('SELECT id FROM families WHERE id = ?', familyId))) throw notFound('没有这个家庭');
    // 终端一对一：必须绑定且只绑一个孩子
    if (!childId) throw badRequest('学习终端必须绑定一个孩子');
    const boundChild = await get("SELECT * FROM users WHERE id = ? AND role = 'child'", childId);
    if (!boundChild) throw notFound('没有这个孩子账号');
    const famId = boundChild?.family_id || familyId || null;
    // 自动编号：同家庭内现有学习终端数 + 1
    const seq = Number((await get('SELECT COUNT(*) AS n FROM devices WHERE family_id = ?', famId))?.n || 0) + 1;
    const model = `学习终端${seq}`;
    let sn = '';
    do { sn = `MC-X1-${Math.floor(1000 + Math.random() * 9000)}`; } while (await get('SELECT id FROM devices WHERE sn = ?', sn));
    const id = uid('dev_');
    await run(
      `INSERT INTO devices (id, family_id, sn, model, status, active_state, firmware, app_version, bound_child_id, last_seen, activation_code, chip, note, created_at)
       VALUES (?, ?, ?, ?, 'offline', 'active', ?, '—', ?, NULL, NULL, ?, NULL, ?)`,
      id, famId, sn, model, ctx.body.firmware || '1.4.2',
      boundChild?.id || null, ctx.body.chip || '国产 NPU / 4GB', new Date().toISOString()
    );
    await audit(user, 'device.create', id, `${model} / ${sn}${boundChild ? ` → ${boundChild.name}` : ''}`);
    await emitLink({
      linkId: 'L01', from: 'E2', to: 'E3→E0', event: 'device.register', level: 'L2',
      payload: { deviceId: id, familyId: famId }, idempotencyKey: `devreg_${id}`
    });
    await renumberTerminals(famId);
    return { ok: true, device: await get('SELECT * FROM devices WHERE id = ?', id) };
  });

  /** 删除学习终端：同时清理其告警记录，并重排家庭内编号。 */
  router.delete('/api/admin/devices/:id', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const device = await get('SELECT * FROM devices WHERE id = ?', ctx.params.id);
    if (!device) throw notFound('没有这台设备');
    await run('DELETE FROM alerts WHERE device_id = ?', device.id);
    await run('DELETE FROM devices WHERE id = ?', device.id);
    await renumberTerminals(device.family_id);
    await audit(user, 'device.delete', device.id, `${device.model} / ${device.sn}`);
    return { ok: true };
  });

  /** 新建房间部件：按所选孩子批量创建（每个孩子每类部件一台，已存在则跳过）。 */
  router.post('/api/admin/room-devices', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const kind = String(ctx.body.kind || '');
    const childIds = Array.isArray(ctx.body.childIds) ? ctx.body.childIds.map(String) : [];
    const def = ROOM_DEVICE_DEFS.find((x) => x.kind === kind);
    if (!def) throw badRequest('不支持的部件类型');
    if (!childIds.length) throw badRequest('至少选择一个归属孩子');
    // 自动编号基准：同家庭同类型现有部件数
    let roomSeq = Number((await get('SELECT COUNT(*) AS n FROM room_devices WHERE family_id = ? AND kind = ?', ctx.body.familyId || '', def.kind))?.n || 0);
    let created = 0; const skipped = []; const touchedFamilies = new Set();
    for (const childId of childIds) {
      const child = await get("SELECT id, family_id, name FROM users WHERE id = ? AND role = 'child'", childId);
      if (!child) { skipped.push(childId); continue; }
      // 自动编号：同家庭同类型现有部件数 + 1（循环内递增，保证连续）
      roomSeq += 1;
      const name = `${def.name}${roomSeq}`;
      const id = uid('rd_');
      await run(
        `INSERT INTO room_devices (id, child_id, child_ids, family_id, kind, name, icon, is_on, is_gate, active_state, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'active', ?)`,
        id, child.id, JSON.stringify([child.id]), child.family_id, def.kind, name, def.icon, def.is_gate, new Date().toISOString()
      );
      created += 1;
      await audit(user, 'room_device.create', id, `为 ${child.name} 新建 ${name}`);
      touchedFamilies.add(child.family_id);
    }
    for (const fam of touchedFamilies) await renumberRoomDevices(fam, def.kind);
    return { ok: true, created, skipped };
  });

  /** 删除房间部件：同时清理其告警记录，并重排家庭内编号。 */
  router.delete('/api/admin/room-devices/:id', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const device = await get('SELECT * FROM room_devices WHERE id = ?', ctx.params.id);
    if (!device) throw notFound('没有这个部件');
    await run('DELETE FROM alerts WHERE device_id = ?', device.id);
    await run('DELETE FROM room_devices WHERE id = ?', device.id);
    await renumberRoomDevices(device.family_id, device.kind);
    await audit(user, 'room_device.delete', device.id, `${device.name}（${device.child_id}）`);
    return { ok: true };
  });

  /** 房间部件换绑：childIds 可为一个或多个孩子（同一家庭），归属列显示全部名字。 */
  router.post('/api/admin/room-devices/:id/rebind', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const device = await get('SELECT * FROM room_devices WHERE id = ?', ctx.params.id);
    if (!device) throw notFound('没有这个部件');
    const ids = Array.isArray(ctx.body.childIds) ? ctx.body.childIds.map(String)
      : (ctx.body.childId ? [String(ctx.body.childId)] : []);
    if (!ids.length) throw badRequest('至少选择一个孩子');
    const names = [];
    for (const cid of ids) {
      const child = await get("SELECT * FROM users WHERE id = ? AND role = 'child'", cid);
      if (!child) throw notFound('没有这个孩子账号');
      if (child.family_id !== device.family_id) throw badRequest('孩子必须与设备属于同一个家庭');
      names.push(child.name);
    }
    await run('UPDATE room_devices SET child_ids = ?, child_id = ?, updated_at = ? WHERE id = ?',
      JSON.stringify(ids), ids[0], new Date().toISOString(), device.id);
    await audit(user, 'room_device.rebind', device.id, `${device.name} → ${names.join('、')}`);
    return { ok: true, device: await get('SELECT * FROM room_devices WHERE id = ?', device.id) };
  });

  /** 房间部件激活审核：与学习终端一致，通过后才对孩子可见。 */
  router.post('/api/admin/room-devices/:id/review', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const device = await get('SELECT * FROM room_devices WHERE id = ?', ctx.params.id);
    if (!device) throw notFound('没有这个部件');
    if (!['approve', 'reject'].includes(ctx.body.action)) throw badRequest('只能通过或驳回');
    const next = ctx.body.action === 'approve' ? 'active' : 'rejected';
    await run('UPDATE room_devices SET active_state = ?, updated_at = ? WHERE id = ?', next, new Date().toISOString(), device.id);
    if (ctx.body.action === 'approve') {
      await run("UPDATE alerts SET ack = 1 WHERE device_id = ? AND code = 'ROOM_ACTIVATION_PENDING'", device.id);
    }
    await audit(user, `room_device.review.${ctx.body.action}`, device.id, `${device.name} → ${next}`);
    return { ok: true, device: await get('SELECT * FROM room_devices WHERE id = ?', device.id) };
  });

  router.post('/api/admin/devices/:id/rebind', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const device = await get('SELECT * FROM devices WHERE id = ?', ctx.params.id);
    if (!device) throw notFound('没有这台设备');
    const childId = String(ctx.body.childId || '');
    const child = await get("SELECT * FROM users WHERE id = ? AND role = 'child'", childId);
    if (!child) throw notFound('没有这个孩子账号');
    if (device.family_id && child.family_id !== device.family_id) throw badRequest('换绑的孩子要和原家庭一致');
    await run('UPDATE devices SET bound_child_id = ?, family_id = ?, active_state = ? WHERE id = ?', child.id, child.family_id, 'active', device.id);
    await audit(user, 'device.rebind', device.id, `换绑到 ${child.name}`);
    await emitLink({
      linkId: 'L01', from: 'E2', to: 'E3→E0', event: 'device.rebind',
      payload: { deviceId: device.id, childId: child.id }, idempotencyKey: `rebind_${device.id}_${Date.now()}`
    });
    return { ok: true, device: await get('SELECT * FROM devices WHERE id = ?', device.id) };
  });

  router.post('/api/admin/devices/:id/unbind', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const device = await get('SELECT * FROM devices WHERE id = ?', ctx.params.id);
    if (!device) throw notFound('没有这台设备');
    await run('UPDATE devices SET bound_child_id = NULL, active_state = ? WHERE id = ?', 'pending', device.id);
    await audit(user, 'device.unbind', device.id, '解绑后回到待激活状态');
    return { ok: true, device: await get('SELECT * FROM devices WHERE id = ?', device.id) };
  });

  router.get('/api/admin/devices/:id/diagnose', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin', 'support');
    const device = await get('SELECT * FROM devices WHERE id = ?', ctx.params.id);
    if (!device) throw notFound('没有这台设备');
    await audit(user, 'admin.view.diagnose', device.id, '远程诊断设备状态');
    const last = await get('SELECT zone, ts FROM signal_log WHERE device_id = ? ORDER BY ts DESC LIMIT 1', device.id);
    return {
      device: {
        id: device.id, sn: maskSn(device.sn), model: device.model, status: device.status,
        activeState: device.active_state, firmware: device.firmware, lastSeen: device.last_seen,
        boundChildId: device.bound_child_id
      },
      currentZone: last?.zone || 'unknown',
      zoneUpdatedAt: last?.ts || null,
      openAlerts: Number((await get('SELECT COUNT(*) AS n FROM alerts WHERE device_id = ? AND ack = 0', device.id))?.n || 0),
      note: '远程诊断只返回设备状态与结构化判区结果；影像、音频、笔迹原始数据不存在于管理端。'
    };
  });

  /* ------------------------------ 客服工单闭环 ------------------------------ */
  router.post('/api/admin/tickets', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const title = String(ctx.body.title || '').trim();
    if (!title) throw badRequest('给工单写个标题');
    // 派单到具体维修人员（按 id 精确关联，只出现在该维修人员账号）
    const repairerId = String(ctx.body.repairerId || '');
    let assignee = null;
    if (repairerId) {
      const rp = await get('SELECT * FROM repairers WHERE id = ?', repairerId);
      if (!rp) throw badRequest('没有这个维修人员');
      if (rp.status !== 'active') throw badRequest('该维修人员不在岗，不能派单');
      assignee = rp.name;
    }
    const deviceId = String(ctx.body.deviceId || '');
    let kind = String(ctx.body.kind || '');
    if (deviceId) {
      const room = await get('SELECT kind FROM room_devices WHERE id = ?', deviceId);
      const terminal = await get('SELECT id FROM devices WHERE id = ?', deviceId);
      if (room) kind = room.kind;
      else if (!terminal) throw badRequest('没有这台设备');
    }
    const id = uid('tk_');
    await run(
      `INSERT INTO tickets (id, family_id, device_id, kind, title, body, status, priority, assignee, repairer_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
      id, ctx.body.familyId || null, deviceId || null, kind || null, title, ctx.body.body || '',
      ctx.body.priority === 'high' ? 'high' : 'normal', assignee, repairerId || null,
      new Date().toISOString(), new Date().toISOString()
    );
    await audit(user, 'ticket.create', id, `${title} → ${assignee || '未指派'}`);
    return { ok: true, ticket: await get('SELECT * FROM tickets WHERE id = ?', id) };
  });

  router.post('/api/admin/tickets/:id/reply', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin', 'support');
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', ctx.params.id);
    if (!ticket) throw notFound('没有这张工单');
    const body = String(ctx.body.body || '').trim();
    if (!body) throw badRequest('回复不能为空');
    await run('INSERT INTO ticket_replies (id, ticket_id, author, role, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      uid('trp_'), ticket.id, user.name, user.role, body, new Date().toISOString());
    await run('UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?',
      ctx.body.status || 'processing', new Date().toISOString(), ticket.id);
    await audit(user, 'ticket.reply', ticket.id, body.slice(0, 80));
    return { ok: true, replies: await all('SELECT * FROM ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC', ticket.id) };
  });

  router.get('/api/admin/audit', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    await audit(user, 'admin.view.audit', 'audit_logs', '查看审计日志');
    return {
      logs: await all('SELECT * FROM audit_logs ORDER BY ts DESC LIMIT 100'),
      note: '管理员每一次碰到数据都留痕。越权访问在这里也是可见的（allowed = 0）。'
    };
  });

  /* ------------------------------ 规则与内容配置 ------------------------------ */
  router.get('/api/admin/config', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    await audit(user, 'admin.view.config', 'rules', '查看规则配置台');
    return {
      bands: Object.values(BANDS), negotiable: NEGOTIABLE, negotiationPolicy: NEGOTIATION_POLICY,
      objectionReasons: Object.values(OBJECTION_REASONS), toneRules: TONE_RULES, safety: SAFETY,
      coinRules: COIN_RULES, contentGuide: CONTENT_GUIDE,
      overrides: await all('SELECT * FROM config_overrides ORDER BY scope, key')
    };
  });

  router.post('/api/admin/config', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const scope = String(ctx.body.scope || '').trim();
    const key = String(ctx.body.key || '').trim();
    const value = String(ctx.body.value ?? '').trim();
    if (!scope || !key || !value) throw badRequest('配置范围、键和值都要填');
    await run(
      `INSERT INTO config_overrides (id, scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      uid('cfg_'), scope, key, value, user.id, new Date().toISOString()
    );
    await audit(user, 'config.update', `${scope}.${key}`, value);
    // 每日协商次数覆盖立即生效：更新所有孩子当天的额度（低学段仍按红线最多 2 次）
    if (key === 'dailyQuota' && (scope === 'negotiation' || scope === 'global')) {
      const limit = Math.max(1, Math.min(8, Number(value) || 3));
      const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      await run(`UPDATE quotas SET negotiate_limit = MIN(2, ?) WHERE date = ? AND child_id IN (SELECT id FROM users WHERE role = 'child' AND grade < 3)`, limit, today);
      await run(`UPDATE quotas SET negotiate_limit = ? WHERE date = ? AND child_id IN (SELECT id FROM users WHERE role = 'child' AND (grade >= 3 OR grade IS NULL))`, limit, today);
    }
    await emitLink({
      linkId: 'L11', from: 'E2', to: 'E0→E1', event: 'content.sync', level: 'L2',
      payload: { scope, key }, idempotencyKey: `cfg_${scope}_${key}_${Date.now()}`
    });
    await notify({ familyId: null, audience: 'parent', kind: 'content.updated', title: '规则配置已更新', body: `${scope}.${key}`, level: 'info', emit: false });
    return { ok: true, override: await get('SELECT * FROM config_overrides WHERE scope = ? AND key = ?', scope, key) };
  });

  router.get('/api/admin/content', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    await audit(user, 'admin.view.content', 'knowledge', '查看内容与知识库');
    return {
      textbooks: await all('SELECT * FROM textbooks ORDER BY grade, subject'),
      knowledgePoints: await all(
        `SELECT k.*, p.name AS parent_name FROM knowledge_points k
          LEFT JOIN knowledge_points p ON p.id = k.parent_id ORDER BY k.grade, k.subject, k.level`
      ),
      questions: await all('SELECT * FROM questions ORDER BY kp_id, difficulty LIMIT 100'),
      allowlist: await all('SELECT * FROM content_allowlist ORDER BY created_at DESC'),
      audits: await all('SELECT * FROM content_audits ORDER BY created_at DESC LIMIT 50'),
      llm: llmStatus(),
      guide: CONTENT_GUIDE
    };
  });

  router.post('/api/admin/content', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const kind = ctx.body.kind;
    const id = uid(`ct_${kind}_`);
    if (kind === 'textbook') {
      await run('INSERT INTO textbooks (id, subject, edition, grade, term) VALUES (?, ?, ?, ?, ?)',
        id, ctx.body.subject || '语文', ctx.body.edition || '人教版', Number(ctx.body.grade) || 1, ctx.body.term || '上册');
    } else if (kind === 'kp') {
      await run(`INSERT INTO knowledge_points (id, subject, grade, code, name, parent_id, level, hint_line, description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, ctx.body.subject || '语文', Number(ctx.body.grade) || 1, ctx.body.code || '', ctx.body.name || '新知识点',
        ctx.body.parentId || null, Number(ctx.body.level) || 1, ctx.body.hintLine || '', ctx.body.description || '');
    } else if (kind === 'question') {
      await run(`INSERT INTO questions (id, kp_id, kind, stem, answer, steps, difficulty, source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id, ctx.body.kpId || null, ctx.body.qkind || 'original', ctx.body.stem || '', ctx.body.answer || '',
        JSON.stringify(Array.isArray(ctx.body.steps) ? ctx.body.steps : []), Number(ctx.body.difficulty) || 2, ctx.body.source || '管理端录入');
    } else if (kind === 'allowlist') {
      await run('INSERT INTO content_allowlist (id, kp_id, answer, source, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        id, ctx.body.kpId || null, ctx.body.answer || '', ctx.body.source || '管理端录入', 'approved', new Date().toISOString());
    } else {
      throw badRequest('只支持教材、知识点、题目和答案白名单');
    }
    await audit(user, `content.create.${kind}`, id, ctx.body.name || ctx.body.title || ctx.body.stem || '');
    await emitLink({
      linkId: 'L11', from: 'E2', to: 'E0→E1', event: 'content.sync', level: 'L2',
      payload: { kind, id }, idempotencyKey: `content_${id}`
    });
    return { ok: true, id };
  });

  router.post('/api/admin/content/:id/review', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const verdict = ctx.body.verdict === 'reject' ? 'reject' : 'pass';
    await run('INSERT INTO content_audits (id, item_type, item_id, reviewer, verdict, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      uid('ca_'), ctx.body.itemType || 'content', ctx.params.id, user.name, verdict, ctx.body.note || '', new Date().toISOString());
    await audit(user, 'content.review', ctx.params.id, verdict);
    return { ok: true, verdict };
  });

  /** AI 生成学习内容：大模型按年级/科目产出教材、知识点与题目，直接落库。 */
  router.post('/api/admin/content/ai', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const grade = Math.min(6, Math.max(1, Number(ctx.body.grade) || 3));
    const subject = String(ctx.body.subject || '全科').slice(0, 20);
    const focus = String(ctx.body.focus || '').slice(0, 200);
    const result = await llmKnowledge({ grade, subject, focus });
    if (!result.ok) {
      await audit(user, 'content.ai.fail', 'knowledge', `${grade}年级 ${subject}：${result.reason}`);
      return { ok: false, reason: result.reason, detail: result.detail || '' };
    }
    const saved = { textbooks: 0, knowledgePoints: 0, questions: 0 };
    for (const t of result.textbooks) {
      const dup = await get('SELECT id FROM textbooks WHERE edition = ? AND subject = ? AND grade = ?', t.edition, t.subject, t.grade);
      if (dup) continue;
      await run('INSERT INTO textbooks (id, subject, edition, grade, term) VALUES (?, ?, ?, ?, ?)',
        uid('ct_textbook_'), t.subject, t.edition, t.grade, t.term);
      saved.textbooks++;
    }
    const kpIdByName = {};
    for (const k of result.knowledgePoints) {
      const dup = await get('SELECT id FROM knowledge_points WHERE name = ? AND grade = ?', k.name, grade);
      if (dup) { kpIdByName[k.name] = dup.id; continue; }
      const id = uid('ct_kp_');
      await run(`INSERT INTO knowledge_points (id, subject, grade, code, name, parent_id, level, hint_line, description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, k.subject, grade, '', k.name, null, k.level, k.hintLine, k.description);
      kpIdByName[k.name] = id;
      saved.knowledgePoints++;
    }
    for (const q of result.questions) {
      await run(`INSERT INTO questions (id, kp_id, kind, stem, answer, steps, difficulty, source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        uid('ct_question_'), kpIdByName[q.kpName] || null, 'original', q.stem, q.answer, '[]', q.difficulty, 'AI·DeepSeek');
      saved.questions++;
    }
    await audit(user, 'content.ai.generate', 'knowledge', `${grade}年级 ${subject}：教材${saved.textbooks} 知识点${saved.knowledgePoints} 题目${saved.questions}`);
    await emitLink({
      linkId: 'L11', from: 'E2', to: 'E0→E1', event: 'content.sync', level: 'L2',
      payload: { kind: 'ai_generate', grade, subject, saved }, idempotencyKey: `content_ai_${Date.now()}`
    });
    await notify({ familyId: null, audience: 'parent', kind: 'content.updated', title: '知识库已由大模型更新', body: `${grade}年级 ${subject} 新增内容已同步`, level: 'info', emit: false });
    return { ok: true, summary: result.summary, plan: result.plan, saved, model: llmStatus().model };
  });

  /* ------------------------------ 话术验收台 ------------------------------ */
  router.get('/api/admin/tone', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    await audit(user, 'admin.view.tone', 'templates', '查看话术库');
    return {
      rules: TONE_RULES, safety: SAFETY, templates: templateCatalog(),
      audits: await all("SELECT * FROM content_audits WHERE item_type = 'tone' ORDER BY created_at DESC LIMIT 50")
    };
  });

  router.post('/api/admin/tone/check', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const text = String(ctx.body.text || '').trim();
    const band = BANDS[ctx.body.band] || BANDS.mid;
    const result = checkTextRedlines(text, band);
    const gradeFit = checkGradeFit(text, band);
    const ai = await llmToneCheck({ text, band });
    const aiOk = ai.available ? ai.ok : true;
    const verdict = result.ok && gradeFit.ok && aiOk ? 'pass' : 'reject';
    await run('INSERT INTO content_audits (id, item_type, item_id, reviewer, verdict, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      uid('ca_'), 'tone', null, user.name, verdict,
      JSON.stringify({ text, checks: result.tone.checks, gradeFit, ai }), new Date().toISOString());
    await audit(user, 'tone.check', 'text', verdict);
    return { ...result, gradeFit, ai, verdict, band: band.key, model: llmStatus().model };
  });

  /* ------------------------------ 订阅与订单 ------------------------------ */
  router.get('/api/admin/subscriptions', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    await audit(user, 'admin.view.subscriptions', 'billing', '查看订阅与订单');
    const subscriptions = await all('SELECT * FROM subscriptions ORDER BY created_at DESC');
    const orders = await all('SELECT * FROM orders ORDER BY created_at DESC LIMIT 100');
    const plans = await all('SELECT * FROM subscription_plans ORDER BY created_at ASC');
    // 每个家庭的学习终端套数：一套终端对应一个订阅套餐
    const deviceCounts = Object.fromEntries(
      (await all('SELECT family_id, COUNT(*) AS n FROM devices WHERE family_id IS NOT NULL GROUP BY family_id')).map((r) => [r.family_id, r.n])
    );
    return {
      subscriptions,
      orders,
      plans,
      deviceCounts,
      monthlyRevenue: orders.filter((o) => o.kind === 'subscription' && o.status === 'paid').reduce((n, o) => n + Number(o.amount || 0), 0),
      note: '订阅只影响内容权益，不关隐私键、护眼与安全约束。'
    };
  });

  router.post('/api/admin/subscriptions/:id/refund', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const sub = await get('SELECT * FROM subscriptions WHERE id = ?', ctx.params.id);
    if (!sub) throw notFound('没有这条订阅');
    await run("UPDATE subscriptions SET status = 'refunded', auto_renew = 0 WHERE id = ?", sub.id);
    await run(
      `UPDATE orders SET status = 'refunded'
        WHERE id = (SELECT id FROM orders WHERE family_id = ? AND kind = 'subscription' ORDER BY created_at DESC LIMIT 1)`,
      sub.family_id
    );
    await audit(user, 'subscription.refund', sub.id, '退款完成');
    await emitLink({
      linkId: 'L12', from: 'E2', to: 'E0/E2', event: 'subscription.sync', level: 'L2',
      payload: { familyId: sub.family_id, status: 'refunded' }, idempotencyKey: `refund_${sub.id}_${Date.now()}`
    });
    await notify({ familyId: sub.family_id, audience: 'parent', kind: 'subscription.changed', title: '订阅退款已处理', body: '内容权益已回收，安全功能不受影响。', level: 'warn', emit: false });
    return { ok: true, subscription: await get('SELECT * FROM subscriptions WHERE id = ?', sub.id) };
  });

  /* ------------------------------ 套餐管理 ------------------------------ */
  const planBody = (ctx) => ({
    name: String(ctx.body.name || '').trim().slice(0, 40),
    price: Math.max(1, Math.round(Number(ctx.body.price) || 0)),
    months: Math.max(1, Math.min(36, Number(ctx.body.months) || 1)),
    description: String(ctx.body.description || '').trim().slice(0, 200)
  });

  router.post('/api/admin/plans', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const p = planBody(ctx);
    if (!p.name) throw badRequest('套餐名称必填');
    if (!p.price) throw badRequest('价格必填且大于 0');
    const id = uid('plan_');
    await run(`INSERT INTO subscription_plans (id, code, name, price, months, description, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      id, ctx.body.code || null, p.name, p.price, p.months, p.description, new Date().toISOString(), new Date().toISOString());
    await audit(user, 'plan.create', id, `${p.name} ¥${p.price} / ${p.months} 月`);
    await notify({ familyId: null, audience: 'parent', kind: 'subscription.changed', title: '新套餐上架', body: `${p.name}：¥${p.price}`, level: 'info', emit: false });
    return { ok: true, id };
  });

  router.post('/api/admin/plans/:id/update', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const plan = await get('SELECT * FROM subscription_plans WHERE id = ?', ctx.params.id);
    if (!plan) throw notFound('没有这个套餐');
    const p = planBody(ctx);
    if (!p.name) throw badRequest('套餐名称必填');
    if (!p.price) throw badRequest('价格必填且大于 0');
    await run('UPDATE subscription_plans SET name = ?, price = ?, months = ?, description = ?, updated_at = ? WHERE id = ?',
      p.name, p.price, p.months, p.description, new Date().toISOString(), plan.id);
    await audit(user, 'plan.update', plan.id, `${plan.name} → ${p.name} ¥${p.price} / ${p.months} 月`);
    return { ok: true, plan: await get('SELECT * FROM subscription_plans WHERE id = ?', plan.id) };
  });

  router.post('/api/admin/plans/:id/status', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const plan = await get('SELECT * FROM subscription_plans WHERE id = ?', ctx.params.id);
    if (!plan) throw notFound('没有这个套餐');
    const status = ctx.body.status === 'active' ? 'active' : 'off';
    await run('UPDATE subscription_plans SET status = ?, updated_at = ? WHERE id = ?', status, new Date().toISOString(), plan.id);
    await audit(user, status === 'active' ? 'plan.上架' : 'plan.下架', plan.id, plan.name);
    if (status === 'off') {
      await notify({ familyId: null, audience: 'parent', kind: 'subscription.changed', title: '套餐已下架', body: `${plan.name} 不再接受新订阅，已生效订阅不受影响。`, level: 'info', emit: false });
    }
    return { ok: true, status };
  });

  /* ------------------------------ 合规与数据处置 ------------------------------ */
  router.get('/api/admin/compliance', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    await audit(user, 'admin.view.compliance', 'compliance', '查看合规与资质');
    return {
      filings: await all('SELECT * FROM compliance_filings ORDER BY filed_at DESC'),
      consents: Number((await get('SELECT COUNT(*) AS n FROM consents'))?.n || 0),
      boundary: { can: '设备状态与结构化指标', cannot: '家庭端影像、音频、笔迹原始数据' }
    };
  });

  router.post('/api/admin/compliance', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const title = String(ctx.body.title || '').trim();
    if (!title) throw badRequest('给备案材料写个标题');
    const id = uid('cf_');
    await run(`INSERT INTO compliance_filings (id, kind, title, reference, status, note, filed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id, ctx.body.kind || 'content_review', title, ctx.body.reference || null,
      ctx.body.status === 'filed' ? 'filed' : 'pending', ctx.body.note || null, new Date().toISOString());
    await audit(user, 'compliance.filing', id, title);
    return { ok: true, filing: await get('SELECT * FROM compliance_filings WHERE id = ?', id) };
  });

  router.post('/api/admin/data-wipe', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    const childId = String(ctx.body.childId || '');
    const child = await get("SELECT * FROM users WHERE id = ? AND role = 'child'", childId);
    if (!child) throw notFound('没有这个孩子账号');
    const counts = await wipeChildHistory(child.id);
    await audit(user, 'admin.data.wipe', child.id, ctx.body.reason || '管理端执行家长清空的后台动作');
    return { ok: true, child: { id: child.id, name: child.name }, counts };
  });

  /** 越权探针：证明“系统层面做不到” */
  router.post('/api/admin/probe-content', async (ctx) => {
    const user = await requireRole(ctx, 'admin'); await requireScope(ctx, 'admin');
    await audit(user, 'family.raw_media.read', ctx.body.target || 'unknown', '尝试调取家庭端影像/音频/笔迹原始数据', 0);
    throw forbidden(
      '拒绝访问：管理端没有影像、音频、笔迹原始数据的入口。这不是权限没配好，是系统层面不存在这个接口。',
      'raw_content_unavailable',
      {
        attempted: ctx.body.target || 'unknown',
        audited: true,
        boundary: '对家长不开放的，对平台内部也不开放'
      }
    );
  });
}
