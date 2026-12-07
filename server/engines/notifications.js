/** 消息中心：只推结构化事件，不推私人区内容，也不推影像/音频/笔迹。 */
import { all, get, run } from '../db/index.js';
import { uid, nowIso } from '../lib/http.js';
import { emitLink } from './compliance.js';

const LINK_OF = {
  'task.completed': { linkId: 'L04', event: 'task.completed' },
  'objection.pending': { linkId: 'L03', event: 'objection.pending' },
  'objection.replied': { linkId: 'L03', event: 'objection.reply' },
  'mood.care': { linkId: 'L10', event: 'mood.care' },
  'report.ready': { linkId: 'L05', event: 'report.weekly' },
  'device.alert': { linkId: 'L09', event: 'device.alert' },
  'subscription.changed': { linkId: 'L12', event: 'subscription.sync' },
  'content.updated': { linkId: 'L11', event: 'content.sync' }
};

export async function notify({
  familyId = null, childId = null, audience = 'parent', kind = 'info',
  title = '', body = '', level = 'info', payload = null, emit = true
}) {
  const id = uid('nt_');
  await run(
    `INSERT INTO notifications (id, family_id, child_id, audience, kind, title, body, level, payload, read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    id, familyId, childId, audience, kind, title, body, level, payload ? JSON.stringify(payload) : null, nowIso()
  );
  const mapping = LINK_OF[kind];
  if (emit && mapping && childId) {
    await emitLink({
      linkId: mapping.linkId,
      to: audience === 'parent' ? 'E3→E1' : 'E3→E0',
      event: mapping.event,
      payload: { childId, kind, notificationId: id, ...(payload || {}) },
      level: 'L1',
      idempotencyKey: `notice_${id}`
    });
  }
  return get('SELECT * FROM notifications WHERE id = ?', id);
}

export async function notificationsOf(audience, childIds, limit = 30) {
  if (!childIds.length) return [];
  const marks = childIds.map(() => '?').join(',');
  return (await all(
    `SELECT * FROM notifications WHERE audience = ? AND child_id IN (${marks})
      ORDER BY created_at DESC LIMIT ?`, audience, ...childIds, Math.min(Number(limit) || 30, 100)
  )).map((n) => ({ ...n, payload: n.payload ? JSON.parse(n.payload) : null }));
}

export async function markNotificationRead(id, audience) {
  const row = await get('SELECT * FROM notifications WHERE id = ? AND audience = ?', id, audience);
  if (!row) return null;
  await run('UPDATE notifications SET read = 1 WHERE id = ?', row.id);
  return get('SELECT * FROM notifications WHERE id = ?', row.id);
}
