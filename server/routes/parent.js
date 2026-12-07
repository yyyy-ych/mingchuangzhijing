import { all, get, run } from '../db/index.js';
import { NEGOTIATION_POLICY, bandOf as bandByGrade } from '../config/domain.js';
import { badRequest, localDate, notFound, nowIso, uid } from '../lib/http.js';
import { childrenOfParent, requireRole, resolveChild } from '../lib/auth.js';
import { dailyReport, tasksOf, weeklyReport } from '../engines/reports.js';
import { applyReply, freeQuota, splitSegments } from '../engines/negotiation.js';
import { parseHomework } from '../engines/homework.js';
import { OBJECTION_REASONS } from '../config/domain.js';
import { templateCatalog } from '../engines/tone.js';
import { TONE_RULES } from '../config/domain.js';
import { emitLink } from '../engines/compliance.js';
import { gradeHomework as llmGrade, llmStatus } from '../engines/llm.js';
import { homeworkProgress } from '../engines/progress.js';
import { notify, notificationsOf, markNotificationRead } from '../engines/notifications.js';
import { wipeChildHistory } from '../engines/wipe.js';
import { zoneTotals } from '../engines/zone.js';

const bandOf = (child) => bandByGrade(child.grade);
const audit = async (user, action, target, detail, allowed = 1) => run(
  `INSERT INTO audit_logs (id, actor_id, actor_name, role, action, target, allowed, detail, ip, ts)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  uid('au_'), user.id, user.name, user.role, action, target, allowed, detail, '127.0.0.1', new Date().toISOString()
);

async function correctionsOf(childId, limit = 20) {
  return (await all(
    `SELECT c.*, t.title AS task_title FROM homework_corrections c
      LEFT JOIN tasks t ON t.id = c.task_id
      WHERE c.child_id = ? ORDER BY c.ts DESC LIMIT ?`, childId, limit
  )).map((c) => ({
    id: c.id, taskId: c.task_id, taskTitle: c.task_title || '作业',
    source: c.source, summary: c.summary, items: JSON.parse(c.items || '[]'),
    model: c.model, ts: c.ts
  }));
}

async function linkedChildrenOf(parentId, date = localDate()) {
  const kids = await childrenOfParent(parentId);
  const out = [];
  for (const c of kids) {
    out.push({
      id: c.id, name: c.name, grade: c.grade, avatar: c.avatar,
      task_count: Number((await get('SELECT COUNT(*) AS n FROM tasks WHERE child_id = ? AND date = ?', c.id, date))?.n || 0),
      band: bandOf(c).label
    });
  }
  return out.sort((a, b) => b.task_count - a.task_count || a.grade - b.grade);
}

export function registerParent(router) {
  router.get('/api/parent/children', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const date = localDate();
    return { children: await linkedChildrenOf(user.id, date) };
  });

  /* -------------------------------- 消息中心 -------------------------------- */
  router.get('/api/parent/notifications', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const children = (await childrenOfParent(user.id)).map((c) => c.id);
    return {
      notifications: await notificationsOf('parent', children, 40),
      note: '只推任务完成、异议待回、情绪关怀和报告到达，不推私人区内容。'
    };
  });

  router.post('/api/parent/notifications/:id/read', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const children = (await childrenOfParent(user.id)).map((c) => c.id);
    const row = await get('SELECT * FROM notifications WHERE id = ?', ctx.params.id);
    if (!row || !children.includes(row.child_id)) throw notFound('没有这条消息');
    await audit(user, 'parent.notification.read', row.id, row.kind);
    return { ok: true, notification: await markNotificationRead(row.id, 'parent') };
  });

  router.get('/api/parent/overview', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const child = await resolveChild(ctx, ctx.query);
    await audit(user, 'parent.view', child.id, '打开家长端今日概览');
    const report = await dailyReport(child.id, ctx.query.date || localDate());
    const rules = await all('SELECT * FROM time_rules WHERE family_id = ? AND child_id = ?', user.family_id, child.id);
    const devices = await all('SELECT * FROM devices WHERE family_id = ?', user.family_id);
    const plan = await get('SELECT * FROM daily_plans WHERE child_id = ? AND date = ?', child.id, ctx.query.date || localDate());
    const band = bandOf(child);
    return {
      ...report,
      free: plan ? freeQuota(Number(plan.total_minutes), Number(plan.free_ratio || 0.2)) : null,
      plan: plan ? { ...plan, order: JSON.parse(plan.order_json || '[]') } : null,
      bandRule: {
        planAuthorityLabel: band.planAuthorityLabel,
        parentDepth: band.parentDepthLabel,
        sentenceMaxChars: band.sentenceMaxChars
      },
      rules,
      devices,
      corrections: await correctionsOf(child.id, 6),
      homeworkLive: await homeworkProgress(child.id, ctx.query.date || localDate()),
      notifications: await notificationsOf('parent', [child.id], 8),
      unread: Number((await get("SELECT COUNT(*) AS n FROM notifications WHERE audience = 'parent' AND child_id = ? AND read = 0", child.id))?.n || 0),
      children: await linkedChildrenOf(user.id, ctx.query.date || localDate())
    };
  });

  router.get('/api/parent/weekly', async (ctx) => {
    await requireRole(ctx, 'parent');
    const child = await resolveChild(ctx, ctx.query);
    return weeklyReport(child.id);
  });

  /* --------------------------------- 协商 ---------------------------------- */
  router.get('/api/parent/objections', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const child = await resolveChild(ctx, ctx.query);
    const rows = await all(
      `SELECT o.*, t.title, t.subject, t.est_minutes, t.order_index
         FROM objections o JOIN tasks t ON t.id = o.task_id
        WHERE o.child_id = ? ORDER BY o.created_at DESC LIMIT 30`, child.id
    );
    const q = await get('SELECT * FROM quotas WHERE child_id = ? AND date = ?', child.id, localDate());
    return {
      child: { id: child.id, name: child.name },
      objections: rows.map((o) => ({
        ...o,
        reasonLabel: OBJECTION_REASONS[o.reason]?.label || o.reason,
        neutral: o.parent_reply === 'pending' || o.status === 'pending' ? o.parent_reply : o.parent_reply,
        wording: o.status === 'pending' ? o.parent_reply : o.parent_reply,
        canReply: o.status === 'pending'
      })),
      quota: q ? { used: q.negotiated_used, limit: q.negotiate_limit } : null,
      actions: [
        { key: 'approve', label: '同意调整', detail: '顺序后移，或拆分为两段，总量不变' },
        { key: 'keep', label: '维持原样', detail: '孩子端将收到解释与折中方案' },
        { key: 'compromise', label: '折中', detail: '拆成两段，中间允许一次休息' }
      ],
      note: '系统不当裁判。合并不覆盖：家长的条目进任务池，孩子的排序定执行顺序。'
    };
  });

  router.post('/api/parent/objections/:id/reply', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const obj = await get('SELECT * FROM objections WHERE id = ?', ctx.params.id);
    if (!obj) throw notFound('没有这条异议');
    const task = await get('SELECT * FROM tasks WHERE id = ?', obj.task_id);
    const child = await get('SELECT * FROM users WHERE id = ?', obj.child_id);
    if (child.family_id !== user.family_id) throw badRequest('只能处理自己家的孩子');
    if (obj.status !== 'pending') throw badRequest('这条已经回复过了');
    const action = ctx.body.action;
    if (!['approve', 'keep', 'compromise'].includes(action)) throw badRequest('只能选同意调、维持原样、折中三种之一');
    const band = bandOf(child);
    const result = applyReply({ action, task, reason: obj.reason, band, childName: child.name });

    if (result.effect.type === 'move_to_end') {
      const maxOrder = Number((await get('SELECT MAX(order_index) AS m FROM tasks WHERE child_id = ? AND date = ?', child.id, obj.date))?.m || 0);
      await run('UPDATE tasks SET order_index = ? WHERE id = ?', maxOrder + 1, task.id);
    }
    if (result.effect.segments) {
      await run('UPDATE tasks SET segments = ? WHERE id = ?', JSON.stringify(result.effect.segments), task.id);
    }
    await run('UPDATE objections SET status = ?, parent_reply = ?, child_reply = ?, reply_note = ?, resolved_at = ? WHERE id = ?',
      result.status, action, result.childText, ctx.body.note || null, new Date().toISOString(), obj.id);
    await audit(user, 'parent.objection.reply', obj.id, `${action} / ${task.title}`);
    await emitLink({
      linkId: 'L03', from: 'E1', to: 'E3→E0', event: 'objection.reply',
      payload: { objectionId: obj.id, action, status: result.status, taskId: task.id },
      idempotencyKey: `obj_reply_${obj.id}`
    });
    await notify({
      familyId: child.family_id, childId: child.id, audience: 'child',
      kind: 'objection.replied', title: '协商结果回复', body: result.childText,
      level: 'info', payload: { objectionId: obj.id }, emit: false
    });

    return {
      ok: true,
      status: result.status,
      childText: result.childText,
      parentText: result.parentText,
      tone: result.tone || null,
      objection: await get('SELECT * FROM objections WHERE id = ?', obj.id),
      tasks: await tasksOf(child.id, obj.date)
    };
  });

  /* --------------------------------- 录作业 --------------------------------- */
  router.post('/api/parent/homework/parse', async (ctx) => {
    await requireRole(ctx, 'parent');
    const child = await resolveChild(ctx, ctx.body);
    const text = ctx.body.text || '';
    const mode = ['photo', 'voice', 'template'].includes(ctx.body.mode) ? ctx.body.mode : 'text';
    const source = { photo: 'parent_photo', voice: 'parent_voice', template: 'parent_template', text: 'parent_text' }[mode];
    return parseHomework(text, { childId: child.id, source, mode });
  });

  router.get('/api/parent/homework/live', async (ctx) => {
    await requireRole(ctx, 'parent');
    const child = await resolveChild(ctx, ctx.query);
    return homeworkProgress(child.id, ctx.query.date || localDate());
  });

  router.get('/api/parent/homework/corrections', async (ctx) => {
    await requireRole(ctx, 'parent');
    const child = await resolveChild(ctx, ctx.query);
    return { corrections: await correctionsOf(child.id), llm: llmStatus() };
  });

  router.post('/api/parent/homework/correct', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const child = await resolveChild(ctx, ctx.body);
    const text = String(ctx.body.text || '').trim();
    if (!text) throw badRequest('先把孩子的作答文字放进来');
    const taskId = ctx.body.task_id || null;
    const task = taskId ? await get('SELECT * FROM tasks WHERE id = ? AND child_id = ?', taskId, child.id) : null;
    const source = ['text', 'voice', 'photo'].includes(ctx.body.source) ? ctx.body.source : 'text';
    const band = bandOf(child);
    const out = await llmGrade({ text, band, taskTitle: task?.title || '' });

    let items;
    let summary;
    let usedModel = false;
    if (out.ok) {
      items = out.items;
      summary = out.summary;
      usedModel = true;
    } else {
      items = text.split(/[\n；;]+/).map((line) => line.trim()).filter(Boolean).slice(0, 20).map((line) => ({
        title: line.slice(0, 60), studentAnswer: line, correct: false,
        wrongStep: '需要家长再看一眼', suggestion: '对照课本再讲一遍', kp: ''
      }));
      summary = out.reason === 'no_key'
        ? '未配置大模型密钥，先生成待人工核对清单。'
        : `模型暂时没连上（${out.reason}），先生成待人工核对清单。`;
    }

    const id = uid('hc_');
    const ts = new Date().toISOString();
    await run(
      `INSERT INTO homework_corrections (id, family_id, child_id, task_id, source, summary, items, model, ts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, user.family_id, child.id, task?.id || null, source, summary,
      JSON.stringify(items), usedModel ? llmStatus().model : 'local-rule', ts
    );
    for (const it of items.filter((it) => !it.correct)) {
      await run(
        `INSERT INTO error_records (id, child_id, task_id, question_id, kp_id, wrong_step, ts, redo_done, redo_correct)
         VALUES (?, ?, ?, NULL, NULL, ?, ?, 0, NULL)`,
        uid('err_'), child.id, task?.id || null, `${it.wrongStep || '需要订正'}（${it.title}）`.slice(0, 200), ts
      );
    }
    await audit(user, 'parent.homework.correct', child.id, `批改 ${items.length} 项，需订正 ${items.filter((i) => !i.correct).length} 项`);
    await emitLink({
      linkId: 'L06', from: 'E1', to: 'E3', event: 'homework.correction',
      payload: { childId: child.id, count: items.length, wrong: items.filter((i) => !i.correct).length },
      idempotencyKey: `correct_${id}`
    });
    return { ok: true, correction: (await correctionsOf(child.id, 1))[0], llm: llmStatus(), fallback: !usedModel };
  });

  router.post('/api/parent/homework/commit', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const child = await resolveChild(ctx, ctx.body);
    const items = Array.isArray(ctx.body.tasks) ? ctx.body.tasks : [];
    if (!items.length) throw badRequest('没有可提交的条目');
    const mode = ['photo', 'voice', 'template'].includes(ctx.body.mode) ? ctx.body.mode : 'text';
    const source = { photo: 'parent_photo', voice: 'parent_voice', template: 'parent_template', text: 'parent_text' }[mode];
    const maxOrder = Number((await get('SELECT MAX(order_index) AS m FROM tasks WHERE child_id = ? AND date = ?', child.id, localDate()))?.m || -1);
    const ids = [];
    for (let i = 0; i < items.length; i++) {
      const t = items[i];
      const id = uid('task_');
      ids.push(id);
      await run(
        `INSERT INTO tasks (id, family_id, child_id, date, subject, title, kp_ids, est_minutes, source, status, order_index, split_of, segments, planned_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'todo', ?, NULL, ?, 'parent', ?)`,
        id, user.family_id, child.id, localDate(), t.subject || '综合', t.title || '作业', JSON.stringify(t.kpIds || []),
        Number(t.estMinutes) || 10, source,
        maxOrder + 1 + i, t.segments ? JSON.stringify(t.segments) : null, new Date().toISOString()
      );
    }
    const total = Number((await get(
      'SELECT COALESCE(SUM(est_minutes),0) AS m FROM tasks WHERE child_id = ? AND date = ?', child.id, localDate()
    ))?.m || 0);
    const plan = await get('SELECT * FROM daily_plans WHERE child_id = ? AND date = ?', child.id, localDate());
    if (plan) {
      await run('UPDATE daily_plans SET total_minutes = ?, order_json = ?, updated_at = ? WHERE id = ?',
        total, JSON.stringify((await tasksOf(child.id, localDate())).map((t) => t.id)), new Date().toISOString(), plan.id);
    } else {
      await run(`INSERT INTO daily_plans (id, child_id, date, authority, free_ratio, total_minutes, deadline, sleep_at, order_json, updated_at)
           VALUES (?, ?, ?, ?, 0.2, ?, '20:30', '21:30', ?, ?)`,
        uid('plan_'), child.id, localDate(), bandOf(child).planAuthority, total,
        JSON.stringify((await tasksOf(child.id, localDate())).map((t) => t.id)), new Date().toISOString());
    }
    await audit(user, 'parent.homework.commit', child.id, `录入 ${items.length} 项`);
    await notify({
      familyId: user.family_id, childId: child.id, audience: 'child',
      kind: 'task.commit', title: '今日任务已更新', body: `${items.length} 项任务已加入今日任务卡。`,
      level: 'info', payload: { count: items.length }, emit: false
    });
    await emitLink({
      linkId: 'L02', from: 'E1', to: 'E3→E0', event: 'task.commit',
      payload: { childId: child.id, count: ids.length, source: mode, taskIds: ids },
      idempotencyKey: ctx.body.requestId || uid('l02_')
    });
    return {
      ok: true,
      added: ids.length,
      totalMinutes: total,
      free: freeQuota(total),
      tasks: await tasksOf(child.id, localDate())
    };
  });

  /* --------------------------------- 时间规则 -------------------------------- */
  router.get('/api/parent/rules', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const child = await resolveChild(ctx, ctx.query);
    return { rules: await all('SELECT * FROM time_rules WHERE family_id = ? AND child_id = ?', user.family_id, child.id) };
  });

  router.put('/api/parent/rules/:id', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const rule = await get('SELECT * FROM time_rules WHERE id = ?', ctx.params.id);
    if (!rule) throw notFound('没有这条规则');
    const child = await get('SELECT * FROM users WHERE id = ?', rule.child_id);
    if (child.family_id !== user.family_id) throw badRequest('只能改自己家的规则');
    const band = bandOf(child);
    const maxSingle = ctx.body.max_single_minutes ? Number(ctx.body.max_single_minutes) : rule.max_single_minutes;
    // 往下调的幅度受限，防止把六年级当一年级管
    if (band.key === 'high' && maxSingle < 20) {
      throw badRequest('高年级的单次时长不能压到 20 分钟以下。往下调的幅度是受限的，这条不是技术限制，是设计。', 'band_floor');
    }
    if (band.key === 'low' && maxSingle > 15) {
      throw badRequest('一到二年级单次用屏本来就不超过十分钟，这个值不能再往上调。', 'band_ceiling');
    }
    await run(
      `UPDATE time_rules SET weekdays = ?, start_time = ?, end_time = ?, max_single_minutes = ?, break_minutes = ?,
        sleep_at = ?, enabled = ?, updated_at = ? WHERE id = ?`,
      ctx.body.weekdays ?? rule.weekdays, ctx.body.start_time ?? rule.start_time, ctx.body.end_time ?? rule.end_time,
      maxSingle, ctx.body.break_minutes ?? rule.break_minutes, ctx.body.sleep_at ?? rule.sleep_at,
      ctx.body.enabled === undefined ? rule.enabled : (ctx.body.enabled ? 1 : 0), new Date().toISOString(), rule.id
    );
    await audit(user, 'parent.rule.update', rule.id, `单次 ${maxSingle} 分钟`);
    await emitLink({
      linkId: 'L07', from: 'E1', to: 'E3→E0', event: 'rule.update',
      payload: { ruleId: rule.id, childId: child.id, maxSingleMinutes: maxSingle, band: band.key },
      idempotencyKey: `rule_${rule.id}_${Date.now()}`
    });
    return {
      rule: await get('SELECT * FROM time_rules WHERE id = ?', rule.id),
      note: '规则在设备上执行，孩子那头看得见。改得动、撤得回，是这个模块的前提。'
    };
  });

  /* --------------------------------- 设备管理 -------------------------------- */
  router.get('/api/parent/devices', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    return {
      devices: await all('SELECT * FROM devices WHERE family_id = ?', user.family_id),
      note: '绑定、切换家庭成员、升级、清空数据，都在这。规则与设备状态对孩子全程可见，不做暗箱设置。'
    };
  });

  /** 家长查看家庭房间部件（只读）。仅 GET，不提供任何切换/开启接口。 */
  router.get('/api/parent/room-devices', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const childId = ctx.query.child_id;
    const rows = childId
      ? await all(
          `SELECT rd.id, rd.child_id, rd.kind, rd.name, rd.icon, rd.is_on AS "on", rd.is_gate, u.name AS child_name
             FROM room_devices rd JOIN users u ON u.id = rd.child_id
            WHERE rd.family_id = ? AND rd.child_id = ? ORDER BY rd.kind`,
          user.family_id, childId
        )
      : await all(
          `SELECT rd.id, rd.child_id, rd.kind, rd.name, rd.icon, rd.is_on AS "on", rd.is_gate, u.name AS child_name
             FROM room_devices rd JOIN users u ON u.id = rd.child_id
            WHERE rd.family_id = ? ORDER BY rd.child_id, rd.kind`,
          user.family_id
        );
    return { devices: rows };
  });

  /** 家长切换房间部件开关：与孩子端操作同一份数据，状态双向同步。 */
  router.post('/api/parent/room-devices/:id/toggle', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const device = await get('SELECT * FROM room_devices WHERE id = ? AND family_id = ?', ctx.params.id, user.family_id);
    if (!device) throw notFound('没有这个设备');
    await run('UPDATE room_devices SET is_on = 1 - is_on, updated_at = ? WHERE id = ?', nowIso(), device.id);
    const updated = await get(
      `SELECT rd.id, rd.child_id, rd.kind, rd.name, rd.icon, rd.is_on AS "on", rd.is_gate, u.name AS child_name
         FROM room_devices rd JOIN users u ON u.id = rd.child_id WHERE rd.id = ?`,
      device.id
    );
    return { ok: true, device: updated };
  });

  /** 设备反馈：家长可选设备并描述出现的情况，提交后生成管理端告警。 */
  router.get('/api/parent/feedback-devices', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const terminals = (await all('SELECT id, model, sn FROM devices WHERE family_id = ? ORDER BY rowid', user.family_id))
      .map((d) => ({ id: d.id, kind: null, name: d.model, icon: '▣' }));
    const rooms = (await all('SELECT id, kind, name, icon FROM room_devices WHERE family_id = ? ORDER BY kind', user.family_id))
      .map((r) => ({ id: r.id, kind: r.kind, name: r.name, icon: r.icon }));
    return { devices: [...terminals, ...rooms] };
  });

  router.post('/api/parent/device-feedback', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const deviceId = String(ctx.body.deviceId || '');
    const message = String(ctx.body.message || '').trim();
    if (!deviceId) throw badRequest('先选择要反馈的设备');
    if (!message) throw badRequest('写一下设备出现的情况');
    if (message.length > 200) throw badRequest('情况描述请控制在 200 字以内');
    const room = await get('SELECT * FROM room_devices WHERE id = ? AND family_id = ?', deviceId, user.family_id);
    const terminal = room ? null : await get('SELECT * FROM devices WHERE id = ? AND family_id = ?', deviceId, user.family_id);
    if (!room && !terminal) throw notFound('没有这台设备');
    const kind = room ? room.kind : null;
    const name = room ? room.name : terminal.model;
    const familyName = (await get('SELECT name FROM families WHERE id = ?', user.family_id))?.name || '未知家庭';
    const id = uid('al_');
    await run(
      'INSERT INTO alerts (id, device_id, kind, level, code, message, ack, ts) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
      id, deviceId, kind, 'warn', 'PARENT_FEEDBACK', `【${familyName}】家长反馈「${name}」：${message}`, new Date().toISOString()
    );
    await audit(user, 'parent.device_feedback', deviceId, message);
    await emitLink({
      linkId: 'L06', from: 'E3', to: 'E2', event: 'parent.device_feedback', level: 'L2',
      payload: { deviceId, kind, message }, idempotencyKey: `fb_${id}`
    });
    return { ok: true, alertId: id };
  });

  router.post('/api/parent/devices/:id/wipe', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const device = await get('SELECT * FROM devices WHERE id = ?', ctx.params.id);
    if (!device || device.family_id !== user.family_id) throw notFound('没有这台设备');
    const child = await resolveChild(ctx, ctx.body);
    const counts = await wipeChildHistory(child.id);
    await audit(user, 'parent.device.wipe', device.id, `清空 ${child.name} 的历史数据`);
    return {
      ok: true,
      counts,
      note: '原始数据一键清空。私人区本来就没有内容，清空的只是学习区里的结构化指标。'
    };
  });

  /* -------------------------------- 监护同意 --------------------------------- */
  router.get('/api/parent/consent', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    return {
      consents: await all('SELECT * FROM consents WHERE family_id = ?', user.family_id),
      required: '不满十四周岁未成年人的个人信息，须取得监护人单独同意（个人信息保护法 第三十一条）。',
      rules: [
        '摄像头与麦克风的物理开关是强制配置，不做选配',
        '非学习区采集的一切不写盘、不入库、不上传',
        '家长拥有完整处置权，可以一键清空历史',
        '管理端不能调取影像、音频、笔迹原始数据'
      ]
    };
  });

  router.post('/api/parent/consent', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const child = await resolveChild(ctx, ctx.body);
    const id = uid('consent_');
    await run(`INSERT INTO consents (id, family_id, child_id, guardian_id, kind, version, agreed_at, channel)
         VALUES (?, ?, ?, ?, 'minor_data_separate_consent', ?, ?, ?)`,
      id, user.family_id, child.id, user.id, 'v2026-11', new Date().toISOString(), '家长端·单独同意页');
    await audit(user, 'parent.consent.agree', child.id, '监护人单独同意');
    return { ok: true, consent: await get('SELECT * FROM consents WHERE id = ?', id) };
  });

  /* --------------------------------- 错题重做 -------------------------------- */
  router.post('/api/parent/errors/:id/redo', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const err = await get('SELECT * FROM error_records WHERE id = ?', ctx.params.id);
    if (!err) throw notFound('没有这道错题');
    const correct = !!ctx.body.correct;
    await run('UPDATE error_records SET redo_done = 1, redo_correct = ? WHERE id = ?', correct ? 1 : 0, err.id);
    return { ok: true, correct, note: correct ? '这一知识点又赢了一次。' : '还是同一步，下周再来一遍。' };
  });

  /* ------------------------------ 边界情形提示 ------------------------------ */
  router.get('/api/parent/boundary', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const child = await resolveChild(ctx, ctx.query);
    const totals = await zoneTotals(child.id, ctx.query.date || localDate());
    const care = Number((await get(
      'SELECT COUNT(*) AS n FROM zone_segments WHERE child_id = ? AND date = ? AND care_flag = 1',
      child.id, ctx.query.date || localDate()
    ))?.n || 0);
    const switches = Number((await get(
      "SELECT COUNT(*) AS n FROM zone_segments WHERE child_id = ? AND date = ? AND zone = 'life'",
      child.id, ctx.query.date || localDate()
    ))?.n || 0);
    return {
      items: [
        { key: 'water', label: '喝水宽限', detail: '离开座位留 3—5 分钟宽限，不判走神', value: '不计数' },
        { key: 'entertainment', label: '切换娱乐', detail: '只报切换次数，不报看了什么', value: `${switches} 次` },
        { key: 'autonomous', label: '自主活动', detail: '写日记、画画、做手工，退出监督也不算娱乐', value: `${totals.totals.autonomous || 0} 分钟` },
        { key: 'private', label: '私人时间', detail: '只有一个色块，不可回看、不可追问', value: `${totals.totals.private || 0} 分钟` },
        { key: 'care', label: '情绪关怀', detail: care ? '只提示需要陪一下，不含任何内容' : '今天没有需要特别关怀的提示', value: care ? '1 条提示' : '—' }
      ],
      note: '以上全部来自结构化色块与时长，没有影像、音频、笔迹，也没有私人区内容。'
    };
  });

  /* ------------------------------ 订阅与账号 ------------------------------ */
  router.get('/api/parent/subscription', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const sub = await get('SELECT * FROM subscriptions WHERE family_id = ? ORDER BY created_at DESC LIMIT 1', user.family_id);
    const orders = await all('SELECT * FROM orders WHERE family_id = ? ORDER BY created_at DESC LIMIT 20', user.family_id);
    const members = await all(
      `SELECT u.id, u.name, u.role, u.grade, u.username,
              (SELECT COUNT(*) FROM users c WHERE c.family_id = u.family_id AND c.role = 'child') AS managed
         FROM users u WHERE u.family_id = ? ORDER BY u.role, u.grade`, user.family_id
    );
    return {
      subscription: sub || { plan: 'monthly', price: 39, status: 'none', note: '演示环境默认未开通' },
      plans: await all("SELECT * FROM subscription_plans WHERE status = 'active' ORDER BY created_at ASC"),
      orders,
      members,
      note: '订阅只影响内容权益，不会关掉隐私键、护眼与安全约束。'
    };
  });

  router.post('/api/parent/subscription', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    let sub = await get('SELECT * FROM subscriptions WHERE family_id = ? ORDER BY created_at DESC LIMIT 1', user.family_id);
    const action = ['renew', 'cancel', 'refund'].includes(ctx.body.action) ? ctx.body.action : 'renew';
    const PLANS = {
      monthly: { item: '39 元/月订阅', price: 39, months: 1 },
      annual: { item: '399 元/年订阅', price: 399, months: 12 },
      family: { item: '家庭包月（多孩同享）订阅', price: 59, months: 1 }
    };
    if (!sub) {
      if (action !== 'renew') throw notFound('还没有订阅记录');
      await run(`INSERT INTO subscriptions (id, family_id, plan, price, status, auto_renew, started_at, expires_at)
           VALUES (?, ?, 'monthly', 39, 'active', 1, ?, ?)`,
        uid('sub_'), user.family_id, new Date().toISOString(),
        new Date(Date.now() + 31 * 24 * 3600 * 1000).toISOString());
      sub = await get('SELECT * FROM subscriptions WHERE family_id = ? ORDER BY created_at DESC LIMIT 1', user.family_id);
    }
    const status = action === 'renew' ? 'active' : action === 'cancel' ? 'cancelled' : 'refund_requested';
    // 优先使用管理端套餐表里的在售套餐；已下架/不存在的回退到当前订阅或默认价格
    const dbPlan = (await all("SELECT * FROM subscription_plans WHERE status = 'active'"))
      .find((p) => p.code === ctx.body.plan || p.id === ctx.body.plan);
    let planKey;
    let plan;
    if (dbPlan) {
      planKey = dbPlan.code || dbPlan.id;
      plan = { item: `${dbPlan.name} ¥${dbPlan.price} 订阅`, price: dbPlan.price, months: dbPlan.months || 1 };
    } else {
      planKey = PLANS[ctx.body.plan] ? ctx.body.plan : sub.plan;
      plan = PLANS[planKey] || { item: `${sub.price || 39} 元订阅`, price: sub.price || 39, months: 1 };
    }
    if (action === 'renew') {
      const base = sub.expires_at && new Date(sub.expires_at) > new Date() ? new Date(sub.expires_at) : new Date();
      base.setMonth(base.getMonth() + plan.months);
      await run('UPDATE subscriptions SET status = ?, auto_renew = 1, plan = ?, price = ?, expires_at = ? WHERE id = ?',
        status, planKey, plan.price, base.toISOString(), sub.id);
      await run(`INSERT INTO orders (id, family_id, kind, item, amount, status, created_at)
           VALUES (?, ?, 'subscription', ?, ?, 'paid', ?)`,
        uid('ord_'), user.family_id, plan.item, plan.price, new Date().toISOString());
    } else {
      await run('UPDATE subscriptions SET status = ?, auto_renew = ? WHERE id = ?', status, action === 'cancel' ? 0 : 1, sub.id);
    }
    await audit(user, `parent.subscription.${action}`, sub.id, plan.item);
    await emitLink({
      linkId: 'L12', from: 'E3', to: 'E0/E2', event: 'subscription.sync', level: 'L2',
      payload: { familyId: user.family_id, status }, idempotencyKey: `sub_${sub.id}_${Date.now()}`
    });
    await notify({ familyId: user.family_id, audience: 'parent', kind: 'subscription.changed', title: '订阅状态已更新', body: `当前状态：${status}`, level: 'info', emit: false });
    return { ok: true, subscription: await get('SELECT * FROM subscriptions WHERE id = ?', sub.id) };
  });

  router.get('/api/parent/homework/templates', async (ctx) => {
    await requireRole(ctx, 'parent');
    return {
      templates: [
        { key: 'normal', label: '常规三项', text: '语文抄词两页、数学口算一页、英语读课文三遍' },
        { key: 'light', label: '轻量日', text: '语文朗读五分钟、数学口算十题' },
        { key: 'weekend', label: '周末整理', text: '语文订正错题三题、数学应用题五题、英语单词读两遍' }
      ]
    };
  });

  /* ------------------------------ 家长端设备动作 ------------------------------ */
  router.post('/api/parent/devices/:id/bind-child', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const device = await get('SELECT * FROM devices WHERE id = ?', ctx.params.id);
    if (!device || device.family_id !== user.family_id) throw notFound('没有这台设备');
    const child = await resolveChild(ctx, ctx.body);
    await run('UPDATE devices SET bound_child_id = ?, active_state = ? WHERE id = ?', child.id, 'active', device.id);
    await audit(user, 'parent.device.bind', device.id, `切换到 ${child.name}`);
    await emitLink({
      linkId: 'L01', from: 'E1', to: 'E3→E0', event: 'device.bind',
      payload: { deviceId: device.id, childId: child.id }, idempotencyKey: `bind_${device.id}_${Date.now()}`
    });
    return { ok: true, device: await get('SELECT * FROM devices WHERE id = ?', device.id) };
  });

  router.post('/api/parent/devices/:id/upgrade', async (ctx) => {
    const user = await requireRole(ctx, 'parent');
    const device = await get('SELECT * FROM devices WHERE id = ?', ctx.params.id);
    if (!device || device.family_id !== user.family_id) throw notFound('没有这台设备');
    await audit(user, 'parent.device.upgrade.request', device.id, `当前固件 ${device.firmware}`);
    await emitLink({
      linkId: 'L08', from: 'E1', to: 'E3→E0', event: 'ota.request',
      payload: { deviceId: device.id, firmware: device.firmware, nonStudyOnly: true },
      idempotencyKey: `upgrade_${device.id}_${Date.now()}`
    });
    return { ok: true, note: '升级请求已排队，只会在非学习区执行，失败自动回滚。' };
  });

  /* -------------------------------- 话术库 ---------------------------------- */
  router.get('/api/parent/tone-library', async (ctx) => {
    await requireRole(ctx, 'parent');
    return { rules: TONE_RULES, templates: templateCatalog() };
  });
}
