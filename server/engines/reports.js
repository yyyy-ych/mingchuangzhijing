/**
 * 家长端报表（模块 H）
 * 只说四件事：今天完成了多少、坐姿达标多少、专注了多久、哪里错了。
 * 周报在四件事之上写三句话，告诉家长今晚可以跟孩子聊什么——不是丢一堆图表让他自己找。
 */
import { all, get } from '../db/index.js';
import { localDate } from '../lib/http.js';
import { focusCurve, postureStats } from './focus.js';
import { rewardState } from './rewards.js';
import { weakPoints } from './hints.js';
import { timeline, zoneTotals } from './zone.js';
import { METRICS, bandOf as bandByGrade } from '../config/domain.js';

const shiftDate = (date, days) => {
  const d = new Date(`${date}T00:00:00+08:00`);
  d.setDate(d.getDate() + days);
  return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
};

const childOf = (id) => get('SELECT * FROM users WHERE id = ?', id);
const bandOfChild = (child) => bandByGrade(child.grade);

const TALK_TOPICS = [
  '今天哪一题是你自己啃出来的？',
  '今天有没有哪一刻特别想放弃，后来是怎么撑过去的？',
  '如果明天只做一件事，你想先做哪一件？',
  '今天语文里你最喜欢哪一句？读给我听听。',
  '你觉得今天的时间安排，哪一段最舒服？'
];

export async function tasksOf(childId, date = localDate()) {
  return (await all('SELECT * FROM tasks WHERE child_id = ? AND date = ? ORDER BY order_index ASC', childId, date))
    .map((t) => ({
      ...t,
      kp_ids: JSON.parse(t.kp_ids || '[]'),
      segments: t.segments ? JSON.parse(t.segments) : null
    }));
}

export async function dailyReport(childId, date = localDate()) {
  const child = await childOf(childId);
  const band = bandOfChild(child);
  const tasks = await tasksOf(childId, date);
  const done = tasks.filter((t) => t.status === 'done');
  const studyMin = Math.round(Number((await get(
    `SELECT COALESCE(SUM(focused_minutes),0) AS m FROM focus_sessions WHERE child_id = ? AND date = ?`,
    childId, date
  ))?.m || 0));
  const yMin = Math.round(Number((await get(
    `SELECT COALESCE(SUM(focused_minutes),0) AS m FROM focus_sessions WHERE child_id = ? AND date = ?`,
    childId, shiftDate(date, -1)
  ))?.m || 0));
  const posture = await postureStats(childId, date);
  const zones = await zoneTotals(childId, date);
  const weak = await weakPoints(childId, 7);
  const topWeak = weak[0];
  const errors = await all(
    `SELECT e.*, k.name AS kp_name FROM error_records e LEFT JOIN knowledge_points k ON k.id = e.kp_id
      WHERE e.child_id = ? AND e.ts >= datetime('now','-7 days') ORDER BY e.ts DESC LIMIT 10`, childId
  );
  const firstDone = done[0];
  const diff = studyMin - yMin;

  const four = [
    { key: 'done', label: '今日完成率', value: `${done.length} / ${tasks.length} 项`, hint: done.length === tasks.length ? '全部完成' : `待完成 ${tasks.length - done.length} 项` },
    { key: 'posture', label: '坐姿达标率', value: `${posture.rate}%`, hint: posture.samples ? `采样 ${posture.samples} 次，六项同时达标计入达标` : '当日无学习区采样' },
    { key: 'focus', label: '今日专注时长', value: `${zones.totals.study} 分钟`, hint: `其中连续专注 ${studyMin} 分钟` }
  ];

  const sentences = [];
  sentences.push(
    firstDone
      ? `${child.name}今天先把${firstDone.subject}做完了，${tasks.length} 项里完成了 ${done.length} 项，学习区累计 ${zones.totals.study} 分钟。`
      : `${child.name}今天完成了 ${done.length} 项，学习区累计 ${zones.totals.study} 分钟。`
  );
  if (topWeak) {
    sentences.push(`${topWeak.name}这周错了 ${topWeak.wrongCount} 次，最常错在「${errors[0]?.wrong_step || '同一步骤反复出现'}」。${topWeak.parentAction.replace('建议', '')}。`);
  } else {
    sentences.push('这周没有反复错的题型，保持就好。');
  }
  sentences.push(`今晚可以问问${child.name}：${TALK_TOPICS[0]}`);

  const pending = await all(
    `SELECT o.*, t.title, t.subject FROM objections o JOIN tasks t ON t.id = o.task_id
      WHERE o.child_id = ? AND o.status = 'pending' ORDER BY o.created_at DESC`, childId
  );

  return {
    date,
    child: { id: child.id, name: child.name, grade: child.grade, avatar: child.avatar },
    band: { key: band.key, label: band.label, identity: band.identity, parentDepth: band.parentDepthLabel },
    four,
    sentences,
    tasks,
    timeline: await timeline(childId, date),
    zones,
    posture,
    focusCurve: await focusCurve(childId, date),
    errors: errors.map((e) => ({
      id: e.id, kpName: e.kp_name, wrongStep: e.wrong_step, ts: e.ts,
      redoDone: Number(e.redo_done) === 1, redoCorrect: Number(e.redo_correct) === 1
    })),
    weakPoints: weak,
    pendingObjections: pending,
    coins: (await rewardState(childId)).coins,
    // 界面刻意不设“今日监控总时长”这种数字（4.7）
    disclaimer: '这里没有“监控总时长”。私人时间只保留一个色块，不可回看、不可追问。'
  };
}

export async function weeklyReport(childId) {
  const child = await childOf(childId);
  const band = bandOfChild(child);
  const today = localDate();
  const from = shiftDate(today, -6);

  const tasks = await all('SELECT * FROM tasks WHERE child_id = ? AND date >= ? AND date <= ?', childId, from, today);
  const done = tasks.filter((t) => t.status === 'done');
  const selfDone = { value: tasks.length ? Math.round((done.length / tasks.length) * 100) : 0, basis: '孩子自己排的顺序' };

  const sessions = await all('SELECT * FROM focus_sessions WHERE child_id = ? AND date >= ?', childId, from);
  const focusMinutes = sessions.map((s) => Number(s.focused_minutes || 0)).sort((a, b) => a - b);
  const median = focusMinutes.length
    ? (focusMinutes.length % 2 ? focusMinutes[(focusMinutes.length - 1) / 2]
      : Math.round((focusMinutes[focusMinutes.length / 2 - 1] + focusMinutes[focusMinutes.length / 2]) / 2))
    : 0;

  const posture = await postureStats(childId, today);
  const objections = await all('SELECT * FROM objections WHERE child_id = ? AND date >= ?', childId, from);
  const resolved = objections.filter((o) => o.status !== 'pending');
  const negoRate = resolved.length
    ? Math.round((resolved.filter((o) => o.status !== 'kept').length / resolved.length) * 100)
    : 0;
  const initiative = Number((await get(
    `SELECT COUNT(*) AS n FROM chat_messages WHERE child_id = ? AND role = 'child' AND substr(ts,1,10) >= ?`, childId, from
  ))?.n || 0);
  const redoDone = Number((await get(
    `SELECT COUNT(*) AS n FROM error_records WHERE child_id = ? AND redo_done = 1`, childId
  ))?.n || 0);
  const redoOk = Number((await get(
    `SELECT COUNT(*) AS n FROM error_records WHERE child_id = ? AND redo_correct = 1`, childId
  ))?.n || 0);
  const zones = await zoneTotals(childId, today);
  const parentVisits = Number((await get(
    `SELECT COUNT(DISTINCT substr(ts,1,10)) AS n FROM audit_logs WHERE role = 'parent' AND action = 'parent.view' AND substr(ts,1,10) >= ?`,
    from
  ))?.n || 0);

  const values = {
    posture_pass: { value: posture.rate, text: `${posture.rate}%` },
    focus_median: { value: median, text: `${median} 分钟` },
    self_done: { value: selfDone.value, text: `${selfDone.value}%` },
    nego_rate: { value: negoRate, text: `${negoRate}%` },
    child_initiative: { value: initiative, text: `${initiative} 次` },
    minutes_saved: { value: null, text: '需要基线周对比' },
    redo_accuracy: { value: redoDone ? Math.round((redoOk / redoDone) * 100) : 0, text: redoDone ? `${Math.round((redoOk / redoDone) * 100)}%` : '还没重做' },
    private_false: { value: zones.privateFalseRate, text: `${zones.privateFalseRate} 次` },
    parent_wau: { value: parentVisits, text: `本周打开 ${parentVisits} 天` }
  };

  const metrics = METRICS.map((m) => ({ ...m, ...values[m.key] }));

  const sentences = [
    `这周${child.name}专注 ${focusMinutes.reduce((a, b) => a + b, 0)} 分钟，单次最长 ${Math.max(0, ...focusMinutes)} 分钟。`,
    objections.length === 0
      ? '这周没有提异议，顺序都是自己排的。'
      : resolved.length === 0
        ? `提了 ${objections.length} 次异议，还在等回复。`
        : `提了 ${objections.length} 次异议，${resolved.filter((o) => o.status !== 'kept').length} 次谈成了，${resolved.some((o) => o.status === 'kept') ? '被拒绝的那次，我们拆成两半完成了' : '顺序基本由他自己定的'}。`,
    `今晚可以聊聊：${TALK_TOPICS[1]}`
  ];

  return {
    week: `${from} ~ ${today}`,
    child: { id: child.id, name: child.name, grade: child.grade },
    band: { key: band.key, label: band.label, parentDepth: band.parentDepthLabel },
    sentences,
    metrics,
    posture,
    zones,
    talkTopics: TALK_TOPICS.slice(0, 3),
    note: '周报只给结论和一条建议。家长参与深度按学段自动切换，往下调的幅度受限，防止把六年级当一年级管。'
  };
}
