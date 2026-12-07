/**
 * 专注币发放引擎（coin-v2）
 *
 * 公式与参数全部来自 domain.js 的 COIN_RULES；只加不扣，不按人比较。
 * 输入只有 L1 结构化数据：专注分钟、暂停次数、走神等级、坐姿采样、任务完成、当天计划归属。
 */
import { all, get, run, transaction } from '../db/index.js';
import { COIN_RULES } from '../config/domain.js';
import { localDate, nowIso, uid } from '../lib/http.js';
import { emitLink } from './compliance.js';

const balanceOf = async (childId) => Number((await get(
  'SELECT balance_after FROM coin_ledger WHERE child_id = ? ORDER BY ts DESC, rowid DESC LIMIT 1', childId
))?.balance_after || 0);

const issuedFor = async (childId, date, sessionId) => Number((await get(
  sessionId
    ? 'SELECT COALESCE(SUM(delta),0) AS n FROM coin_issuances WHERE child_id = ? AND session_id = ?'
    : 'SELECT COALESCE(SUM(delta),0) AS n FROM coin_issuances WHERE child_id = ? AND date = ?',
  ...(sessionId ? [childId, sessionId] : [childId, date])
))?.n || 0);

async function postureOf(sessionId) {
  const rows = await all('SELECT remind_level FROM posture_samples WHERE session_id = ?', sessionId);
  const pass = rows.filter((r) => Number(r.remind_level) === 0).length;
  return { samples: rows.length, rate: rows.length ? Math.round((pass / rows.length) * 100) : 0 };
}

async function planBonusEligible(childId, date) {
  const plan = await get('SELECT authority FROM daily_plans WHERE child_id = ? AND date = ?', childId, date);
  return Boolean(plan && /child/i.test(String(plan.authority || '')));
}

async function planBonusIssued(childId, date) {
  return Boolean(await get('SELECT id FROM coin_issuances WHERE child_id = ? AND date = ? AND plan_bonus > 0 LIMIT 1', childId, date));
}

/** 计算某次专注的应发结果；finalize=false 时只发已确定的基础块。 */
export async function computeAward(session, childId, { completed = false, finalize = false } = {}) {
  const r = COIN_RULES;
  const minutes = Math.max(0, Number(session.focused_minutes || 0));
  const events = Array.isArray(session.distraction_events)
    ? session.distraction_events
    : JSON.parse(session.distraction_events || '[]');
  const heavy = events.filter((e) => e?.tier === 'heavy').length;
  const pauses = Math.max(0, Number(session.pauses || 0));
  const posture = await postureOf(session.id);
  const date = session.date || localDate();

  const base = Math.min(Math.floor(minutes / r.perBlockMinutes), r.maxBaseBlocks);
  const duration = Math.min(Math.floor(Math.max(0, minutes - r.perBlockMinutes) / r.durationStepMinutes), r.maxDurationBonus);
  const continuity = base >= 1 && pauses <= r.continuityMaxPauses && heavy <= r.continuityMaxHeavy ? 1 : 0;
  const postureBonus = posture.samples >= r.postureMinSamples && posture.rate >= r.postureThreshold ? 1 : 0;
  const completionBonus = completed ? r.completionBonus : 0;
  const planBonus = finalize && await planBonusEligible(childId, date) && !(await planBonusIssued(childId, date)) ? r.planBonus : 0;
  const rawTotal = base + duration + continuity + postureBonus + completionBonus + planBonus;

  const todayIssued = await issuedFor(childId, date);
  const remaining = Math.max(0, r.dailyCap - todayIssued);
  const payable = Math.min(rawTotal, remaining);
  const target = Math.min(finalize ? payable : base, remaining);
  const already = await issuedFor(childId, date, session.id);
  const delta = Math.max(0, target - already);

  return {
    formulaVersion: r.version,
    date,
    focusedMinutes: Math.round(minutes * 10) / 10,
    pauses,
    heavyDistractions: heavy,
    postureSamples: posture.samples,
    postureRate: posture.rate,
    completed: Boolean(completed),
    base,
    durationBonus: duration,
    continuityBonus: continuity,
    postureBonus,
    completionBonus,
    planBonus,
    rawTotal,
    dailyCap: r.dailyCap,
    todayIssued,
    remaining: Math.max(0, remaining - delta),
    alreadyIssued: already,
    delta
  };
}

const reasonOf = (a) => [
  `基础${a.base}`, `加时${a.durationBonus}`, `连贯${a.continuityBonus}`,
  `坐姿${a.postureBonus}`, `完成${a.completionBonus}`, `计划${a.planBonus}`
].join('+') + `（${a.focusedMinutes}分钟/坐姿${a.postureRate}%）`;

/** 结算并写账；同一会话重复调用不会重复发放。 */
export async function issueForSession(session, childId, { completed = false, finalize = false } = {}) {
  if (!session || !childId) return null;
  const a = await computeAward(session, childId, { completed, finalize });
  if (a.delta <= 0) return { delta: 0, award: a };

  const ts = nowIso();
  const balance = await balanceOf(childId) + a.delta;
  const id = uid('ci_');
  await transaction(async () => {
    await run(
      'INSERT INTO coin_ledger (id, child_id, delta, reason, balance_after, ts) VALUES (?, ?, ?, ?, ?, ?)',
      uid('cl_'), childId, a.delta, reasonOf(a), balance, ts
    );
    await run(
      `INSERT INTO coin_issuances
        (id, child_id, session_id, date, formula_version, reason, focused_minutes, pauses, heavy_distractions,
         posture_samples, posture_rate, completed, base_coins, duration_bonus, continuity_bonus,
         posture_bonus, completion_bonus, plan_bonus, delta, balance_after, breakdown, ts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, childId, session.id, a.date, a.formulaVersion, reasonOf(a), a.focusedMinutes, a.pauses, a.heavyDistractions,
      a.postureSamples, a.postureRate, a.completed ? 1 : 0, a.base, a.durationBonus, a.continuityBonus,
      a.postureBonus, a.completionBonus, a.planBonus, a.delta, balance, JSON.stringify(a), ts
    );
    await run('UPDATE focus_sessions SET coins = ? WHERE id = ?', a.alreadyIssued + a.delta, session.id);
  });
  await emitLink({
    linkId: 'L04', from: 'E0', to: 'E3', event: 'coin.issued',
    payload: { childId, delta: a.delta, sessionId: session.id, version: a.formulaVersion },
    idempotencyKey: `coin_${id}`
  });
  return { delta: a.delta, balance, award: a };
}

/** 孩子端展示：规则、今日数据、当前会话预估、最近发放明细。 */
export async function coinFormula(childId, date = localDate()) {
  const rules = COIN_RULES;
  const focused = Number((await get(
    'SELECT COALESCE(SUM(focused_minutes),0) AS n FROM focus_sessions WHERE child_id = ? AND date = ?', childId, date
  ))?.n || 0);
  const issued = await issuedFor(childId, date);
  const sessions = await all(
    'SELECT id, focused_minutes, pauses, distraction_events, state, coins FROM focus_sessions WHERE child_id = ? AND date = ? ORDER BY started_at DESC LIMIT 8',
    childId, date
  );
  const latest = sessions.find((s) => s.state === 'running') || sessions[0];
  const preview = latest ? await computeAward({ ...latest, date }, childId, { completed: true, finalize: true }) : null;
  const history = (await all(
    'SELECT delta, reason, breakdown, ts FROM coin_issuances WHERE child_id = ? AND date = ? ORDER BY ts DESC LIMIT 8',
    childId, date
  )).map((row) => {
    let detail = null;
    try { detail = JSON.parse(row.breakdown || 'null'); } catch { /* 旧数据忽略 */ }
    return { delta: row.delta, reason: row.reason, ts: row.ts, detail };
  });
  return {
    version: rules.version,
    totalFormula: rules.totalFormula,
    note: rules.note,
    items: rules.items,
    today: {
      date,
      focusedMinutes: Math.round(focused * 10) / 10,
      issued,
      cap: rules.dailyCap,
      remaining: Math.max(0, rules.dailyCap - issued)
    },
    preview,
    sessions: sessions.map((s) => ({
      id: s.id,
      focusedMinutes: Number(s.focused_minutes || 0),
      state: s.state,
      coins: Number(s.coins || 0)
    })),
    history
  };
}

/** 演示账号：按同一套公式补当天专注结算，不写死余额。 */
export async function issueDemoDailyCoins(childId) {
  const date = localDate();
  const rows = await all(
    "SELECT * FROM focus_sessions WHERE child_id = ? AND date = ? AND state = 'done' ORDER BY started_at ASC",
    childId, date
  );
  for (const row of rows) await issueForSession(row, childId, { completed: true, finalize: true });
}
