import { createHmac, scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { all, get } from '../db/index.js';
import { forbidden, unauthorized } from './http.js';

const SECRET = process.env.XUECANG_SECRET || 'mingchuang-xuecang-dev-secret-2026';
const TTL_MS = 12 * 60 * 60 * 1000;

const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

function sign(payload) {
  return createHmac('sha256', SECRET).update(payload).digest('base64url');
}

export function issueToken(user) {
  const payload = b64({ uid: user.id, role: user.role, exp: Date.now() + TTL_MS });
  return `${payload}.${sign(payload)}`;
}

/** 新密码存 scrypt 哈希（h1:salt:hash）；演示种子账号的明文密码仍可登录（渐进迁移）。 */
export function hashPin(pin) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(String(pin), salt, 32).toString('hex');
  return `h1:${salt}:${hash}`;
}

export function verifyPin(user, input) {
  const pin = String(user.pin || '');
  if (pin.startsWith('h1:')) {
    const [, salt, hash] = pin.split(':');
    if (!salt || !hash) return false;
    const test = scryptSync(String(input), salt, 32).toString('hex');
    return test.length === hash.length && timingSafeEqual(Buffer.from(test), Buffer.from(hash));
  }
  return pin === String(input || '');
}

export function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expect = sign(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export async function authenticate(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const data = verifyToken(token);
  if (!data) return null;
  // 维修人员独立于 users 表，token 里 role=repairer 时查 repairers 台账
  if (data.role === 'repairer') {
    const rp = await get('SELECT * FROM repairers WHERE id = ?', data.uid);
    if (!rp) return null;
    return { ...rp, role: 'repairer', pin: undefined };
  }
  const user = await get('SELECT * FROM users WHERE id = ?', data.uid);
  if (!user) return null;
  return { ...user, pin: undefined };
}

export async function requireUser(ctx) {
  if (!ctx.user) throw unauthorized();
  return ctx.user;
}

export async function requireRole(ctx, ...roles) {
  const user = await requireUser(ctx);
  if (!roles.includes(user.role)) throw forbidden('这个入口只对' + roles.map((r) => ({ child: '孩子', parent: '家长', admin: '运营' }[r] || r)).join('/') + '开放');
  return user;
}

export async function requireScope(ctx, ...scopes) {
  const user = await requireUser(ctx);
  const scope = user.role_scope || 'admin';
  if (!scopes.includes(scope)) throw forbidden('当前管理视角无此权限');
  return user;
}

/** 家长默认管理同家庭内的全部孩子；新加入的家长账号自动获得同样权限。 */
export async function childrenOfParent(parentId) {
  const parent = await get('SELECT family_id FROM users WHERE id = ?', parentId);
  if (!parent || !parent.family_id) return [];
  return all(
    `SELECT * FROM users WHERE family_id = ? AND role = 'child' ORDER BY grade ASC, name ASC`, parent.family_id
  );
}

/** 家长可以预览孩子端；孩子只能看自己 */
export async function resolveChild(ctx, query = {}) {
  const user = await requireUser(ctx);
  if (user.role === 'child') return get('SELECT * FROM users WHERE id = ?', user.id);
  const cid = query.child_id || query.childId;
  if (cid) {
    const child = await get('SELECT * FROM users WHERE id = ? AND role = ?', cid, 'child');
    if (!child) throw unauthorized('没有这个孩子');
    if (user.role === 'parent') {
      const linked = (await childrenOfParent(user.id)).some((c) => c.id === child.id);
      if (!linked) throw forbidden('这个孩子不在你的管理范围内');
    }
    return child;
  }
  const first = user.role === 'parent' ? (await childrenOfParent(user.id))[0] : null;
  if (!first) throw unauthorized('你还没有管理中的孩子');
  return first;
}
