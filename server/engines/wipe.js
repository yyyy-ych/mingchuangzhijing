/** 家长一键清空：只清 L1 结构化历史，任务、规则、专注币余额与书房布置保留。 */
import { get, run } from '../db/index.js';

const HISTORY_TABLES = [
  'posture_samples', 'chat_messages', 'hints', 'focus_sessions',
  'zone_segments', 'privacy_events', 'error_records', 'signal_log',
  'notifications', 'free_redemptions'
];

const REPORT_TABLES = ['daily_reports', 'weekly_reports'];

export async function wipeChildHistory(childId) {
  const counts = {};
  for (const table of HISTORY_TABLES) {
    counts[table] = Number((await get(`SELECT COUNT(*) AS n FROM ${table} WHERE child_id = ?`, childId))?.n || 0);
    await run(`DELETE FROM ${table} WHERE child_id = ?`, childId);
  }
  for (const table of REPORT_TABLES) {
    counts[table] = Number((await get(`SELECT COUNT(*) AS n FROM ${table} WHERE child_id = ?`, childId))?.n || 0);
    await run(`DELETE FROM ${table} WHERE child_id = ?`, childId);
  }
  return counts;
}
