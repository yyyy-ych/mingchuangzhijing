import { all, get, run } from '../db/index.js';
import { badRequest, notFound, uid } from '../lib/http.js';
import { requireRole } from '../lib/auth.js';

const audit = async (user, action, target, detail, allowed = 1) => run(
  `INSERT INTO audit_logs (id, actor_id, actor_name, role, action, target, allowed, detail, ip, ts)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  uid('au_'), user.id, user.name, user.role, action, target, allowed, detail, '127.0.0.1', new Date().toISOString()
);

const TICKET_STATUS = ['open', 'processing', 'resolved'];
const ROOM_KINDS = { lamp: '台灯', arm: '机械臂', chair: '智能椅子', desk: '升降桌', cover: '镜头挡片', mic: '麦克风', led: '采集指示灯' };

async function deviceLabel(t) {
  if (t.kind) {
    const room = await get('SELECT name FROM room_devices WHERE id = ?', t.device_id);
    return `${ROOM_KINDS[t.kind] || t.kind} ${room?.name || ''}`.trim();
  }
  const d = await get('SELECT sn FROM devices WHERE id = ?', t.device_id);
  return `学习终端 ${d?.sn || ''}`.trim();
}

export function registerRepairer(router) {
  /** 我的工作台：维修人员信息 + 工单统计。 */
  router.get('/api/repairer/overview', async (ctx) => {
    const me = await requireRole(ctx, 'repairer');
    const tickets = await all('SELECT * FROM tickets WHERE repairer_id = ? ORDER BY created_at DESC', me.id);
    return {
      me: { id: me.id, name: me.name, phone: me.phone, specialty: me.specialty, status: me.status, note: me.note },
      stats: {
        open: tickets.filter((t) => t.status === 'open').length,
        processing: tickets.filter((t) => t.status === 'processing').length,
        resolved: tickets.filter((t) => t.status === 'resolved').length,
        total: tickets.length
      }
    };
  });

  /** 拍照上报：维修人员把现场情况（含图片）上报到管理后台。 */
  router.post('/api/repairer/reports', async (ctx) => {
    const me = await requireRole(ctx, 'repairer');
    const title = String(ctx.body.title || '').trim();
    const body = String(ctx.body.body || '').trim();
    if (!title && !body) throw badRequest('要填写上报标题或说明');
    const image = String(ctx.body.image || '').slice(0, 2_000_000) || null;
    await run('INSERT INTO repairer_reports (id, repairer_id, repairer_name, title, body, image, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      uid('rr_'), me.id, me.name, title, body, image, 'pending', new Date().toISOString());
    await audit(me, 'repairer.report', null, title || body.slice(0, 30));
    return { ok: true };
  });

  /** 我的上报历史。 */
  router.get('/api/repairer/reports', async (ctx) => {
    const me = await requireRole(ctx, 'repairer');
    return { reports: await all('SELECT id, title, body, image, status, created_at FROM repairer_reports WHERE repairer_id = ? ORDER BY created_at DESC', me.id) };
  });

  /** 指派给我的工单（assignee 按维修人员姓名关联）。 */
  router.get('/api/repairer/tickets', async (ctx) => {
    const me = await requireRole(ctx, 'repairer');
    const tickets = await all('SELECT * FROM tickets WHERE repairer_id = ? ORDER BY created_at DESC', me.id);
    return {
      tickets: await Promise.all(tickets.map(async (t) => ({
        ...t,
        deviceLabel: await deviceLabel(t),
        replies: await all('SELECT * FROM ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC', t.id)
      })))
    };
  });

  /** 更新工单状态（open → processing → resolved）。 */
  router.post('/api/repairer/tickets/:id/status', async (ctx) => {
    const me = await requireRole(ctx, 'repairer');
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', ctx.params.id);
    if (!ticket) throw notFound('没有这张工单');
    if (ticket.repairer_id !== me.id) throw badRequest('这张工单没有指派给你');
    const status = ctx.body.status;
    if (!TICKET_STATUS.includes(status)) throw badRequest('状态只能是 open/processing/resolved');
    await run('UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?',
      status, new Date().toISOString(), ticket.id);
    await audit(me, 'ticket.repairer.status', ticket.id, `${ticket.status} → ${status}`);
    return { ok: true, ticket: await get('SELECT * FROM tickets WHERE id = ?', ticket.id) };
  });

  /** 写维修记录（追加到工单回复）。 */
  router.post('/api/repairer/tickets/:id/reply', async (ctx) => {
    const me = await requireRole(ctx, 'repairer');
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', ctx.params.id);
    if (!ticket) throw notFound('没有这张工单');
    if (ticket.repairer_id !== me.id) throw badRequest('这张工单没有指派给你');
    const body = String(ctx.body.body || '').trim();
    if (!body) throw badRequest('要填写维修记录内容');
    await run('INSERT INTO ticket_replies (id, ticket_id, author, role, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      uid('tr_'), ticket.id, me.name, 'repairer', body, new Date().toISOString());
    await audit(me, 'ticket.repairer.reply', ticket.id, body.slice(0, 40));
    return { ok: true, replies: await all('SELECT * FROM ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC', ticket.id) };
  });
}
