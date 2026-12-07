/**
 * 实时数据仿真器：按真实时间的节奏，把设备、三区、专注、对话、告警和工单
 * 持续写成结构化数据。只写 L1/L2，不产生也不上传任何 L0 原始内容。
 */
import { all, get, run } from '../db/index.js';
import { localDate, nowIso, uid } from '../lib/http.js';
import { bandOf } from '../config/domain.js';
import { evaluate, privacyKey } from './zone.js';
import { startSession, tickSession, pauseSession, endSession, getSession } from './focus.js';
import { assertPayloadLevel, emitLink } from './compliance.js';
import { build } from './tone.js';
import { broadcastData } from '../lib/devReload.js';

const INTERVAL = Math.max(3000, Number(process.env.SIM_INTERVAL_MS) || 12000);
let timer = null;
let ticks = 0;
const privacyTimers = new Map();

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const chance = (p) => Math.random() < p;
const shanghaiHour = () => Number(new Date(Date.now() + 8 * 3600e3).toISOString().slice(11, 13));

function phase() {
  const h = shanghaiHour();
  if (h >= 18 && h < 22) return 'evening';
  if (h >= 7 && h < 18) return 'day';
  return 'night';
}

async function emit(opts) {
  assertPayloadLevel(opts.payload || {});
  await emitLink({ ...opts, level: opts.level || 'L1', idempotencyKey: uid('sim_') });
}

async function childrenWithDevice() {
  return all(`
    SELECT u.id, u.grade, u.name, d.id AS device_id
    FROM users u JOIN devices d ON d.bound_child_id = u.id
    WHERE u.role = 'child' AND d.active_state = 'active'
  `);
}

async function heartbeat() {
  const devices = await all("SELECT * FROM devices WHERE active_state = 'active'");
  for (const dev of devices) {
    if (dev.status === 'online') {
      await run('UPDATE devices SET last_seen = ? WHERE id = ?', nowIso(), dev.id);
      if (chance(0.025)) {
        await run("UPDATE devices SET status = 'offline' WHERE id = ?", dev.id);
        await run(
          `INSERT INTO alerts (id, device_id, level, code, message, ts, ack) VALUES (?, ?, 'warn', 'HEARTBEAT_LOST', ?, ?, 0)`,
          uid('al_'), dev.id, '心跳超过一分钟未到达，设备已离线', nowIso()
        );
        await emit({ linkId: 'L09', from: 'E0', to: 'E3→E2', event: 'device.alert', payload: { deviceId: dev.id, code: 'HEARTBEAT_LOST', level: 'warn' } });
      }
    } else if (chance(0.07)) {
      await run("UPDATE devices SET status = 'online', last_seen = ? WHERE id = ?", nowIso(), dev.id);
      await emit({ linkId: 'L09', from: 'E0', to: 'E3', event: 'device.online', payload: { deviceId: dev.id, status: 'online' } });
    }
  }
}

async function zoneTick() {
  // 过滤在线设备（异步判断）
  const onlineFiltered = [];
  for (const c of await childrenWithDevice()) {
    const dev = await get('SELECT status FROM devices WHERE id = ?', c.device_id);
    if (dev?.status === 'online') onlineFiltered.push(c);
  }
  if (!onlineFiltered.length) return;
  const child = pick(onlineFiltered);
  const band = bandOf(Number(child.grade) || 3);
  const p = phase();

  if (privacyTimers.has(child.id)) {
    if (Date.now() >= privacyTimers.get(child.id)) {
      await privacyKey(child.id, false, band);
      privacyTimers.delete(child.id);
      await emit({ linkId: 'L10', from: 'E0', to: 'E3→E1', event: 'privacy.event', payload: { childId: child.id, event: 'off' } });
    }
    return;
  }

  if (chance(p === 'evening' ? 0.035 : 0.01)) {
    await privacyKey(child.id, true, band);
    privacyTimers.set(child.id, Date.now() + (60 + Math.floor(Math.random() * 120)) * 1000);
    await emit({ linkId: 'L10', from: 'E0', to: 'E3→E1', event: 'privacy.event', payload: { childId: child.id, event: 'on' } });
    return;
  }

  const study = phase() === 'evening' ? chance(0.76) : phase() === 'day' ? chance(0.2) : chance(0.03);
  const signals = study
    ? {
        position: chance(0.94) ? 'desk' : 'away',
        posture: chance(0.82) ? 'upright' : chance(0.7) ? 'leaning' : 'upright',
        ink: chance(0.88),
        screen: 'study',
        sound: 'environment',
        plan: chance(0.85),
        activity: null
      }
    : {
        position: chance(0.7) ? 'away' : 'desk',
        posture: 'upright',
        ink: false,
        screen: chance(0.2) ? 'entertainment' : 'off',
        sound: chance(0.5) ? 'quiet' : 'environment',
        plan: false,
        activity: chance(0.08) ? pick(['journal', 'drawing', 'craft']) : null
      };

  const out = await evaluate({ childId: child.id, deviceId: child.device_id, signals, persist: true });
  if (out.zone === 'study') {
    await emit({
      linkId: 'L04', from: 'E0', to: 'E3→E1', event: 'focus.metrics',
      payload: { childId: child.id, zone: out.zone, mode: out.mode, score: out.score, positives: out.positives }
    });
  }
}

async function sessionTick() {
  const running = await all("SELECT * FROM focus_sessions WHERE state IN ('running', 'paused')");
  if (running.length) {
    const s = pick(running);
    const grade = Number((await get('SELECT grade FROM users WHERE id = ?', s.child_id))?.grade) || 3;
    const band = bandOf(grade);
    if (chance(0.08)) {
      await pauseSession(s.id, s.state === 'paused');
      return;
    }
    const good = chance(0.78);
    const metrics = {
      eye_cm: good ? 35 : 29, chest_cm: good ? 8 : 4, head_deg: good ? 12 : 24,
      shoulder_deg: good ? 2 : 9, feet: good ? 1 : 0, back_deg: good ? 3 : 14, lux: 420
    };
    await tickSession({ sessionId: s.id, minutes: 1, metrics, distracted: chance(0.12) ? 'medium' : 'none', band });
    const after = await getSession(s.id);
    if (after && Number(after.focused_minutes) >= Number(after.planned_minutes)) {
      await endSession(s.id, { completed: true });
      await emit({
        linkId: 'L06', from: 'E0', to: 'E3→E1', event: 'task.completed',
        payload: { childId: s.child_id, taskId: s.task_id, minutes: after.focused_minutes }
      });
    }
    return;
  }

  const p = phase();
  if (p === 'night' || !chance(p === 'evening' ? 0.2 : 0.05)) return;
  const kids = [];
  for (const c of await childrenWithDevice()) {
    const dev = await get('SELECT status FROM devices WHERE id = ?', c.device_id);
    if (dev?.status === 'online') kids.push(c);
  }
  if (!kids.length) return;
  const child = pick(kids);
  const task = await get(
    "SELECT * FROM tasks WHERE child_id = ? AND date = ? AND status IN ('todo','doing') ORDER BY order_index LIMIT 1",
    child.id, localDate()
  );
  if (!task) return;
  await startSession({ childId: child.id, taskId: task.id, minutes: task.est_minutes, band: bandOf(Number(child.grade) || 3) });
  await emit({ linkId: 'L04', from: 'E0', to: 'E3', event: 'focus.start', payload: { childId: child.id, taskId: task.id } });
}

async function chatTick() {
  if (!chance(0.06)) return;
  const kids = await all("SELECT id, grade FROM users WHERE role = 'child'");
  if (!kids.length) return;
  const child = pick(kids);
  const band = bandOf(Number(child.grade) || 3);
  const intent = phase() === 'night' ? 'end_of_day' : chance(0.5) ? 'chat_open' : 'silence';
  const line = build(intent, {}, band);
  await run(
    `INSERT INTO chat_messages (id, child_id, ts, role, text, intent, template_id, checks, emotion, safety)
     VALUES (?, ?, ?, 'xiaoman', ?, ?, ?, ?, 'calm', 'pass')`,
    uid('cm_'), child.id, nowIso(), line.text, intent, line.templateId,
    JSON.stringify(line.tone?.checks || [])
  );
}

async function adminTick() {
  const devices = await all('SELECT * FROM devices');
  if (devices.length && chance(0.035)) {
    const dev = pick(devices);
    await run(
      `INSERT INTO alerts (id, device_id, level, code, message, ts, ack) VALUES (?, ?, 'info', 'TEMP_OK', ?, ?, 0)`,
      uid('al_'), dev.id, '设备温度正常，例行采样', nowIso()
    );
  }
  if (chance(0.03)) {
    const open = await get('SELECT id FROM alerts WHERE ack = 0 ORDER BY ts ASC LIMIT 1');
    if (open) await run('UPDATE alerts SET ack = 1 WHERE id = ?', open.id);
  }
  if (chance(0.02)) {
    const ticket = await get("SELECT * FROM tickets WHERE status != 'resolved' ORDER BY created_at ASC LIMIT 1");
    if (ticket) {
      const next = ticket.status === 'open' ? 'processing' : 'resolved';
      await run('UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?', next, nowIso(), ticket.id);
    }
  }
  if (chance(0.025)) {
    const kids = await all("SELECT id FROM users WHERE role = 'child'");
    if (kids.length) {
      const child = pick(kids);
      const task = await get("SELECT * FROM tasks WHERE child_id = ? ORDER BY created_at DESC LIMIT 1", child.id);
      const kps = task ? JSON.parse(task.kp_ids || '[]') : [];
      await run(
        `INSERT INTO error_records (id, child_id, task_id, question_id, kp_id, wrong_step, ts, redo_done, redo_correct)
         VALUES (?, ?, ?, NULL, ?, '首次尝试', ?, 0, NULL)`,
        uid('er_'), child.id, task?.id || null, kps[0] || null, nowIso()
      );
      await emit({
        linkId: 'L06', from: 'E0', to: 'E3→E1', event: 'error.record',
        payload: { childId: child.id, taskId: task?.id || null, kpId: kps[0] || null }
      });
    }
  }
}

async function prune() {
  if (ticks % 20 !== 0) return;
  await run('DELETE FROM signal_log WHERE id NOT IN (SELECT id FROM signal_log ORDER BY ts DESC, rowid DESC LIMIT 300)');
  await run('DELETE FROM posture_samples WHERE id NOT IN (SELECT id FROM posture_samples ORDER BY ts DESC, rowid DESC LIMIT 400)');
  await run('DELETE FROM chat_messages WHERE id NOT IN (SELECT id FROM chat_messages ORDER BY ts DESC, rowid DESC LIMIT 160)');
  await run('DELETE FROM link_events WHERE id NOT IN (SELECT id FROM link_events ORDER BY ts DESC, rowid DESC LIMIT 200)');
  await run('DELETE FROM alerts WHERE ack = 1 AND id NOT IN (SELECT id FROM alerts WHERE ack = 1 ORDER BY ts DESC, rowid DESC LIMIT 60)');
}

async function tick() {
  ticks += 1;
  try {
    await heartbeat();
    await zoneTick();
    await sessionTick();
    await chatTick();
    await adminTick();
    await prune();
    broadcastData({ tick: ticks, ts: nowIso(), phase: phase() });
  } catch (err) {
    console.error('[simulator] tick failed:', err.message);
  }
}

export function startSimulator() {
  if (process.env.SIMULATOR === '0') return;
  if (timer) return;
  timer = setInterval(tick, INTERVAL);
  timer.unref();
  console.log(`  实时数据仿真器：每 ${INTERVAL / 1000} 秒推进一次（SIMULATOR=0 可关闭）`);
}

export function stopSimulator() {
  if (timer) clearInterval(timer);
  timer = null;
  privacyTimers.clear();
}
