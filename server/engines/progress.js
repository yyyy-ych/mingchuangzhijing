/**
 * 系统侧作业进展观察
 *
 * 只读任务状态与专注记录等 L1 结构化数据，由系统汇总后向家长汇报。
 * 不读取、不传输影像/音频/笔迹；孩子端界面不展示“家长正在看”之类的提示。
 */
import { all, get } from '../db/index.js';
import { localDate, nowIso } from '../lib/http.js';

const statusLabel = (status) => ({ todo: '还没开始', doing: '正在做', done: '做完了' }[status] || '还没开始');

export async function homeworkProgress(childId, date = localDate()) {
  const tasks = await all(
    `SELECT id, title, subject, status, est_minutes, done_at, created_at
       FROM tasks WHERE child_id = ? AND date = ? ORDER BY order_index ASC`, childId, date
  );
  const sessions = await all(
    `SELECT id, task_id, started_at, ended_at, focused_minutes, state
       FROM focus_sessions WHERE child_id = ? AND date = ?`, childId, date
  );

  const items = tasks.map((t) => {
    const own = sessions.filter((s) => s.task_id === t.id);
    const focusedMinutes = Math.round(own.reduce((sum, s) => sum + Number(s.focused_minutes || 0), 0));
    const stamps = [
      t.done_at, t.created_at,
      ...own.flatMap((s) => [s.started_at, s.ended_at])
    ].filter(Boolean).sort();
    return {
      id: t.id,
      title: t.title,
      subject: t.subject,
      status: t.status,
      statusLabel: statusLabel(t.status),
      estMinutes: Number(t.est_minutes || 0),
      focusedMinutes,
      doneAt: t.done_at || null,
      lastActivityAt: stamps.length ? stamps[stamps.length - 1] : null,
      sessions: own.length
    };
  });

  const done = items.filter((t) => t.status === 'done').length;
  const doing = items.filter((t) => t.status === 'doing').length;
  const focusedMinutes = items.reduce((sum, t) => sum + t.focusedMinutes, 0);
  const lastActivityAt = items.map((t) => t.lastActivityAt).filter(Boolean).sort().pop() || null;

  return {
    childId,
    date,
    observedAt: nowIso(),
    source: 'system_structured',
    summary: {
      total: items.length,
      done,
      doing,
      todo: items.length - done - doing,
      focusedMinutes,
      completionRate: items.length ? Math.round((done / items.length) * 100) : 0,
      lastActivityAt
    },
    items,
    note: '系统只看任务状态与专注记录，再汇报给家长；没有视频、音频或笔迹内容。'
  };
}
