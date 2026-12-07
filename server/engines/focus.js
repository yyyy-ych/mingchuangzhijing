/**
 * 专注陪伴（模块 E）与坐姿提醒（模块 A 的“看/说”部分）
 * 专注度不看脸，看四件事：头歪到哪、离座多久、笔停多长、屏幕点几次。
 * 干预分三档，一档比一档轻；连续提醒三次还没坐正，就不再说了，改成邀请休息。
 */
import { all, get, run } from '../db/index.js';
import { BANDS, ZONE_POLICY } from '../config/domain.js';
import { localDate, nowIso, uid } from '../lib/http.js';
import { build } from './tone.js';
import { issueForSession } from './coins.js';
import { notify } from './notifications.js';

/* 六项坐姿指标（3.1.2），数值只用来判断，不用来打分 */
export const POSTURE_STANDARD = {
  eye_cm: { min: 33, label: '眼睛离纸不少于 33 厘米', unit: 'cm' },
  chest_cm: { min: 6, label: '胸口离桌沿不少于 6 厘米', unit: 'cm' },
  head_deg: { max: 20, label: '头前倾不超过 20 度', unit: '°' },
  shoulder_deg: { max: 5, label: '双肩放平', unit: '°' },
  feet: { equals: 1, label: '双脚着地', unit: '' },
  back_deg: { max: 10, label: '背不歪', unit: '°' },
  lux: { min: 300, max: 500, label: '桌面照度 300—500 勒克斯', unit: 'lx' }
};

export function judgePosture(m) {
  const detail = Object.entries(POSTURE_STANDARD).map(([key, std]) => {
    const v = Number(m[key]);
    let ok = true;
    if (std.min !== undefined) ok = v >= std.min;
    if (ok && std.max !== undefined) ok = v <= std.max;
    if (std.equals !== undefined) ok = v === std.equals;
    return { key, label: std.label, value: v, unit: std.unit, ok };
  });
  const fails = detail.filter((d) => !d.ok);
  return {
    pass: fails.length === 0,
    detail,
    fails,
    // 孩子端永远看不到“坐姿得分”。这里只是内部判断用的等级。
    internalLevel: fails.length === 0 ? 'good' : fails.length <= 1 ? 'light' : fails.length <= 2 ? 'medium' : 'heavy'
  };
}

const sessionState = new Map();

export async function startSession({ childId, taskId, minutes, band, mode = '写作业' }) {
  const existing = await get('SELECT * FROM focus_sessions WHERE child_id = ? AND state != ? ORDER BY started_at DESC LIMIT 1', childId, 'done');
  if (existing) {
    await run('UPDATE focus_sessions SET state = ?, ended_at = ? WHERE id = ?', 'done', nowIso(), existing.id);
  }
  const id = uid('fs_');
  const planned = Math.min(Number(minutes) || 15, band.taskMaxMinutes * 2);
  await run(
    `INSERT INTO focus_sessions (id, child_id, task_id, date, started_at, ended_at, planned_minutes, focused_minutes, state, coins, pauses, distraction_events, rest_invites, mode)
     VALUES (?, ?, ?, ?, ?, NULL, ?, 0, 'running', 0, 0, '[]', 0, ?)`,
    id, childId, taskId || null, localDate(), nowIso(), planned, mode
  );
  if (taskId) await run('UPDATE tasks SET status = ? WHERE id = ? AND status != ?', 'doing', taskId, 'done');
  sessionState.set(id, { remindCount: 0, badStreak: 0, lastTier: null });
  return getSession(id);
}

export const getSession = async (id) => {
  const s = await get('SELECT * FROM focus_sessions WHERE id = ?', id);
  if (!s) return null;
  return {
    ...s,
    distraction_events: JSON.parse(s.distraction_events || '[]'),
    focused_minutes: Number(s.focused_minutes || 0)
  };
};

/** 走神三档（3.5）：轻度只记一笔，中度轻推一下，重度给两个都能接受的选项 */
function distractionTier(band, level, focusedMinutes) {
  if (band.distractionMode === 'accompany') {
    return { tier: 'light', action: '这个年纪扭来扭去不算走神，只记一笔', notify: false };
  }
  if (band.distractionMode === 'post_review') {
    return { tier: level === 'heavy' ? 'heavy' : 'light', action: '高年级过程不打断，只做事后复盘', notify: false, reviewOnly: true };
  }
  if (level === 'heavy' || focusedMinutes >= 5 && level === 'medium') {
    return { tier: 'heavy', action: '小满给两个选项：歇三分钟，或陪你把这一行写完', notify: true, intent: 'distracted' };
  }
  if (level === 'medium') {
    return { tier: 'medium', action: '进度条闪一下，或机械臂把笔轻轻推回来', notify: true, intent: 'distracted' };
  }
  return { tier: 'light', action: '只在任务卡上记一笔', notify: false };
}

export async function tickSession({ sessionId, minutes = 1, metrics, distracted = 'none', band }) {
  const session = await getSession(sessionId);
  if (!session) return null;
  const state = sessionState.get(sessionId) || { remindCount: 0, badStreak: 0, lastTier: null };
  sessionState.set(sessionId, state);

  if (session.state === 'running') {
    await run('UPDATE focus_sessions SET focused_minutes = ? WHERE id = ?', session.focused_minutes + Number(minutes), sessionId);
  }
  const after = await getSession(sessionId);

  const judged = judgePosture(metrics || {});
  await run(
    `INSERT INTO posture_samples (id, session_id, child_id, ts, eye_cm, chest_cm, head_deg, shoulder_deg, feet, back_deg, lux, remind_level, zone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'study')`,
    uid('ps_'), sessionId, session.child_id, nowIso(),
    metrics?.eye_cm ?? 34, metrics?.chest_cm ?? 7, metrics?.head_deg ?? 12,
    metrics?.shoulder_deg ?? 2, metrics?.feet ?? 1, metrics?.back_deg ?? 3,
    metrics?.lux ?? 420, judged.pass ? 0 : 1
  );

  /* 坐姿提醒：一级不打断手，二级轻推，三级邀请休息，三次之后不再说 */
  let reminder = null;
  if (!judged.pass && session.state === 'running') {
    state.badStreak += 1;
    if (state.badStreak >= 3 && state.remindCount >= 3) {
      const line = build(band.key === 'high' ? 'rest_invite' : 'posture_light', {}, band);
      reminder = {
        level: 0, intent: 'rest_invite', text: line.text, tone: line.tone, templateId: line.templateId,
        action: '连续提醒三次还没坐正，不再说了，改成邀请休息',
        stopReminding: true
      };
      await run('UPDATE focus_sessions SET rest_invites = rest_invites + 1 WHERE id = ?', sessionId);
    } else if (state.badStreak >= 2) {
      state.remindCount += 1;
      const line = build('posture_medium', {}, band);
      reminder = {
        level: 2, intent: 'posture_medium', text: line.text, tone: line.tone, templateId: line.templateId,
        action: '桌面投出小箭头，或机械臂轻碰桌沿（不施力）'
      };
    } else {
      state.remindCount += 1;
      const line = build('posture_light', {}, band);
      reminder = {
        level: 1, intent: 'posture_light', text: line.text, tone: line.tone, templateId: line.templateId,
        action: '屏幕角落亮一颗小灯，不打断写字的手'
      };
    }
  } else if (judged.pass) {
    state.badStreak = 0;
  }

  const tier = distractionTier(band, distracted, after.focused_minutes);
  const events = after.distraction_events;
  if (distracted !== 'none') {
    events.push({ ts: nowIso(), tier: tier.tier, action: tier.action });
    await run('UPDATE focus_sessions SET distraction_events = ? WHERE id = ?', JSON.stringify(events), sessionId);
  }

  const coin = await issueForSession(await getSession(sessionId), session.child_id, { completed: false, finalize: false });
  const fresh = await getSession(sessionId);

  let xiaoman = null;
  if (tier.notify && distracted !== 'none') {
    const line = build(tier.intent, {}, band);
    xiaoman = { text: line.text, tone: line.tone, templateId: line.templateId, tier: tier.tier };
  }

  return {
    session: fresh,
    posture: {
      pass: judged.pass,
      detail: judged.detail,
      level: judged.internalLevel,
      remindCount: state.remindCount,
      // 孩子端只看到一句人话，不看到分数
      childLine: judged.pass ? '今天的字比昨天稳' : judged.fails[0]?.label.replace('不少于', '差一点到').replace('不超过', '有点超过')
    },
    reminder,
    distraction: tier,
    coin,
    xiaoman
  };
}

export async function pauseSession(sessionId, resume = false) {
  const s = await getSession(sessionId);
  if (!s) return null;
  if (resume) {
    await run('UPDATE focus_sessions SET state = ? WHERE id = ?', 'running', sessionId);
  } else {
    await run('UPDATE focus_sessions SET state = ?, pauses = pauses + 1 WHERE id = ?', 'paused', sessionId);
  }
  return getSession(sessionId);
}

export async function endSession(sessionId, { completed = true } = {}) {
  const s = await getSession(sessionId);
  if (!s) return null;
  await run('UPDATE focus_sessions SET state = ?, ended_at = ? WHERE id = ?', 'done', nowIso(), sessionId);
  if (completed && s.task_id) {
    await run('UPDATE tasks SET status = ?, done_at = ? WHERE id = ?', 'done', nowIso(), s.task_id);
    const task = await get('SELECT title FROM tasks WHERE id = ?', s.task_id);
    const familyId = (await get('SELECT family_id FROM users WHERE id = ?', s.child_id))?.family_id || null;
    await notify({
      familyId, childId: s.child_id, audience: 'parent', kind: 'task.completed',
      title: '一项作业完成了', body: `${task?.title || '一项任务'}已经完成。`,
      level: 'good', payload: { taskId: s.task_id }
    });
  }
  const coin = await issueForSession(await getSession(sessionId), s.child_id, { completed, finalize: true });
  return { session: await getSession(sessionId), coin };
}

export async function postureStats(childId, date = localDate()) {
  const rows = await all(
    `SELECT p.* FROM posture_samples p JOIN focus_sessions f ON f.id = p.session_id
      WHERE p.child_id = ? AND f.date = ?`, childId, date
  );
  if (!rows.length) return { rate: 0, samples: 0, byMetric: [] };
  const pass = rows.filter((r) => judgePosture(r).pass).length;
  const byMetric = Object.keys(POSTURE_STANDARD).map((key) => {
    const ok = rows.filter((r) => judgePosture(r).detail.find((d) => d.key === key).ok).length;
    return { key, label: POSTURE_STANDARD[key].label, rate: Math.round((ok / rows.length) * 100) };
  });
  return { rate: Math.round((pass / rows.length) * 100), samples: rows.length, byMetric };
}

export async function focusCurve(childId, date = localDate()) {
  const rows = await all(
    `SELECT started_at AS ts, focused_minutes, planned_minutes, state FROM focus_sessions
      WHERE child_id = ? AND date = ? ORDER BY started_at ASC`, childId, date
  );
  return rows.map((r) => ({
    ts: r.ts || null,
    minutes: Number(r.focused_minutes || 0),
    planned: Number(r.planned_minutes || 0)
  }));
}
