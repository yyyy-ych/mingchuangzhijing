import { all, get, run, transaction } from '../db/index.js';
import { localDate, nowIso, uid } from '../lib/http.js';
import { REWARDS, REWARD_UNLOCK_MINUTES } from '../config/domain.js';
import { emitLink } from './compliance.js';
import { coinFormula, issueDemoDailyCoins } from './coins.js';

/** 跨日期后补一条当天的演示专注记录，避免奖励页永远是锁住的。 */
export function ensureDailyRewards() {
  const kids = all("SELECT id FROM users WHERE role = 'child'");
  for (const kid of kids) {
    const has = get('SELECT id FROM focus_sessions WHERE child_id = ? AND date = ?', kid.id, localDate());
    if (has) continue;
    const at = nowIso();
    run(
      `INSERT INTO focus_sessions
        (id, child_id, task_id, date, started_at, ended_at, planned_minutes, focused_minutes, state, coins, pauses, distraction_events, rest_invites)
       VALUES (?, ?, NULL, ?, ?, ?, 25, 25, 'done', 0, 0, '[]', 0)`,
      uid('fs_'), kid.id, localDate(), at, at
    );
    issueDemoDailyCoins(kid.id);
  }
}

const balanceOf = (childId) => Number(get(
  'SELECT balance_after FROM coin_ledger WHERE child_id = ? ORDER BY ts DESC, rowid DESC LIMIT 1', childId
)?.balance_after || 0);

const focusedOf = (childId) => Number(get(
  'SELECT COALESCE(SUM(focused_minutes), 0) AS n FROM focus_sessions WHERE child_id = ? AND date = ?',
  childId, localDate()
)?.n || 0);

function activeOf(childId) {
  const row = get(
    `SELECT * FROM reward_redemptions
      WHERE child_id = ? AND used_at IS NULL AND expires_at > ?
      ORDER BY ts DESC LIMIT 1`,
    childId, nowIso()
  );
  if (!row) return null;
  const reward = REWARDS.find((r) => r.id === row.reward_id);
  return reward ? {
    id: row.id, rewardId: row.reward_id, kind: reward.kind, title: reward.title,
    scenes: reward.scenes || null, rounds: reward.rounds || null,
    ts: row.ts, expiresAt: row.expires_at, reward
  } : null;
}

export function rewardState(childId) {
  const coins = balanceOf(childId);
  const focusedMinutes = Math.round(focusedOf(childId));
  const active = activeOf(childId);
  return {
    coins,
    focusedMinutes,
    unlockMinutes: REWARD_UNLOCK_MINUTES,
    unlocked: focusedMinutes >= REWARD_UNLOCK_MINUTES,
    active,
    formula: coinFormula(childId),
    catalog: REWARDS.map((r) => ({
      id: r.id,
      kind: r.kind,
      badge: r.badge,
      title: r.title,
      summary: r.summary,
      cost: r.cost,
      durationSec: r.durationSec,
      affordable: coins >= r.cost,
      available: !active
    }))
  };
}

export function redeemReward(childId, rewardId) {
  const reward = REWARDS.find((r) => r.id === rewardId);
  if (!reward) throw Object.assign(new Error('没有这个奖励'), { status: 404, code: 'reward_not_found' });
  const state = rewardState(childId);
  if (!state.unlocked) {
    throw Object.assign(
      new Error(`今天专注满 ${state.unlockMinutes} 分钟才能兑换奖励`),
      { status: 403, code: 'reward_locked' }
    );
  }
  if (state.active) throw Object.assign(new Error('先看完正在使用的奖励'), { status: 409, code: 'reward_active' });
  if (state.coins < reward.cost) throw Object.assign(new Error(`还差 ${reward.cost - state.coins} 枚专注币`), { status: 403, code: 'reward_poor' });

  const ts = nowIso();
  const expiresAt = new Date(Date.now() + reward.durationSec * 1000).toISOString();
  const nextBalance = state.coins - reward.cost;
  transaction(() => {
    run(
      `INSERT INTO reward_redemptions (id, child_id, reward_id, ts, expires_at, used_at, cost)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      uid('rw_'), childId, reward.id, ts, expiresAt, reward.cost
    );
    run(
      'INSERT INTO coin_ledger (id, child_id, delta, reason, balance_after, ts) VALUES (?, ?, ?, ?, ?, ?)',
      uid('cl_'), childId, -reward.cost, `兑换奖励：${reward.title}`, nextBalance, ts
    );
  });
  emitLink({
    linkId: 'L04', from: 'E0', to: 'E3', event: 'reward.redeem',
    payload: { childId, rewardId: reward.id, kind: reward.kind, cost: reward.cost }
  });
  return rewardState(childId);
}

export function useReward(childId, id) {
  run('UPDATE reward_redemptions SET used_at = ? WHERE id = ? AND child_id = ? AND used_at IS NULL', nowIso(), id, childId);
  return rewardState(childId);
}
