import { all, configValue, get, run } from '../db/index.js';
import { NEGOTIABLE, NEGOTIATION_POLICY, bandOf as bandByGrade } from '../config/domain.js';
import { badRequest, localDate, nowIso, notFound, uid } from '../lib/http.js';
import { resolveChild } from '../lib/auth.js';
import { build, checkGradeFit, safetyScan } from '../engines/tone.js';
import { answerQuestion as llmAnswer, llmStatus } from '../engines/llm.js';
import { answerRequest, makeHint, weakPoints } from '../engines/hints.js';
import { parentWording, splitSegments, validateObjection } from '../engines/negotiation.js';
import { endSession, getSession, pauseSession, startSession, tickSession } from '../engines/focus.js';
import { evaluate, gatesFor, getState, privacyKey, timeline, zoneTotals } from '../engines/zone.js';
import { tasksOf } from '../engines/reports.js';
import { emitLink } from '../engines/compliance.js';
import { redeemReward, rewardState, useReward } from '../engines/rewards.js';
import { coinFormula } from '../engines/coins.js';
import { notify, notificationsOf, markNotificationRead } from '../engines/notifications.js';

const bandOf = (child) => bandByGrade(child.grade);
const today = () => localDate();

async function recordLlmOutput(childId, audit, text, status) {
  await run(
    `INSERT INTO llm_outputs (id, child_id, kind, model, prompt_hash, output, status, ts)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    uid('lo_'), childId, audit?.kind || 'child_answer', llmStatus().model,
    audit?.promptHash || '', String(text || '').slice(0, 4000), status, nowIso()
  );
}

/** R1：同一份数据，给孩子只说人话，不暴露分数/加权分/家长可见字段。 */
function childLineForZone(zone, care) {
  if (care) return '今天先到这儿，我在呢。';
  if (zone === 'study') return '我在呢，想写的时候叫我。';
  if (zone === 'private') return '这里只属于你，我不看也不记。';
  return '我在这儿，想开始再叫我。';
}

function childSafeZone(out) {
  const safe = { ...out };
  for (const k of ['score', 'positives', 'streak', 'streakNeeded', 'decision', 'permission', 'parentSees', 'contentVisible']) {
    delete safe[k];
  }
  safe.childLine = childLineForZone(safe.zone, safe.care);
  return safe;
}

async function quotaOf(childId) {
  let q = await get('SELECT * FROM quotas WHERE child_id = ? AND date = ?', childId, today());
  if (!q) {
    const child = await get('SELECT * FROM users WHERE id = ?', childId);
    const band = bandOf(child);
    // 管理端规则配置台可覆盖每日协商额度（global.negotiation.dailyQuota），限制在 1-8 之间
    const override = Math.max(1, Math.min(8, Number(await configValue('negotiation.dailyQuota', NEGOTIATION_POLICY.dailyQuota))));
    const limit = band.key === 'low' ? Math.min(2, override) : override;
    await run('INSERT INTO quotas (id, child_id, date, negotiate_limit, negotiated_used) VALUES (?, ?, ?, ?, 0)',
      uid('quota_'), childId, today(), limit);
    q = await get('SELECT * FROM quotas WHERE child_id = ? AND date = ?', childId, today());
  }
  return q;
}

async function planOf(childId) {
  return get('SELECT * FROM daily_plans WHERE child_id = ? AND date = ?', childId, today());
}

async function lastKp(childId) {
  const w = await weakPoints(childId, 14);
  return w[0]?.name || '退位减法';
}

export function registerChild(router) {
  /* ------------------------------- 孩子端总览 ------------------------------- */
  router.get('/api/child/overview', async (ctx) => {
    const child = await resolveChild(ctx, ctx.query);
    const band = bandOf(child);
    const tasks = await tasksOf(child.id, today());
    const plan = await planOf(child.id);
    const q = await quotaOf(child.id);
    const rewards = await rewardState(child.id);
    const zone = await getState(child.id);
    const hasHistory = !!(await get('SELECT id FROM chat_messages WHERE child_id = ? LIMIT 1', child.id));
    const greeting = build(hasHistory ? 'greet_return' : 'greet_first', {
      last_kp: await lastKp(child.id), task: tasks.find((t) => t.status !== 'done')?.title || '第一项', minutes: tasks[0]?.est_minutes || 8
    }, band);
    const consent = await get('SELECT * FROM consents WHERE child_id = ? ORDER BY agreed_at DESC LIMIT 1', child.id);

    return {
      child: { id: child.id, name: child.name, grade: child.grade, avatar: child.avatar },
      band: {
        key: band.key, label: band.label, identity: band.identity, voice: band.voice,
        planAuthority: band.planAuthority, planAuthorityLabel: band.planAuthorityLabel,
        remindLabel: band.remindLabel, taskGranularityLabel: band.taskGranularityLabel,
        distractionLabel: band.distractionLabel, rewardLabel: band.rewardLabel,
        screenMaxMinutes: band.screenMaxMinutes, ui: band.ui
      },
      greeting: { text: greeting.text, tone: greeting.tone, templateId: greeting.templateId, gradeFit: greeting.gradeFit },
      plan: plan ? {
        ...plan,
        order: JSON.parse(plan.order_json || '[]'),
        freeMinutes: Math.round(Number(plan.total_minutes) * 0.2),
        authorityLabel: band.planAuthorityLabel
      } : null,
      tasks,
      quota: { used: q.negotiated_used, limit: q.negotiate_limit, left: Math.max(0, q.negotiate_limit - q.negotiated_used) },
      rewards,
      zone: {
        zone: zone.zone,
        mode: zone.mode,
        privacyKeyCount: Number((await get('SELECT COUNT(*) AS n FROM privacy_events WHERE child_id = ? AND substr(ts,1,10) = ?', child.id, today()))?.n || 0)
      },
      consent: consent ? { version: consent.version, agreedAt: consent.agreed_at, guardianId: consent.guardian_id } : null,
      notifications: await notificationsOf('child', [child.id], 8),
      hintsUnread: Number((await get('SELECT COUNT(*) AS n FROM hints WHERE child_id = ?', child.id))?.n || 0)
    };
  });

  /* --------------------------------- 任务卡 --------------------------------- */
  router.get('/api/child/tasks', async (ctx) => {
    const child = await resolveChild(ctx, ctx.query);
    return { date: ctx.query.date || today(), tasks: await tasksOf(child.id, ctx.query.date || today()) };
  });

  router.post('/api/child/tasks/reorder', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const ids = Array.isArray(ctx.body.ids) ? ctx.body.ids : [];
    if (!ids.length) throw badRequest('缺少顺序');
    for (let i = 0; i < ids.length; i++) {
      await run('UPDATE tasks SET order_index = ?, planned_by = ? WHERE id = ? AND child_id = ?', i, 'child', ids[i], child.id);
    }
    const plan = await planOf(child.id);
    if (plan) await run('UPDATE daily_plans SET order_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(ids), new Date().toISOString(), plan.id);
    return {
      ok: true,
      tasks: await tasksOf(child.id, today()),
      note: '顺序随便调，也可以反复改。总量和睡觉时间不在这张可让清单里。'
    };
  });

  router.post('/api/child/tasks/:id/objection', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const task = await get('SELECT * FROM tasks WHERE id = ? AND child_id = ?', ctx.params.id, child.id);
    if (!task) throw notFound('没有这张任务卡');
    const q = await quotaOf(child.id);
    const check = validateObjection({
      reason: ctx.body.reason, task, used: q.negotiated_used, limit: q.negotiate_limit
    });
    if (!check.ok) throw badRequest(check.message, check.code);
    if (await get("SELECT id FROM objections WHERE task_id = ? AND status = 'pending'", task.id)) {
      throw badRequest('这一项已经在等家长回复了');
    }
    const id = uid('obj_');
    const wording = parentWording(child.name, task, ctx.body.reason, ctx.body.note);
    await run(
      `INSERT INTO objections (id, task_id, child_id, reason, note, status, parent_reply, reply_note, date, created_at, resolved_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, NULL, ?, ?, NULL)`,
      id, task.id, child.id, ctx.body.reason, ctx.body.note || null, wording, today(), new Date().toISOString()
    );
    await run('UPDATE quotas SET negotiated_used = negotiated_used + 1 WHERE id = ?', q.id);
    await emitLink({
      linkId: 'L03', from: 'E0', to: 'E3→E1', event: 'objection.raise',
      payload: { objectionId: id, taskId: task.id, childId: child.id, reason: ctx.body.reason, quotaLeft: Math.max(0, q.negotiate_limit - q.negotiated_used - 1) },
      idempotencyKey: `obj_raise_${id}`
    });
    await notify({
      familyId: child.family_id, childId: child.id, audience: 'parent',
      kind: 'objection.pending', title: '新的协商请求', body: wording,
      level: 'warn', payload: { objectionId: id }, emit: false
    });
    const band = bandOf(child);
    return {
      ok: true,
      objection: { id, reason: ctx.body.reason, neutral: wording, status: 'pending' },
      quota: { used: q.negotiated_used + 1, limit: q.negotiate_limit, left: Math.max(0, q.negotiate_limit - q.negotiated_used - 1) },
      note: check.note,
      childText: '我把这句原话带给妈妈了，等她回。你先按原顺序做，还是先做别的？',
      tone: build('chat_open', {}, band).tone
    };
  });

  /* -------------------------------- 三级提示 -------------------------------- */
  router.post('/api/child/tasks/:id/hint', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const task = await get('SELECT * FROM tasks WHERE id = ? AND child_id = ?', ctx.params.id, child.id);
    if (!task) throw notFound('没有这张任务卡');
    const last = await get('SELECT MAX(level) AS l FROM hints WHERE task_id = ? AND level <= 3', task.id);
    const level = Math.min(3, Number(ctx.body.level) || Number(last?.l || 0) + 1);
    const band = bandOf(child);
    const hint = await makeHint(task, level, band);
    await run('INSERT INTO hints (id, task_id, child_id, level, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      uid('ht_'), task.id, child.id, level, JSON.stringify(hint), new Date().toISOString());
    return {
      hint,
      level,
      nextLevel: level < 3 ? level + 1 : null,
      note: level < 3 ? '一级比一级近。不会直接给答案，是设计，不是不会。' : '三步都走完了，还没出来就停下来，等我一起看。'
    };
  });

  router.post('/api/child/tasks/:id/answer-request', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const task = await get('SELECT * FROM tasks WHERE id = ? AND child_id = ?', ctx.params.id, child.id);
    if (!task) throw notFound('没有这张任务卡');
    const asked = Number((await get("SELECT COUNT(*) AS n FROM hints WHERE task_id = ? AND level = 99", task.id))?.n || 0);
    const band = bandOf(child);
    const result = await answerRequest(task, asked, band);
    await run('INSERT INTO hints (id, task_id, child_id, level, payload, created_at) VALUES (?, ?, ?, 99, ?, ?)',
      uid('ht_'), task.id, child.id, JSON.stringify(result), new Date().toISOString());
    let redo = null;
    if (result.mode === 'full' && !(await get("SELECT id FROM tasks WHERE split_of = ? AND status != 'done'", task.id))) {
      const rid = uid('task_');
      await run(
        `INSERT INTO tasks (id, family_id, child_id, date, subject, title, kp_ids, est_minutes, source, status, order_index, split_of, segments, planned_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'system', 'todo', ?, ?, NULL, 'system', ?)`,
        rid, task.family_id, child.id, today(), task.subject, `重做：${task.title}`, task.kp_ids,
        Math.max(5, Math.round(Number(task.est_minutes) * 0.6)), 90, task.id, new Date().toISOString()
      );
      redo = await get('SELECT * FROM tasks WHERE id = ?', rid);
    }
    await emitLink({
      linkId: 'L06', from: 'E0', to: 'E3', event: 'error.record',
      payload: { taskId: task.id, childId: child.id, mode: result.mode, requireRedo: !!result.requireRedo, redoId: redo?.id || null },
      idempotencyKey: `answer_${task.id}_${asked}`
    });
    return { ...result, redo, note: result.requireRedo ? '答案给了，但接着要重做一遍。这一设计牺牲速度，换的是真的会了。' : '先问回去，不急着给答案。' };
  });

  /* -------------------------------- 小满对话 -------------------------------- */
  const detectIntent = (text) => {
    if (/(你是|是不是)(真的|人|机器人)|真的假的/.test(text)) return 'check_human';
    if (/(答案|直接告诉|直接说|告诉我结果)/.test(text)) return 'answer_request';
    if (/(哭|难过|委屈|不想活|怕)/.test(text)) return 'low_mood';
    if (/(不想学|不想写|不想做|烦|讨厌|累)/.test(text)) return 'reluctant';
    if (/(不会|不懂|卡住|做不出)/.test(text)) return 'ask_help';
    if (/(写完|做完了|做完了吗)/.test(text)) return 'done';
    if (/(安排|计划|排一下|先做哪|今晚(做什么|干什么|写什么)|做什么作业)/.test(text)) return 'plan_ask';
    if (/(夸夸|夸我|表扬|鼓励|我棒|奖励我)/.test(text)) return 'praise';
    if (/(休息|歇|玩一|玩会儿|玩一会|放松)/.test(text)) return 'rest_ask';
    if (/(几点|时间|睡觉|作息)/.test(text)) return 'time_ask';
    if (/(专注币|金币|兑换|商城|换什么)/.test(text)) return 'coin_ask';
    if (/(任务|还剩|进度|做了多少|作业有哪些|完成了几个)/.test(text)) return 'progress_ask';
    return 'chat';
  };
  const todayTasks = (id) => tasksOf(id, today());

  /**
   * 知识库检索：按孩子年级取教材，再用问题关键词匹配知识点与题目，
   * 把结果拼成上下文给大模型，回答贴合库内内容和学段。
   */
  async function kbContextFor(child, question) {
    const grade = Number(child.grade) || 3;
    const parts = [];
    const books = await all('SELECT subject, edition, grade, term FROM textbooks WHERE grade = ? LIMIT 6', grade);
    if (books.length) {
      parts.push(`该年级教材：${books.map((b) => `${b.edition}·${b.subject}·${b.grade}年级·${b.term}`).join('、')}`);
    }
    const words = [...new Set(
      String(question).split(/[\s，。！？、,.!?；;：:（）()《》“”"'-]+/).filter((w) => w.length >= 2)
    )].slice(0, 8);
    if (words.length) {
      const kpCond = words.map(() => '(name LIKE ? OR hint_line LIKE ?)').join(' OR ');
      const kpArgs = words.flatMap((w) => [`%${w}%`, `%${w}%`]);
      const kps = await all(`SELECT name, hint_line, subject, grade FROM knowledge_points WHERE ${kpCond} LIMIT 8`, ...kpArgs);
      if (kps.length) {
        parts.push(`相关知识点：${kps.map((k) => `${k.name}（${k.subject}${k.grade ? ` ${k.grade}年级` : ''}，提示：${k.hint_line}）`).join('；')}`);
      }
      const qCond = words.map(() => 'stem LIKE ?').join(' OR ');
      const qs = await all(`SELECT stem, answer FROM questions WHERE ${qCond} LIMIT 5`, ...words.map((w) => `%${w}%`));
      if (qs.length) {
        parts.push(`相关题目：${qs.map((q) => `「${q.stem}」标准答案：${q.answer}`).join('；')}`);
      }
    }
    return parts.join('\n');
  }

  router.get('/api/child/chat', async (ctx) => {
    const child = await resolveChild(ctx, ctx.query);
    const rows = await all('SELECT * FROM chat_messages WHERE child_id = ? ORDER BY ts ASC LIMIT 100', child.id);
    return {
      messages: rows.map((m) => ({
        id: m.id, role: m.role, text: m.text, ts: m.ts, intent: m.intent,
        checks: m.checks ? JSON.parse(m.checks) : null, templateId: m.template_id, safety: m.safety
      })),
      note: '回答由 DeepSeek 大模型生成，仍过安全校验并留档，能审计、能复现。'
    };
  });

  router.post('/api/child/chat', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const text = String(ctx.body.text || '').trim();
    const source = ['text', 'voice', 'photo'].includes(ctx.body.source) ? ctx.body.source : 'text';
    if (!text) throw badRequest('说点什么吧');
    const band = bandOf(child);
    const intent = detectIntent(text);
    const at = new Date().toISOString();
    await run('INSERT INTO chat_messages (id, child_id, ts, role, text, intent, template_id, checks, emotion, safety) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)',
      uid('cm_'), child.id, at, 'child', text, intent, 'ok');

    let reply;
    let extra = {};

    // 情绪类先处理，其余按意图
    const emotion = /(哭|难过|委屈|不想活)/.test(text) ? 'low'
      : /(烦|讨厌|摔|不想写|不想学)/.test(text) ? 'irritable'
        : /(不会|不懂|卡住)/.test(text) ? 'frustrated' : null;

    if (intent === 'check_human') {
      reply = build('human_check', { pages: 3 }, band);
    } else if (intent === 'answer_request') {
      const task = await get("SELECT * FROM tasks WHERE child_id = ? AND status != 'done' ORDER BY order_index ASC LIMIT 1", child.id)
        || await get('SELECT * FROM tasks WHERE child_id = ? ORDER BY order_index ASC LIMIT 1', child.id);
      if (task) {
        const asked = Number((await get("SELECT COUNT(*) AS n FROM hints WHERE task_id = ? AND level = 99", task.id))?.n || 0);
        const r = await answerRequest(task, asked, band);
        await run('INSERT INTO hints (id, task_id, child_id, level, payload, created_at) VALUES (?, ?, ?, 99, ?, ?)',
          uid('ht_'), task.id, child.id, JSON.stringify(r), at);
        reply = { text: r.text, templateId: r.templateId, tone: r.tone };
        extra = { mode: r.mode, analysis: r.analysis, requireRedo: r.requireRedo, taskId: task.id };
      } else {
        reply = build('chat_open', {}, band);
      }
    } else if (intent === 'low_mood') {
      reply = build('low_mood', {}, band);
      // 情绪低落：立刻退出全部监督，标记关怀，家长端只收到一条无内容提示
      await privacyKey(child.id, true, band);
      await notify({
        familyId: child.family_id, childId: child.id, audience: 'parent',
        kind: 'mood.care', title: '情绪关怀提醒', body: '建议稍后给予陪伴，本提醒不含内容。',
        level: 'warn', payload: { childId: child.id }
      });
      extra = { care: true, zone: 'private' };
    } else if (intent === 'reluctant') {
      reply = build('reluctant', {}, band);
      extra = { offer: '把最不想做的那项放最后，先做八分钟能完成的那项。要不要这么排？' };
    } else if (intent === 'ask_help') {
      const task = await get("SELECT * FROM tasks WHERE child_id = ? AND status != 'done' ORDER BY order_index ASC LIMIT 1", child.id);
      reply = build('chat_open', {}, band);
      if (task) {
        const hint = await makeHint(task, 1, band);
        extra = { hint, taskId: task.id };
      }
    } else if (intent === 'done') {
      reply = build('end_of_day', {}, band);
    } else if (intent === 'plan_ask') {
      const list = await todayTasks(child.id);
      const left = list.filter((t) => t.status !== 'done');
      const doneN = list.length - left.length;
      reply = { text: !list.length
        ? '今天还没有排任务。让家里的大人录一句，或者自己去书房挑一件，我来帮你计时。'
        : `今晚按这个顺序来：${left.slice(0, 3).map((t, i) => `${i + 1}. ${t.title}（约 ${t.est_minutes} 分钟）`).join('；')}。${doneN ? `你已经完成 ${doneN} 件，` : ''}先做 8 分钟就能歇一下。`,
        templateId: 'T_DYNAMIC_PLAN' };
    } else if (intent === 'praise') {
      const list = await todayTasks(child.id);
      const done = list.filter((t) => t.status === 'done');
      const r = await rewardState(child.id);
      reply = { text: done.length
        ? `我看见你今天完成了「${done.map((t) => t.title).join('」「')}」，${list.length && done.length === list.length ? '全部做完啦，这份坚持是你自己挣来的' : '这就很了不起'}。专注 ${r.focusedMinutes} 分钟、攒了 ${r.coins} 枚专注币，我都记着呢。`
        : '今天还没开始，但愿意来问就是好的开始。挑最小的一项做 8 分钟给我看看，我肯定有得夸。',
        templateId: 'T_DYNAMIC_PRAISE' };
    } else if (intent === 'rest_ask') {
      const session = await get("SELECT * FROM focus_sessions WHERE child_id = ? AND state IN ('running','paused') ORDER BY started_at DESC LIMIT 1", child.id);
      const zone = (await getState(child.id)).zone;
      reply = { text: session && session.state === 'running'
        ? '可以呀，先把手上这一小段收个尾，按一下暂停，歇 5-10 分钟。回来我再陪你继续，不算偷懒。'
        : zone === 'study'
          ? '现在在任务时间里，想歇就按暂停，歇几分钟再回来就好。'
          : '现在本来就不在任务时间，想怎么歇都行。到点了我再叫你。',
        templateId: 'T_DYNAMIC_REST' };
    } else if (intent === 'time_ask') {
      const plan = await planOf(child.id);
      const hm = new Date().toTimeString().slice(0, 5);
      reply = { text: `现在是 ${hm}。${plan?.sleep_at ? `按约定 ${plan.sleep_at} 睡觉，` : ''}把该做的做完，剩下的时间都是你的。`,
        templateId: 'T_DYNAMIC_TIME' };
    } else if (intent === 'coin_ask') {
      const r = await rewardState(child.id);
      reply = { text: `你现在有 ${r.coins} 枚专注币，今天专注了 ${r.focusedMinutes} 分钟。${r.unlocked ? '已经解锁兑换，去商城挑一个吧。' : `攒到 ${r.unlockMinutes} 分钟就解锁兑换啦。`}`,
        templateId: 'T_DYNAMIC_COIN' };
    } else if (intent === 'progress_ask') {
      const list = await todayTasks(child.id);
      const left = list.filter((t) => t.status !== 'done');
      reply = { text: list.length
        ? `今天一共 ${list.length} 件，完成了 ${list.length - left.length} 件。${left.length ? `还剩：${left.map((t) => t.title).join('、')}。` : '全部做完啦，去商城看看吧！'}`
        : '今天还没有任务，去书房安排一件吧。',
        templateId: 'T_DYNAMIC_PROGRESS' };
    } else {
      const next = (await todayTasks(child.id)).find((t) => t.status !== 'done');
      reply = next
        ? { text: `我在听，你说。对了，《${next.title}》还等着你，聊完我们就开工。`, templateId: 'T_CHAT_OPEN' }
        : build('chat_open', {}, band);
    }

    let modelInfo = null;
    // 全意图接入大模型：无论孩子问什么，都先给意图附带的动态数据，再用 DeepSeek 生成回答
    const context = await kbContextFor(child, text);
    const taskTitle = extra.taskId
      ? (await get('SELECT title FROM tasks WHERE id = ?', extra.taskId))?.title || ''
      : '';
    const question = taskTitle ? `${text}\n当前题目：${taskTitle}` : text;
    const out = await llmAnswer({ question, band, childName: child.name, source, context });
    if (out.ok) {
      const cleaned = out.text.replace(/^[“"']|[”"']$/g, '').trim().slice(0, 1200);
      if (cleaned) {
        // 学段句长只做记录不做拦截：保证「问什么都有答案」，安全仍由 safetyScan 兜底
        const gradeFit = checkGradeFit(cleaned, band);
        reply = { text: cleaned, templateId: 'T_LLM_CHILD', tone: null, gradeFit };
        modelInfo = { enabled: true, ...out.audit };
        extra.llm = true;
        await recordLlmOutput(child.id, out.audit, cleaned, gradeFit.ok ? 'used' : 'used_sentence_long');
      } else {
        await recordLlmOutput(child.id, out.audit, out.text, 'empty');
      }
    } else {
      await recordLlmOutput(child.id, out.audit || { kind: 'child_answer' }, out.detail || '', out.reason);
    }

    const safety = safetyScan(reply.text, band);
    const finalText = safety.blocked ? safety.text : (safety.outOfScope ? safety.text : reply.text);
    const checks = JSON.stringify(reply.tone?.checks || []);
    await run(
      `INSERT INTO chat_messages (id, child_id, ts, role, text, intent, template_id, checks, emotion, safety)
       VALUES (?, ?, ?, 'xiaoman', ?, ?, ?, ?, ?, ?)`,
      uid('cm_'), child.id, new Date().toISOString(), finalText, intent,
      safety.blocked ? 'T_SAFE_FALLBACK' : reply.templateId, checks, emotion, safety.blocked ? 'blocked' : 'ok'
    );
    return {
      reply: {
        text: finalText,
        templateId: reply.templateId,
        tone: reply.tone,
        gradeFit: reply.gradeFit
      },
      intent,
      emotion,
      safety,
      llm: modelInfo,
      ...extra
    };
  });

  /* --------------------------------- 专注 ---------------------------------- */
  router.post('/api/child/focus/start', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const task = ctx.body.task_id ? await get('SELECT * FROM tasks WHERE id = ? AND child_id = ?', ctx.body.task_id, child.id) : null;
    if (ctx.body.task_id && !task) throw notFound('没有这张任务卡');
    const band = bandOf(child);
    const mode = ['写作业', '看书', '提问', '休息'].includes(ctx.body.mode) ? ctx.body.mode : '写作业';
    const session = await startSession({
      childId: child.id, taskId: task?.id, minutes: ctx.body.minutes || task?.est_minutes || 15, band, mode
    });
    const greeting = build('start_first', { task: task?.title || '这一项', minutes: session.planned_minutes }, band);
    return { session, xiaoman: greeting, screenMaxMinutes: band.screenMaxMinutes };
  });

  router.post('/api/child/focus/:id/tick', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const session = await getSession(ctx.params.id);
    if (!session || session.child_id !== child.id) throw notFound('没有这个专注会话');
    const band = bandOf(child);
    const preset = ctx.body.preset || 'good';
    const base = preset === 'slouch'
      ? { eye_cm: 26, chest_cm: 4, head_deg: 26, shoulder_deg: 6, feet: 0, back_deg: 12, lux: 260 }
      : preset === 'away'
        ? { eye_cm: 40, chest_cm: 9, head_deg: 8, shoulder_deg: 1, feet: 1, back_deg: 2, lux: 430 }
        : { eye_cm: 35, chest_cm: 7, head_deg: 12, shoulder_deg: 2, feet: 1, back_deg: 4, lux: 420 };
    const result = await tickSession({
      sessionId: session.id,
      minutes: ctx.body.minutes || 1,
      metrics: ctx.body.metrics || base,
      distracted: ctx.body.distracted || 'none',
      band
    });
    return result;
  });

  router.post('/api/child/focus/:id/pause', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const s = await getSession(ctx.params.id);
    if (!s || s.child_id !== child.id) throw notFound('没有这个专注会话');
    return { session: await pauseSession(s.id, false) };
  });

  router.post('/api/child/focus/:id/resume', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const s = await getSession(ctx.params.id);
    if (!s || s.child_id !== child.id) throw notFound('没有这个专注会话');
    return { session: await pauseSession(s.id, true) };
  });

  router.post('/api/child/focus/:id/end', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const s = await getSession(ctx.params.id);
    if (!s || s.child_id !== child.id) throw notFound('没有这个专注会话');
    const out = await endSession(s.id, { completed: ctx.body.completed !== false });
    const rewards = await rewardState(child.id);
    return {
      ...out,
      rewards,
      coins: rewards.coins,
      xiaoman: build('end_of_day', {}, bandOf(child))
    };
  });

  /* -------------------------------- 隐私与三区 ------------------------------- */
  const ROOM_DEVICE_TEXT = {
    lamp: ['已点亮', '已熄灭'],
    arm: ['工作中', '已归位'],
    chair: ['坐正支撑', '放松模式'],
    desk: ['升高', '降低'],
    cover: ['已打开', '已合上'],
    mic: ['供电中', '已断电'],
    led: ['常亮', '熄灭']
  };
  const roomDeviceView = (row) => {
    const [onText, offText] = ROOM_DEVICE_TEXT[row.kind] || ['开', '关'];
    return { id: row.id, icon: row.icon, name: row.name, on: !!row.is_on, onText, offText };
  };
  const roomDevicesOf = (childId) => all(
    "SELECT * FROM room_devices WHERE EXISTS (SELECT 1 FROM json_each(child_ids) WHERE value = ?) AND (active_state = 'active' OR active_state IS NULL) ORDER BY kind", childId
  );

  router.get('/api/child/room-devices', async (ctx) => {
    const child = await resolveChild(ctx, ctx.query);
    return { devices: (await roomDevicesOf(child.id)).map(roomDeviceView) };
  });

  router.post('/api/child/room-devices/:id/toggle', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const device = await get("SELECT * FROM room_devices WHERE id = ? AND EXISTS (SELECT 1 FROM json_each(child_ids) WHERE value = ?) AND (active_state = 'active' OR active_state IS NULL)", ctx.params.id, child.id);
    if (!device) throw notFound('没有这个设备');
    await run('UPDATE room_devices SET is_on = 1 - is_on, updated_at = ? WHERE id = ?', nowIso(), device.id);
    const updated = await get('SELECT * FROM room_devices WHERE id = ?', device.id);
    return { ok: true, device: roomDeviceView(updated), devices: (await roomDevicesOf(child.id)).map(roomDeviceView) };
  });

  router.get('/api/child/zone', async (ctx) => {
    const child = await resolveChild(ctx, ctx.query);
    const st = await getState(child.id);
    return {
      state: {
        zone: st.zone, mode: st.mode, care: st.care,
        updatedAt: st.updatedAt,
        childLine: childLineForZone(st.zone, st.care),
        gates: gatesFor(st.zone)
      },
      timeline: await timeline(child.id, ctx.query.date || today()),
      totals: await zoneTotals(child.id, ctx.query.date || today())
    };
  });

  router.post('/api/child/privacy-key', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const on = ctx.body.on !== false;
    if (on) {
      // 进入私人区：镜头合上、麦克风断电、采集指示灯熄灭（on=0），家长端看到一致状态
      await run("UPDATE room_devices SET is_on = 0, updated_at = ? WHERE kind IN ('cover','mic','led') AND EXISTS (SELECT 1 FROM json_each(child_ids) WHERE value = ?)", nowIso(), child.id);
    }
    return childSafeZone(await privacyKey(child.id, on, bandOf(child)));
  });

  router.post('/api/child/zone/signals', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    return childSafeZone(await evaluate({
      childId: child.id,
      deviceId: 'dev_1',
      signals: ctx.body.signals || {},
      persist: ctx.body.persist !== false
    }));
  });

  /* -------------------------------- 孩子端消息 -------------------------------- */
  router.get('/api/child/notifications', async (ctx) => {
    const child = await resolveChild(ctx, ctx.query);
    return {
      notifications: await notificationsOf('child', [child.id], 40),
      note: '家长回复、计划更新和报告到达会在这里告诉你，不会显示家长正在看你。'
    };
  });

  router.post('/api/child/notifications/:id/read', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const row = await get('SELECT * FROM notifications WHERE id = ? AND child_id = ?', ctx.params.id, child.id);
    if (!row) throw notFound('没有这条消息');
    return { ok: true, notification: await markNotificationRead(row.id, 'child') };
  });

  /* ------------------------------ 规则可见与讲价 ------------------------------ */
  router.get('/api/child/rules', async (ctx) => {
    const child = await resolveChild(ctx, ctx.query);
    const q = await quotaOf(child.id);
    const plan = await planOf(child.id);
    return {
      rules: (await all('SELECT * FROM time_rules WHERE child_id = ?', child.id)).map((r) => ({
        id: r.id, start: r.start_time, end: r.end_time, maxSingleMinutes: r.max_single_minutes,
        breakMinutes: r.break_minutes, sleepAt: r.sleep_at, enabled: !!r.enabled
      })),
      negotiable: NEGOTIABLE,
      quota: { used: q.negotiated_used, limit: q.negotiate_limit, left: Math.max(0, q.negotiate_limit - q.negotiated_used) },
      freeMinutes: plan ? Math.round(Number(plan.total_minutes) * Number(plan.free_ratio || 0.2)) : 0,
      band: bandOf(child),
      note: '规则看得见、讲得清、撤得回。总量、睡觉时间、护眼、安全和隐私不进可让清单。'
    };
  });

  router.get('/api/child/objections', async (ctx) => {
    const child = await resolveChild(ctx, ctx.query);
    const rows = await all(
      `SELECT o.*, t.title, t.subject FROM objections o JOIN tasks t ON t.id = o.task_id
        WHERE o.child_id = ? ORDER BY o.created_at DESC LIMIT 20`, child.id
    );
    return {
      objections: rows.map((o) => ({
        id: o.id, taskTitle: o.title, subject: o.subject, status: o.status,
        reason: o.reason, askedAt: o.created_at,
        childText: o.status === 'pending'
          ? '我把这句话带过去了，等回复。你先按原来的顺序做，或者先做别的都行。'
          : o.child_reply || '这次先按原来的来，下次再商量。'
      })),
      note: '家长回复后，这里只给你一句能听懂的解释，不是一个冷冰冰的“已修改”。'
    };
  });

  router.post('/api/child/tasks/:id/negotiate', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const task = await get('SELECT * FROM tasks WHERE id = ? AND child_id = ?', ctx.params.id, child.id);
    if (!task) throw notFound('没有这张任务卡');
    const q = await quotaOf(child.id);
    if (q.negotiated_used >= q.negotiate_limit) throw badRequest('今天的讲价次数用完了，还能商量，但不能自动调整。', 'quota_exhausted');
    const item = String(ctx.body.item || '');
    const allowed = NEGOTIABLE.find((n) => n.item === item && n.negotiable);
    if (!allowed) throw badRequest('这一项不在可让清单里，不能讲价。', 'not_negotiable');

    let note = '';
    if (item === '单项用时') {
      const delta = Math.max(-NEGOTIATION_POLICY.timeFlexMinutes, Math.min(NEGOTIATION_POLICY.timeFlexMinutes, Number(ctx.body.minutes) || 5));
      const next = Math.max(3, Number(task.est_minutes) + delta);
      await run('UPDATE tasks SET est_minutes = ?, planned_by = ? WHERE id = ?', next, 'child', task.id);
      note = `单项用时调了 ${delta > 0 ? '+' : ''}${delta} 分钟，现在是 ${next} 分钟。`;
    } else if (item === '完成方式') {
      const mode = String(ctx.body.mode || '换成口算').slice(0, 40);
      await run('UPDATE tasks SET note = ?, planned_by = ? WHERE id = ?', mode, 'child', task.id);
      note = `完成方式换成：${mode}。`;
    } else if (item === '拆分粒度') {
      const count = Math.max(2, Math.min(NEGOTIATION_POLICY.maxSegments, Number(ctx.body.segments) || 2));
      await run('UPDATE tasks SET segments = ?, planned_by = ? WHERE id = ?', JSON.stringify(splitSegments(task, count)), 'child', task.id);
      note = `这项拆成 ${count} 段，中间可以歇一次。`;
    } else if (item === '休息节奏') {
      const mins = Math.max(1, Math.min(15, Number(ctx.body.restMinutes) || 5));
      await run('UPDATE tasks SET note = ?, planned_by = ? WHERE id = ?', `休息 ${mins} 分钟后再回来`, 'child', task.id);
      note = `休息节奏调成：写一会儿，歇 ${mins} 分钟再回来。`;
    } else if (item === '任务顺序') {
      note = '顺序已经按你刚才挪的来，可以反复改。';
    } else {
      throw badRequest('这项暂时没有可调整的选项', 'not_supported');
    }
    await run('UPDATE quotas SET negotiated_used = negotiated_used + 1 WHERE id = ?', q.id);
    await emitLink({
      linkId: 'L03', from: 'E0', to: 'E3→E1', event: 'objection.negotiated',
      payload: { childId: child.id, taskId: task.id, item }, idempotencyKey: `nego_${task.id}_${Date.now()}`
    });
    await notify({
      familyId: child.family_id, childId: child.id, audience: 'parent',
      kind: 'objection.pending', title: '协商调整请求', body: `${task.title}：${note}`,
      level: 'info', payload: { taskId: task.id, item }, emit: false
    });
    return {
      ok: true, note, task: await get('SELECT * FROM tasks WHERE id = ?', task.id),
      quota: { used: q.negotiated_used + 1, limit: q.negotiate_limit, left: Math.max(0, q.negotiate_limit - q.negotiated_used - 1) }
    };
  });

  /* -------------------------------- 虚拟书房 -------------------------------- */
  const roomOf = async (childId) => (await all('SELECT * FROM room_items WHERE child_id = ? ORDER BY created_at ASC', childId))
    .map((r) => ({ ...r, pos: r.pos ? JSON.parse(r.pos) : null }));

  router.get('/api/child/room', async (ctx) => {
    const child = await resolveChild(ctx, ctx.query);
    const items = await roomOf(child.id);
    return {
      mode: '2d_fallback',
      items,
      unlocked: items.filter((i) => i.unlocked).length,
      placed: items.filter((i) => i.placed).length,
      note: '手机绕房间拍一圈会生成同一套布局；本机原型用 2D 书房插画呈现，解锁数据一致。'
    };
  });

  router.post('/api/child/room/scan', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    if (!(await roomOf(child.id)).length) {
      for (const [kind, label, x, y, unlocked, cost] of [
        ['lamp', '小台灯', 22, 18, 1, 2], ['plant', '绿植', 78, 20, 1, 2],
        ['desk', '书桌', 50, 55, 1, 0], ['shelf', '书架', 85, 58, 0, 3],
        ['rug', '地毯', 50, 82, 0, 3]
      ]) {
        await run(`INSERT INTO room_items (id, child_id, kind, label, pos, unlocked, placed, cost, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          uid('ri_'), child.id, kind, label, JSON.stringify({ x, y }), unlocked, kind !== 'shelf' && kind !== 'rug' ? 1 : 0, cost, nowIso());
      }
    }
    return { ok: true, mode: '2d_fallback', items: await roomOf(child.id), note: '已在本地生成布局，没有上传房间照片。' };
  });

  router.post('/api/child/room/:id/place', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const item = await get('SELECT * FROM room_items WHERE id = ? AND child_id = ?', ctx.params.id, child.id);
    if (!item) throw notFound('没有这件书房物品');
    if (!item.unlocked && ctx.body.unlock !== true) throw badRequest('先完成任务攒够专注币，再解锁它。', 'room_locked');
    if (!item.unlocked && Number(item.cost) > 0) {
      const balance = (await rewardState(child.id)).coins;
      if (balance < Number(item.cost)) throw badRequest(`还差 ${Number(item.cost) - balance} 枚专注币`, 'room_poor');
      await run('INSERT INTO coin_ledger (id, child_id, delta, reason, balance_after, ts) VALUES (?, ?, ?, ?, ?, ?)',
        uid('cl_'), child.id, -Number(item.cost), `书房解锁·${item.label}`, balance - Number(item.cost), nowIso());
      await run('UPDATE room_items SET unlocked = 1 WHERE id = ?', item.id);
    }
    await run('UPDATE room_items SET placed = ? WHERE id = ?', ctx.body.placed === false ? 0 : 1, item.id);
    return { ok: true, item: await get('SELECT * FROM room_items WHERE id = ?', item.id), items: await roomOf(child.id) };
  });

  /** 20% 自由额度：提前做完可换晚开始或周末多玩 */
  router.post('/api/child/free-quota/redeem', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    const plan = await planOf(child.id);
    const totalFree = plan ? Math.round(Number(plan.total_minutes) * Number(plan.free_ratio || 0.2)) : 0;
    const used = Number((await get('SELECT COALESCE(SUM(minutes),0) AS n FROM free_redemptions WHERE child_id = ? AND date = ?', child.id, today()))?.n || 0);
    const kind = ctx.body.kind === 'weekend_20' ? 'weekend_20' : 'late_start_10';
    const minutes = kind === 'weekend_20' ? 20 : 10;
    if (totalFree - used < minutes) throw badRequest('今天的自由额度还不够，先专心攒一会儿。', 'free_quota_short');
    await run('INSERT INTO free_redemptions (id, child_id, date, kind, minutes, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      uid('fqr_'), child.id, today(), kind, minutes, 'used', nowIso());
    return {
      ok: true,
      kind,
      minutes,
      left: totalFree - used - minutes,
      note: kind === 'weekend_20' ? '周末多玩二十分钟，记在自由额度里。' : '明早可以晚十分钟开始，先睡够。'
    };
  });

  /* --------------------------------- 专注奖励 -------------------------------- */
  router.get('/api/child/coins/formula', async (ctx) => {
    const child = await resolveChild(ctx, ctx.query);
    return coinFormula(child.id, ctx.query.date || today());
  });

  router.get('/api/child/rewards', async (ctx) => {
    const child = await resolveChild(ctx, ctx.query);
    return rewardState(child.id);
  });

  router.post('/api/child/rewards/redeem', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    return redeemReward(child.id, ctx.body.rewardId);
  });

  router.post('/api/child/rewards/use', async (ctx) => {
    const child = await resolveChild(ctx, ctx.body);
    return useReward(child.id, ctx.body.id);
  });
}
