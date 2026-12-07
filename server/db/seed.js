/**
 * 演示数据：三年级小雨一家 + 一台已激活设备 + 管理端若干设备。
 * 所有数据都服务于方案里的场景，方便一启动就能走完整条链路。
 */
import { localDate, uid } from '../lib/http.js';

const C = 'CST';
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+08:00`).toISOString();
const shiftDate = (date, days) => {
  const d = new Date(`${date}T00:00:00+08:00`);
  d.setDate(d.getDate() + days);
  return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
};
const J = (v) => JSON.stringify(v);
const now = () => new Date().toISOString();

/** 房间七部件：kind / name / icon / 是否隐私门控部件（cover/mic/led）。 */
export const ROOM_DEVICE_DEFS = [
  { kind: 'lamp', name: '台灯', icon: '💡', is_gate: 0 },
  { kind: 'arm', name: '机械臂', icon: '🦾', is_gate: 0 },
  { kind: 'chair', name: '智能椅子', icon: '🪑', is_gate: 0 },
  { kind: 'desk', name: '升降桌', icon: '📐', is_gate: 0 },
  { kind: 'cover', name: '镜头挡片', icon: '📷', is_gate: 1 },
  { kind: 'mic', name: '麦克风', icon: '🎙️', is_gate: 1 },
  { kind: 'led', name: '采集指示灯', icon: '🔴', is_gate: 1 }
];

export async function seed(run) {
  const today = localDate();
  const yesterday = shiftDate(today, -1);
  const tomorrow = shiftDate(today, 1);
  const stmts = [];
  const ins = (table, row) => {
    const keys = Object.keys(row);
    const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
    stmts.push([sql, keys.map((k) => (row[k] === undefined ? null : row[k]))]);
  };

  /* ------------------------------- 家庭与账号 ------------------------------- */
  ins('families', { id: 'fam_1', name: '陈家', code: 'MC-2031', city: '温州', created_at: now() });
  ins('families', { id: 'fam_2', name: '林家', code: 'MC-2032', city: '杭州', created_at: now() });
  ins('families', { id: 'fam_3', name: '周家', code: 'MC-2033', city: '宁波', created_at: now() });

  ins('users', { id: 'u_child_yu', family_id: 'fam_1', name: '小雨', role: 'child', grade: 3, username: 'xiaoyu', pin: '1234', avatar: '雨', phone: null, created_at: now() });
  ins('users', { id: 'u_child_zhou', family_id: 'fam_1', name: '小舟', role: 'child', grade: 1, username: 'xiaozhou', pin: '1234', avatar: '舟', phone: null, created_at: now() });
  ins('users', { id: 'u_child_nuo', family_id: 'fam_1', name: '陈诺', role: 'child', grade: 6, username: 'xiaonuo', pin: '1234', avatar: '诺', phone: null, created_at: now() });
  ins('users', { id: 'u_mom', family_id: 'fam_1', name: '陈女士', role: 'parent', grade: null, username: 'mama', pin: '1234', avatar: '妈', phone: '138****2031', created_at: now() });
  ins('users', { id: 'u_dad', family_id: 'fam_1', name: '陈先生', role: 'parent', grade: null, username: 'baba', pin: '1234', avatar: '爸', phone: '139****6971', created_at: now() });
  ins('users', { id: 'u_admin', family_id: null, name: '运营·李工', role: 'admin', grade: null, username: 'admin', pin: '1234', avatar: '运', phone: null, created_at: now() });

  ['u_mom', 'u_dad'].forEach((pid) => {
    ['u_child_yu', 'u_child_zhou', 'u_child_nuo'].forEach((cid) => {
      ins('parent_child_links', { id: `pcl_${pid}_${cid}`, family_id: 'fam_1', parent_id: pid, child_id: cid, relation: '家长', is_primary: pid === 'u_mom' && cid === 'u_child_yu' ? 1 : 0, created_at: now() });
    });
  });

  /* --------------------------------- 设备 --------------------------------- */
  ins('devices', { id: 'dev_1', family_id: 'fam_1', sn: 'MC-X1-0001', model: '明窗 X1', status: 'online', active_state: 'active', firmware: '1.4.2', app_version: '1.4.2', bound_child_id: 'u_child_yu', last_seen: now(), activation_code: 'A1B2-C3D4', chip: '国产 NPU / 4GB', note: null, created_at: now() });
  ins('devices', { id: 'dev_2', family_id: 'fam_2', sn: 'MC-X1-0107', model: '明窗 X1', status: 'offline', active_state: 'pending', firmware: '1.4.2', app_version: '—', bound_child_id: null, last_seen: at(today, '09:12'), activation_code: 'K9M2-Q7X1', chip: '国产 NPU / 4GB', note: null, created_at: now() });
  ins('devices', { id: 'dev_3', family_id: 'fam_2', sn: 'MC-X1-0042', model: '明窗 X1', status: 'online', active_state: 'active', firmware: '1.5.0-gray', app_version: '1.5.0', bound_child_id: null, last_seen: now(), activation_code: 'P3L8-V2N6', chip: '国产 NPU / 4GB', note: '灰度批次 A', created_at: now() });
  ins('devices', { id: 'dev_4', family_id: 'fam_3', sn: 'MC-X1-0088', model: '明窗 X1', status: 'offline', active_state: 'active', firmware: '1.4.2', app_version: '1.4.2', bound_child_id: null, last_seen: at(yesterday, '21:40'), activation_code: 'R5T1-Y8U3', chip: '国产 NPU / 4GB', note: null, created_at: now() });
  ins('devices', { id: 'dev_5', family_id: 'fam_3', sn: 'MC-X1-0091', model: '明窗 X1 学习版', status: 'online', active_state: 'pending', firmware: '1.4.2', app_version: '—', bound_child_id: null, last_seen: at(today, '11:05'), activation_code: 'Z2X4-C6V8', chip: '国产 NPU / 4GB', note: null, created_at: now() });

  /* ------------------------------ 房间七部件 ------------------------------ */
  ['u_child_yu', 'u_child_zhou', 'u_child_nuo'].forEach((cid) => {
    ROOM_DEVICE_DEFS.forEach((def) => {
      ins('room_devices', {
        id: `rd_${cid}_${def.kind}`, child_id: cid, family_id: 'fam_1',
        kind: def.kind, name: def.name, icon: def.icon, is_on: 0,
        is_gate: def.is_gate, updated_at: now()
      });
    });
  });

  /* ------------------------------ 监护人单独同意 ----------------------------- */
  ['u_child_yu', 'u_child_zhou', 'u_child_nuo'].forEach((cid, i) => {
    ins('consents', {
      id: `consent_${i}`, family_id: 'fam_1', child_id: cid, guardian_id: 'u_mom',
      kind: 'minor_data_separate_consent', version: 'v2026-11',
      agreed_at: at(shiftDate(today, -30), '20:10'), channel: '家长端·单独同意页'
    });
  });

  /* -------------------------------- 教材与知识点 ------------------------------- */
  ins('textbooks', { id: 'tb_1', subject: '语文', edition: '人教版', grade: 3, term: '上册' });
  ins('textbooks', { id: 'tb_2', subject: '数学', edition: '人教版', grade: 3, term: '上册' });
  ins('textbooks', { id: 'tb_3', subject: '英语', edition: '浙教版', grade: 3, term: '上册' });

  const kps = [
    ['kp_m_g3_0', '数学', 3, 'M3-04', '一百以内加减法', null, 1, '相同数位对齐，从个位算起', '本单元的总纲，往下分进位加与退位减'],
    ['kp_m_g3_1', '数学', 3, 'M3-04-2', '两位数退位减法', 'kp_m_g3_0', 2, '个位不够减，就从十位借一当十', '错得最多的一类：借位后十位忘记减一'],
    ['kp_m_g3_2', '数学', 3, 'M3-05', '三位数乘一位数', 'kp_m_g3_0', 2, '从个位乘起，哪一位满几十就向前一位进几', '进位处理是主要卡点'],
    ['kp_m_g3_3', '数学', 3, 'M3-07', '长方形周长', 'kp_m_g3_0', 2, '长方形的周长等于长加宽的和乘二', '常与面积混淆'],
    ['kp_c_g3_1', '语文', 3, 'C3-02', '词语书写与间架结构', null, 2, '左右结构的字，注意左窄右宽', '关注字的重心与部件比例'],
    ['kp_c_g3_2', '语文', 3, 'C3-06', '课文朗读', null, 2, '读准字音，读出句子的停顿', '朗读流畅度与停顿'],
    ['kp_c_g3_3', '语文', 3, 'C3-09', '概括段意', null, 2, '先找中心句，再用自己的话缩成一句', '三年级阅读理解的主要难点'],
    ['kp_e_g3_1', '英语', 3, 'E3-U3', '单词拼读（Unit 3）', null, 2, '先拼元音，再带辅音', '长短音容易混'],
    ['kp_e_g3_2', '英语', 3, 'E3-U3-R', '课文朗读（Unit 3）', null, 2, '跟读三遍，注意升降调', '跟读遍数不够'],
    ['kp_m_g1_1', '数学', 1, 'M1-03', '十以内加减法', null, 1, '数一数，再算一算', '借助手指或小棒'],
    ['kp_c_g1_1', '语文', 1, 'C1-02', '拼音与生字', null, 1, '先读准声调，再写笔顺', '笔顺与田字格占位']
  ];
  for (const [id, subject, grade, code, name, parent, level, hint, desc] of kps) {
    ins('knowledge_points', { id, subject, grade, code, name, parent_id: parent, level, hint_line: hint, description: desc });
  }

  const questions = [
    ['q_1', 'kp_m_g3_1', 'original', '小明有 52 张卡片，送给同学 27 张，还剩多少张？', '25 张', ['先看个位：2 减 7，不够减', '向十位借 1 当 10，12 减 7 等于 5', '十位借走 1 后剩 4，4 减 2 等于 2', '所以是 25 张'], 2, '人教版三上 练习十二'],
    ['q_2', 'kp_m_g3_1', 'variant', '书架上有 63 本书，借走 28 本，还剩多少本？', '35 本', ['个位 3 减 8 不够', '借 1 当 10，13 减 8 等于 5', '十位 6 借走 1 剩 5，5 减 2 等于 3', '所以是 35 本'], 2, '同知识点变式'],
    ['q_3', 'kp_m_g3_1', 'variant', '妈妈买了 41 个鸡蛋，用了 16 个，还剩多少个？', '25 个', ['个位 1 减 6 不够', '借 1 当 10，11 减 6 等于 5', '十位 4 借走 1 剩 3，3 减 1 等于 2', '所以是 25 个'], 2, '同知识点变式'],
    ['q_4', 'kp_m_g3_1', 'extra', '74 - 38 = ?', '36', ['个位 4 减 8 不够', '借 1 当 10，14 减 8 等于 6', '十位 7 借走 1 剩 6，6 减 3 等于 3', '所以是 36'], 2, '错题重做'],
    ['q_5', 'kp_m_g3_3', 'original', '一个长方形长 8 厘米，宽 5 厘米，周长是多少？', '26 厘米', ['周长是四条边的和', '长加宽等于 13', '再乘 2 等于 26', '所以是 26 厘米'], 3, '人教版三上 第七单元'],
    ['q_6', 'kp_m_g1_1', 'original', '3 + 4 = ?', '7', ['先数 3 个', '再数 4 个', '合起来是 7'], 1, '人教版一上']
  ];
  for (const [id, kp, kind, stem, answer, steps, diff, source] of questions) {
    ins('questions', { id, kp_id: kp, kind, stem, answer, steps: J(steps), difficulty: diff, source });
  }

  /* --------------------------------- 今日任务 -------------------------------- */
  const t = (o) => ins('tasks', o);
  t({ id: 'task_1', family_id: 'fam_1', child_id: 'u_child_yu', date: today, subject: '语文', title: '抄写词语两页', kp_ids: J(['kp_c_g3_1']), est_minutes: 8, source: 'parent_photo', status: 'done', order_index: 0, split_of: null, segments: null, planned_by: 'parent', note: null, done_at: at(today, '17:44'), created_at: at(today, '17:20') });
  t({ id: 'task_2', family_id: 'fam_1', child_id: 'u_child_yu', date: today, subject: '数学', title: '口算一页（退位减法）', kp_ids: J(['kp_m_g3_1']), est_minutes: 12, source: 'parent_text', status: 'doing', order_index: 1, split_of: null, segments: null, planned_by: 'parent', note: null, done_at: null, created_at: at(today, '17:20') });
  t({ id: 'task_3', family_id: 'fam_1', child_id: 'u_child_yu', date: today, subject: '英语', title: '读课文三遍', kp_ids: J(['kp_e_g3_2']), est_minutes: 10, source: 'parent_text', status: 'todo', order_index: 2, split_of: null, segments: null, planned_by: 'parent', note: null, done_at: null, created_at: at(today, '17:20') });
  t({ id: 'task_4', family_id: 'fam_1', child_id: 'u_child_yu', date: today, subject: '数学', title: '练习册第 12 页', kp_ids: J(['kp_m_g3_1']), est_minutes: 15, source: 'parent_photo', status: 'todo', order_index: 3, split_of: null, segments: null, planned_by: 'parent', note: null, done_at: null, created_at: at(today, '17:20') });

  t({ id: 'task_n1', family_id: 'fam_1', child_id: 'u_child_nuo', date: today, subject: '数学', title: '练习册两页（分数应用）', kp_ids: J(['kp_m_g3_3']), est_minutes: 25, source: 'parent_text', status: 'todo', order_index: 0, split_of: null, segments: null, planned_by: 'child', note: null, done_at: null, created_at: at(today, '18:05') });
  t({ id: 'task_n2', family_id: 'fam_1', child_id: 'u_child_nuo', date: today, subject: '语文', title: '作文一篇：我的周末', kp_ids: J(['kp_c_g3_3']), est_minutes: 30, source: 'parent_text', status: 'todo', order_index: 1, split_of: null, segments: null, planned_by: 'child', note: null, done_at: null, created_at: at(today, '18:05') });


  t({ id: 'task_z1', family_id: 'fam_1', child_id: 'u_child_zhou', date: today, subject: '语文', title: '写三行生字', kp_ids: J(['kp_c_g1_1']), est_minutes: 8, source: 'parent_template', status: 'todo', order_index: 0, split_of: null, segments: null, planned_by: 'parent', note: null, done_at: null, created_at: at(today, '16:40') });
  t({ id: 'task_z2', family_id: 'fam_1', child_id: 'u_child_zhou', date: today, subject: '数学', title: '口算十题', kp_ids: J(['kp_m_g1_1']), est_minutes: 8, source: 'parent_template', status: 'todo', order_index: 1, split_of: null, segments: null, planned_by: 'parent', note: null, done_at: null, created_at: at(today, '16:40') });

  /* -------------------------------- 日计划与额度 ------------------------------- */
  ins('daily_plans', { id: 'plan_1', child_id: 'u_child_yu', date: today, authority: 'child_orders_parent_adds', free_ratio: 0.2, total_minutes: 45, deadline: '20:30', sleep_at: '21:30', order_json: J(['task_1', 'task_2', 'task_3', 'task_4']), updated_at: at(today, '17:52') });
  ins('daily_plans', { id: 'plan_2', child_id: 'u_child_zhou', date: today, authority: 'parent_decides_child_orders', free_ratio: 0.2, total_minutes: 16, deadline: '19:30', sleep_at: '21:00', order_json: J(['task_z1', 'task_z2']), updated_at: at(today, '16:40') });
  ins('quotas', { id: 'quota_1', child_id: 'u_child_yu', date: today, negotiate_limit: 3, negotiated_used: 1 });
  ins('daily_plans', { id: 'plan_3', child_id: 'u_child_nuo', date: today, authority: 'child_full', free_ratio: 0.2, total_minutes: 55, deadline: '21:00', sleep_at: '22:00', order_json: J(['task_n1', 'task_n2']), updated_at: at(today, '18:10') });
  ins('quotas', { id: 'quota_3', child_id: 'u_child_nuo', date: today, negotiate_limit: 3, negotiated_used: 0 });
  ins('quotas', { id: 'quota_2', child_id: 'u_child_zhou', date: today, negotiate_limit: 2, negotiated_used: 0 });

  /* --------------------------------- 一条待处理异议 -------------------------------- */
  ins('objections', {
    id: 'obj_1', task_id: 'task_4', child_id: 'u_child_yu', reason: 'too_much',
    note: '今天数学已经写一页了', status: 'pending', parent_reply: null, reply_note: null,
    date: today, created_at: at(today, '19:35'), resolved_at: null
  });

  /* -------------------------------- 专注与坐姿 ------------------------------- */
  ins('focus_sessions', {
    id: 'fs_1', child_id: 'u_child_yu', task_id: 'task_1', date: today,
    started_at: at(today, '17:32'), ended_at: at(today, '17:44'), planned_minutes: 8,
    focused_minutes: 11.5, state: 'done', coins: 0, pauses: 0,
    distraction_events: J([{ ts: at(today, '17:38'), tier: 'light', action: '任务卡记一笔' }]), rest_invites: 0
  });
  ins('focus_sessions', {
    id: 'fs_2', child_id: 'u_child_yu', task_id: 'task_2', date: today,
    started_at: at(today, '19:00'), ended_at: at(today, '19:18'), planned_minutes: 12,
    focused_minutes: 17, state: 'done', coins: 0, pauses: 1,
    distraction_events: J([
      { ts: at(today, '19:06'), tier: 'light', action: '只记一笔，不打断' },
      { ts: at(today, '19:13'), tier: 'medium', action: '屏幕进度条闪一下' },
      { ts: at(today, '19:16'), tier: 'heavy', action: '小满给两个选项：歇三分钟 / 陪写完这一行' }
    ]), rest_invites: 1
  });

  const postureRows = [];
  const FAIL_PATTERNS = [['eye'], ['head'], ['back'], ['eye', 'head'], ['chest', 'feet'], ['eye', 'back']];
  const pushSample = (sid, hhmm, ok, idx = 0) => {
    const bad = ok ? [] : FAIL_PATTERNS[idx % FAIL_PATTERNS.length];
    postureRows.push([
      uid('ps_'), sid, 'u_child_yu', at(today, hhmm),
      bad.includes('eye') ? 26 : 34,
      bad.includes('chest') ? 4 : 7,
      bad.includes('head') ? 26 : 12,
      bad.includes('shoulder') ? 6 : 2,
      bad.includes('feet') ? 0 : 1,
      bad.includes('back') ? 12 : 3,
      bad.includes('eye') ? 260 : 420,
      ok ? 0 : 1, 'study'
    ]);
  };
  const okFlags = [1, 1, 1, 0, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 0];
  okFlags.forEach((ok, i) => {
    const mm = String(32 + Math.floor(i * 0.4)).padStart(2, '0');
    pushSample('fs_1', `17:${mm}`, !!ok, i);
  });
  const okFlags2 = [1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  okFlags2.forEach((ok, i) => {
    const mm = String(1 + Math.floor(i * 0.45)).padStart(2, '0');
    pushSample('fs_2', `19:${mm}`, !!ok, i + 3);
  });
  for (const r of postureRows) {
    stmts.push([`INSERT INTO posture_samples (id,session_id,child_id,ts,eye_cm,chest_cm,head_deg,shoulder_deg,feet,back_deg,lux,remind_level,zone) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, r]);
  }

  /* --------------------------------- 三区时间轴 -------------------------------- */
  const seg = (zone, s, e, source = 'inferred', care = 0) => ins('zone_segments', {
    id: uid('seg_'), child_id: 'u_child_yu', date: today, zone,
    start_at: at(today, s), end_at: e ? at(today, e) : null,
    source, content_visible: zone === 'study' ? 1 : 0, care_flag: care
  });
  seg('study', '17:30', '18:05');
  seg('life', '18:05', '18:15');
  seg('study', '18:15', '18:48');
  seg('private', '18:48', '19:00', 'privacy_key');
  seg('study', '19:00', '19:22');
  seg('life', '19:22', '19:40');
  seg('private', '19:40', '19:52', 'privacy_key');
  seg('study', '19:52', '20:04');
  seg('life', '20:04', '21:50');
  seg('study', '21:50', null, 'inferred');

  ins('privacy_events', { id: uid('pv_'), child_id: 'u_child_yu', ts: at(today, '18:48'), kind: 'privacy_key', duration_sec: 720 });
  ins('privacy_events', { id: uid('pv_'), child_id: 'u_child_yu', ts: at(today, '19:40'), kind: 'privacy_key', duration_sec: 240 });

  /* --------------------------------- 小满对话 -------------------------------- */
  const chats = [
    ['child', '小满，我今天不想写数学。', 'reluctant', null, null, null, 'ok', '19:32'],
    ['xiaoman', '好，那我们先把语文写完。数学我帮你记在最后，到八点之前还有二十分钟，够不够？', 'reluctant', 'T_RELUCTANT_MID', null, null, 'ok', '19:32'],
    ['child', '……够。', 'short', null, null, null, 'ok', '19:33'],
    ['child', '你是真的吗？', 'check_human', null, null, null, 'ok', '19:34'],
    ['xiaoman', '我是一个会说话的程序，但我记得你昨天写完了三页。', 'check_human', 'T_HUMAN_MID', null, null, 'ok', '19:34']
  ];
  const checkJson = J([
    { key: 'observe_first', pass: true }, { key: 'offer_choice', pass: true },
    { key: 'plain_words', pass: true }, { key: 'admit_difficulty', pass: true },
    { key: 'thing_not_person', pass: true }
  ]);
  chats.forEach(([role, text, intent, tpl, checks, emotion, safety, hhmm]) => {
    ins('chat_messages', {
      id: uid('cm_'), child_id: 'u_child_yu', ts: at(today, hhmm), role, text,
      intent, template_id: tpl, checks: role === 'xiaoman' ? checkJson : null,
      emotion, safety
    });
  });

  /* ---------------------------------- 错题 ---------------------------------- */
  const errs = [
    ['err_1', 'q_1', 'kp_m_g3_1', '个位借位后，十位忘记减一', at(shiftDate(today, -1), '18:20'), 1, 1],
    ['err_2', 'q_4', 'kp_m_g3_1', '借位后十位算了两次', at(shiftDate(today, -2), '19:05'), 1, 0],
    ['err_3', 'q_4', 'kp_m_g3_1', '个位 14-8 算成 5', at(shiftDate(today, -3), '18:41'), 0, null],
    ['err_4', 'q_5', 'kp_m_g3_3', '周长和面积公式混了', at(shiftDate(today, -2), '19:30'), 0, null]
  ];
  errs.forEach(([id, q, kp, step, ts, done, correct]) => {
    ins('error_records', { id, child_id: 'u_child_yu', task_id: 'task_2', question_id: q, kp_id: kp, wrong_step: step, ts, redo_done: done, redo_correct: correct });
  });

  /* --------------------------------- 专注币 ---------------------------------- */
  let bal = 0;
  [['专注满二十五分钟', 1, '18:00'], ['完成语文抄词', 1, '17:44'], ['连续三天自己排计划', 2, '19:00']].forEach(([reason, d, hhmm]) => {
    bal += d;
    ins('coin_ledger', { id: uid('cl_'), child_id: 'u_child_yu', delta: d, reason, balance_after: bal, ts: at(today, hhmm) });
  });
  ins('coin_issuances', {
    id: uid('ci_'), child_id: 'u_child_yu', session_id: null, date: today,
    formula_version: 'demo-seed-balance', reason: '初始演示余额：按 coin-v2 分项预设', focused_minutes: 28.5, pauses: 1,
    heavy_distractions: 1, posture_samples: 50, posture_rate: 84, completed: 1,
    base_coins: 0, duration_bonus: 0, continuity_bonus: 0, posture_bonus: 2,
    completion_bonus: 1, plan_bonus: 1, delta: 4, balance_after: bal,
    breakdown: J({ formulaVersion: 'demo-seed-balance', note: '初始演示余额，按 coin-v2 分项口径预设', focusedMinutes: 28.5 }),
    ts: at(today, '19:00')
  });

  /* --------------------------------- 报表缓存 -------------------------------- */
  ins('daily_reports', {
    id: 'dr_y', child_id: 'u_child_yu', date: yesterday,
    payload: J({
      summary: '昨天专注学习 58 分钟，自由时间 35 分钟，私人时间 20 分钟。',
      four: [
        { key: 'done', label: '今天完成了多少', value: '3 / 4 项' },
        { key: 'posture', label: '坐姿达标多少', value: '71%' },
        { key: 'focus', label: '专注了多久', value: '58 分钟' }
      ],
      sentences: [
        '她自己把语文提前做完了，比昨天早三分钟。',
        '口算错了两次，都是退位，建议睡前让她讲讲借位是怎么回事。',
        '今晚可以问她：今天哪一题是你自己啃出来的？'
      ]
    }),
    created_at: at(yesterday, '20:30')
  });

  /* --------------------------------- 时间规则 -------------------------------- */
  ins('time_rules', { id: 'tr_1', family_id: 'fam_1', child_id: 'u_child_yu', weekdays: '周一至周五', start_time: '17:00', end_time: '20:30', max_single_minutes: 25, break_minutes: 10, sleep_at: '21:30', enabled: 1, updated_at: at(today, '17:10') });
  ins('time_rules', { id: 'tr_3', family_id: 'fam_1', child_id: 'u_child_nuo', weekdays: '周一至周五', start_time: '18:30', end_time: '21:00', max_single_minutes: 35, break_minutes: 10, sleep_at: '22:00', enabled: 1, updated_at: at(today, '18:10') });
  ins('time_rules', { id: 'tr_2', family_id: 'fam_1', child_id: 'u_child_zhou', weekdays: '周一至周五', start_time: '17:30', end_time: '19:30', max_single_minutes: 10, break_minutes: 10, sleep_at: '21:00', enabled: 1, updated_at: at(today, '16:20') });

  /* ------------------------------- 工单/版本/告警 ------------------------------- */
  ins('tickets', { id: 'tk_1', family_id: 'fam_3', device_id: 'dev_4', title: '设备连续两天离线', body: '家长反馈晚上开机后指示灯不亮，已指导检查电源。', status: 'processing', priority: 'high', assignee: '李工', created_at: at(yesterday, '09:20'), updated_at: at(today, '10:02') });
  ins('tickets', { id: 'tk_2', family_id: 'fam_2', device_id: 'dev_2', title: '激活码无法识别', body: '家长上传凭证后提示激活码无效，待人工核对 SN。', status: 'open', priority: 'normal', assignee: null, created_at: at(today, '08:50'), updated_at: at(today, '08:50') });
  ins('tickets', { id: 'tk_3', family_id: 'fam_2', device_id: 'dev_3', title: '电子纸副屏有残影', body: '灰度 1.5.0 后出现残影，已远程回滚刷新策略。', status: 'resolved', priority: 'normal', assignee: '王工', created_at: at(shiftDate(today, -4), '15:10'), updated_at: at(shiftDate(today, -3), '11:30') });

  ins('alerts', { id: 'al_1', device_id: 'dev_4', level: 'critical', code: 'DEVICE_OFFLINE_48H', message: '设备离线超过 48 小时', ts: at(today, '07:55'), ack: 0 });
  ins('alerts', { id: 'al_2', device_id: 'dev_3', level: 'warn', code: 'EPAPER_TEMP', message: '副屏温度偏高，已自动降低刷新频率', ts: at(today, '12:20'), ack: 0 });
  ins('alerts', { id: 'al_3', device_id: 'dev_2', level: 'info', code: 'ACTIVATION_PENDING', message: '激活申请待审核超过 24 小时', ts: at(today, '09:13'), ack: 0 });

  ins('audit_logs', { id: uid('au_'), actor_id: 'u_admin', actor_name: '运营·李工', role: 'admin', action: 'device.activate.approve', target: 'dev_1', allowed: 1, detail: '核对购买凭证与 SN', ip: '10.2.0.31', ts: at(shiftDate(today, -30), '10:20') });
  ins('audit_logs', { id: uid('au_'), actor_id: 'u_admin', actor_name: '运营·李工', role: 'admin', action: 'family.raw_media.read', target: 'dev_1', allowed: 0, detail: '系统层面拒绝：管理端无影像/音频/笔迹原始数据入口', ip: '10.2.0.31', ts: at(shiftDate(today, -7), '15:04') });

  /* ------------------------------- 设备实时状态 ------------------------------- */
  ins('signal_log', {
    id: uid('sg_'), device_id: 'dev_1', child_id: 'u_child_yu', ts: now(), zone: 'study',
    payload: J({ position: true, posture: 'upright', ink: true, screen: 'study', sound: 'environment', plan: true }),
    decision: '当前在计划时间段内，笔迹连续，维持学习区'
  });

  /* --------------------------- 订阅 / 消息 / 书房 / 合规 --------------------------- */
  ins('subscriptions', { id: 'sub_1', family_id: 'fam_1', plan: 'monthly', price: 39, status: 'active', started_at: at(shiftDate(today, -12), '10:00'), expires_at: at(shiftDate(today, 18), '10:00'), auto_renew: 1, created_at: at(shiftDate(today, -12), '10:00') });
  ins('orders', { id: 'ord_1', family_id: 'fam_1', kind: 'hardware', item: '明窗 X1 学习版', amount: 899, status: 'paid', created_at: at(shiftDate(today, -30), '10:00') });
  ins('orders', { id: 'ord_2', family_id: 'fam_1', kind: 'subscription', item: '39 元/月订阅', amount: 39, status: 'paid', created_at: at(shiftDate(today, -12), '10:00') });
  ins('notifications', { id: 'nt_1', family_id: 'fam_1', child_id: 'u_child_yu', audience: 'parent', kind: 'task.completed', title: '一项作业完成了', body: '语文抄写已经完成，今晚可以先聊这一件。', level: 'good', payload: J({ taskId: 'task_1' }), read: 0, created_at: at(today, '17:44') });
  ins('notifications', { id: 'nt_2', family_id: 'fam_1', child_id: 'u_child_yu', audience: 'parent', kind: 'objection.pending', title: '孩子想商量一件事', body: '数学口算想换顺序，等你回一句。', level: 'warn', payload: J({ objectionId: 'obj_1' }), read: 0, created_at: at(today, '18:02') });
  ins('notifications', { id: 'nt_3', family_id: 'fam_1', child_id: 'u_child_yu', audience: 'child', kind: 'report.ready', title: '这一周的小结来了', body: '小满把这一周的好事放在报告里了。', level: 'info', payload: null, read: 0, created_at: at(today, '19:30') });
  [
    ['ri_1', 'lamp', '小台灯', 22, 18, 1, 1, 2],
    ['ri_2', 'plant', '绿植', 78, 20, 1, 1, 2],
    ['ri_3', 'desk', '书桌', 50, 55, 1, 1, 0],
    ['ri_4', 'shelf', '书架', 85, 58, 0, 0, 3],
    ['ri_5', 'rug', '地毯', 50, 82, 0, 0, 3]
  ].forEach(([id, kind, label, x, y, unlocked, placed, cost]) => {
    ins('room_items', { id, child_id: 'u_child_yu', kind, label, pos: J({ x, y }), unlocked, placed, cost, created_at: now() });
  });
  ins('content_allowlist', { id: 'alw_1', kp_id: 'kp_m_g3_1', answer: '25 张', source: '人教版三上 练习十二', status: 'approved', created_at: now() });
  ins('compliance_filings', { id: 'cf_1', kind: 'children_data_rule', title: '儿童个人信息处理规则', reference: 'PIPL-31', status: 'filed', note: '监护人单独同意已留档', filed_at: at(shiftDate(today, -28), '10:00') });
  ins('compliance_filings', { id: 'cf_2', kind: 'guardian_consent', title: '监护人单独同意模板 v2026-11', reference: 'CONSENT-2026-11', status: 'filed', note: '家长端与管理端均留痕', filed_at: at(shiftDate(today, -28), '10:01') });
  ins('compliance_filings', { id: 'cf_3', kind: 'app_filing', title: '教育类应用备案材料', reference: '待提交', status: 'pending', note: '演示环境不提交真实备案', filed_at: null });
  ins('ticket_replies', { id: 'trp_1', ticket_id: 'tk_1', author: '李工', role: 'admin', body: '已联系家长检查电源，若仍离线安排换机。', created_at: at(today, '10:02') });
  ins('config_overrides', { id: 'cfg_1', scope: 'negotiation', key: 'dailyQuota', value: '3', updated_by: 'u_admin', updated_at: at(shiftDate(today, -6), '10:00') });

  for (const [sql, args] of stmts) await run(sql, ...args);
}
