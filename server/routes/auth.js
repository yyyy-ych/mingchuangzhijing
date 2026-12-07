import { get, all, run } from '../db/index.js';
import { badRequest, unauthorized, uid } from '../lib/http.js';
import { authenticate, issueToken, hashPin, verifyPin } from '../lib/auth.js';

const publicUser = (u) => ({
  id: u.id, name: u.name, role: u.role, grade: u.grade,
  avatar: u.avatar, familyId: u.family_id, roleScope: u.role_scope || 'admin'
});

async function uniqueFamilyCode() {
  for (let i = 0; i < 8; i++) {
    const code = `MC-${Math.floor(2000 + Math.random() * 7999)}`;
    if (!await get('SELECT id FROM families WHERE code = ?', code)) return code;
  }
  return `MC-${Date.now() % 9000 + 1000}`;
}

async function validateCredentials(username, pin) {
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
    throw badRequest('账号要 3-24 位字母、数字或下划线');
  }
  if (!/^.{4,20}$/.test(pin) || /\s/.test(pin)) {
    throw badRequest('密码要 4-20 位，不能有空格');
  }
  if (await get('SELECT id FROM users WHERE username = ?', username)) {
    throw badRequest('这个账号已经被注册了');
  }
}

export function registerAuth(router) {
  router.post('/api/auth/login', async (ctx) => {
    const username = String(ctx.body.username || '').trim();
    const pin = String(ctx.body.pin || '').trim();
    if (!username || !pin) throw badRequest('要填账号和密码');
    const user = await get('SELECT * FROM users WHERE username = ?', username);
    if (!user || !verifyPin(user, pin)) throw unauthorized('账号或密码不对');
    return { token: issueToken(user), user: publicUser(user) };
  });

  /** 维修人员登录：用 repairers 台账的 username / pin，返回 repairer 身份 token。 */
  router.post('/api/auth/repairer-login', async (ctx) => {
    const username = String(ctx.body.username || '').trim().toLowerCase();
    const pin = String(ctx.body.pin || '').trim();
    if (!username || !pin) throw badRequest('要填账号和密码');
    const rp = await get('SELECT * FROM repairers WHERE username = ?', username);
    if (!rp || !verifyPin(rp, pin)) throw unauthorized('账号或密码不对');
    if (rp.status === 'off') throw unauthorized('该账号已离职停用');
    return {
      token: issueToken({ id: rp.id, role: 'repairer' }),
      user: { id: rp.id, name: rp.name, role: 'repairer', phone: rp.phone, specialty: rp.specialty, status: rp.status }
    };
  });

  /** 家长注册：创建家庭 + 家长账号，注册即登录。 */
  router.post('/api/auth/register', async (ctx) => {
    const name = String(ctx.body.name || '').trim().slice(0, 20);
    const username = String(ctx.body.username || '').trim().toLowerCase();
    const pin = String(ctx.body.pin || '').trim();
    const phone = String(ctx.body.phone || '').trim().slice(0, 20) || null;
    if (!name) throw badRequest('要填称呼，比如「陈女士」');
    await validateCredentials(username, pin);
    const famId = `fam_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
    await run('INSERT INTO families (id, name, code, city, created_at) VALUES (?, ?, ?, ?, ?)',
      famId, `${name}的家`, await uniqueFamilyCode(), null, new Date().toISOString());
    const id = `u_parent_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
    await run(
      `INSERT INTO users (id, family_id, name, role, grade, username, pin, avatar, phone, role_scope, created_at)
       VALUES (?, ?, ?, 'parent', NULL, ?, ?, ?, ?, NULL, ?)`,
      id, famId, name, username, hashPin(pin), name[0], phone, new Date().toISOString()
    );
    const user = await get('SELECT * FROM users WHERE id = ?', id);
    return { ok: true, token: issueToken(user), user: publicUser(user) };
  });

  /** 管理端自助注册：不邀请码、不审批，注册即登录。姓名缺省时用账号名代替。 */
  router.post('/api/auth/admin-register', async (ctx) => {
    const username = String(ctx.body.username || '').trim().toLowerCase();
    const pin = String(ctx.body.pin || '').trim();
    const name = (String(ctx.body.name || '').trim() || username).slice(0, 20);
    const roleScope = ctx.body.roleScope === 'admin' ? 'admin' : 'support';
    await validateCredentials(username, pin);
    const id = `u_admin_${Date.now().toString(36)}${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`;
    await run(
      `INSERT INTO users (id, family_id, name, role, grade, username, pin, avatar, phone, role_scope, created_at)
       VALUES (?, NULL, ?, 'admin', NULL, ?, ?, ?, NULL, ?, ?)`,
      id, name, username, hashPin(pin), name[0], roleScope, new Date().toISOString()
    );
    const user = await get('SELECT * FROM users WHERE id = ?', id);
    await run(
      `INSERT INTO audit_logs (id, actor_id, actor_name, role, action, target, allowed, detail, ip, ts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      uid('au_'), user.id, user.name, user.role, 'admin.self_register', id, 1, roleScope, '127.0.0.1', new Date().toISOString()
    );
    return { ok: true, token: issueToken(user), user: publicUser(user) };
  });

  /** 家长添加孩子：同家庭建孩子账号，自动建立监护关联与同意留档。 */
  router.post('/api/auth/children', async (ctx) => {
    const parent = ctx.user;
    if (!parent || parent.role !== 'parent') throw unauthorized('只有家长登录后才能添加孩子');
    const name = String(ctx.body.name || '').trim().slice(0, 20);
    const username = String(ctx.body.username || '').trim().toLowerCase();
    const pin = String(ctx.body.pin || '').trim();
    const grade = Number(ctx.body.grade);
    if (!name) throw badRequest('给孩子起个名字');
    if (!Number.isInteger(grade) || grade < 1 || grade > 12) throw badRequest('年级要填 1-12');
    await validateCredentials(username, pin);
    const id = `u_child_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
    await run(
      `INSERT INTO users (id, family_id, name, role, grade, username, pin, avatar, phone, role_scope, created_at)
       VALUES (?, ?, ?, 'child', ?, ?, ?, ?, NULL, NULL, ?)`,
      id, parent.family_id, name, grade, username, hashPin(pin), name[0], new Date().toISOString()
    );
    await run(
      `INSERT OR IGNORE INTO parent_child_links (id, family_id, parent_id, child_id, relation, is_primary, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
      `pcl_${parent.id}_${id}`, parent.family_id, parent.id, id,
      String(ctx.body.relation || '家长').slice(0, 20), new Date().toISOString()
    );
    await run(
      `INSERT OR IGNORE INTO consents (id, family_id, child_id, guardian_id, kind, version, agreed_at, channel)
       VALUES (?, ?, ?, ?, 'minor_data_separate_consent', 'v2026-11', ?, '家长端注册')`,
      `consent_${parent.id}_${id}`, parent.family_id, id, parent.id, new Date().toISOString()
    );
    const child = await get('SELECT * FROM users WHERE id = ?', id);
    return { ok: true, child: publicUser(child) };
  });

  /** 家长查看自己家庭里已添加的孩子（含登录账号，方便告知孩子）。 */
  router.get('/api/auth/my-children', async (ctx) => {
    const parent = ctx.user;
    if (!parent || parent.role !== 'parent') throw unauthorized('只有家长可以查看');
    const children = await all(
      `SELECT u.id, u.name, u.grade, u.username, u.avatar, u.created_at,
              (SELECT COUNT(*) FROM tasks t WHERE t.child_id = u.id AND t.date = date('now', '+8 hours')) AS task_count
         FROM users u
        WHERE u.family_id = ? AND u.role = 'child' ORDER BY u.grade ASC, u.name ASC`, parent.family_id
    );
    return { children };
  });

  router.get('/api/auth/me', (ctx) => {
    if (!ctx.user) throw unauthorized();
    if (ctx.user.role === 'repairer') {
      return { user: { id: ctx.user.id, name: ctx.user.name, role: 'repairer', phone: ctx.user.phone, specialty: ctx.user.specialty, status: ctx.user.status } };
    }
    return { user: publicUser(ctx.user) };
  });

  /** 演示账号列表：只返回账号名与身份，绝不返回密码。 */
  router.get('/api/auth/accounts', async () => ({
    accounts: (await all("SELECT username, name, role, grade, avatar, role_scope FROM users ORDER BY CASE role WHEN 'child' THEN 0 WHEN 'parent' THEN 1 ELSE 2 END, grade DESC"))
      .map((a) => ({ ...a, roleScope: a.role_scope || 'admin', hint: a.role === 'child' ? `${a.grade} 年级` : a.role === 'parent' ? '家长' : (a.role_scope === 'support' ? '维修客服' : '平台运营') }))
  }));
}
