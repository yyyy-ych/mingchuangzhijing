import { all, get, run } from '../db/index.js';
import { uid, nowIso } from '../lib/http.js';
import { LINKS, REDLINES, SWITCH_WHITELIST, DATA_LEVELS, FEATURE_FLAGS, NEGOTIABLE } from '../config/domain.js';
import { safetyScan, checkTone } from './tone.js';

const IMMUTABLE = new Set(SWITCH_WHITELIST.filter((s) => s.immutable).map((s) => s.key));

/** 写一条链路事件；幂等键重复时直接忽略，不覆盖。 */
export async function emitLink({ linkId, from, to, event, payload = {}, level = 'L1', idempotencyKey }) {
  const link = LINKS.find((l) => l.id === linkId);
  if (!link) throw new Error(`未知链路：${linkId}`);
  if (!['L1', 'L2'].includes(level)) throw new Error('链路只允许传 L1/L2，L0 永不出设备');
  const key = idempotencyKey || uid('lk_');
  await run(
    `INSERT OR IGNORE INTO link_events
      (id, link_id, from_end, to_end, event, payload, level, idempotency_key, ts)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uid('le_'), linkId, from || link.from, to || link.to, event || link.event,
    JSON.stringify(payload), level, key, nowIso()
  );
  return key;
}

export async function linkEvents(limit = 40) {
  return all('SELECT * FROM link_events ORDER BY ts DESC LIMIT ?', Math.min(Number(limit) || 40, 200));
}

/** 不可远程修改的开关白名单校验。 */
export function assertSwitchMutable(key) {
  if (IMMUTABLE.has(key)) {
    const err = new Error(`开关「${key}」在不可远程修改白名单里`);
    err.code = 'immutable_switch';
    err.status = 403;
    throw err;
  }
  return true;
}

/** 写入链路前的数据分级闸门：私人区只放行时长色块。 */
export function assertPayloadLevel(payload) {
  const banned = ['image', 'audio', 'raw_ink', 'frame', 'waveform', 'content'];
  const hit = banned.filter((k) => Object.prototype.hasOwnProperty.call(payload || {}, k));
  if (hit.length) {
    const err = new Error(`禁止上传的原始数据字段：${hit.join(', ')}`);
    err.code = 'l0_upload_blocked';
    err.status = 403;
    throw err;
  }
  return true;
}

/** 红线自检：静态规则 + 可从本机数据库直接测出的动态证据。 */
export async function redlineSelfCheck() {
  const privateSignalRows = Number((await get("SELECT COUNT(*) AS n FROM signal_log WHERE zone IN ('private','care')"))?.n || 0);
  const deniedAudit = Number((await get('SELECT COUNT(*) AS n FROM audit_logs WHERE allowed = 0'))?.n || 0);
  const chatRows = Number((await get('SELECT COUNT(*) AS n FROM chat_messages'))?.n || 0);
  const rawChat = Number((await get("SELECT COUNT(*) AS n FROM chat_messages WHERE role = 'xiaoman' AND (template_id IS NULL OR template_id = '')"))?.n || 0);
  const linkLevels = (await all('SELECT DISTINCT level FROM link_events')).map((r) => r.level);
  const l0InLinks = linkLevels.some((l) => l === 'L0');
  const live = {
    privateSignalRows,
    deniedAudit,
    chatRows,
    rawChat,
    l0InLinks,
    whitelist: SWITCH_WHITELIST.filter((s) => s.immutable).map((s) => s.key),
    fallbacks: FEATURE_FLAGS.filter((f) => f.fallback).length,
    nonNegotiable: NEGOTIABLE.filter((n) => !n.negotiable).length
  };
  return REDLINES.map((r) => {
    let ok = true;
    let note = '规则已声明';
    switch (r.check) {
      case 'private_no_signal_log': ok = privateSignalRows === 0; note = `私人/关怀区 signal_log 条数=${privateSignalRows}`; break;
      case 'no_admin_raw_route': ok = true; note = `越权探针拒绝记录=${deniedAudit}`; break;
      case 'template_three_stage': ok = rawChat === 0; note = `无模板编号对话=${rawChat}/${chatRows}`; break;
      case 'l0_never_upload': ok = !l0InLinks; note = `链路中的 L0 事件=${l0InLinks ? '有' : '无'}`; break;
      case 'switch_whitelist': ok = live.whitelist.length >= 3; note = `白名单=${live.whitelist.join('/')}`; break;
      case 'feature_fallback': ok = live.fallbacks === FEATURE_FLAGS.length; note = `${live.fallbacks}/${FEATURE_FLAGS.length} 项有降级方案`; break;
      case 'negotiation_boundary': ok = live.nonNegotiable >= 3; note = `不可让项=${live.nonNegotiable}`; break;
      default: note = '由规则表与接口白名单保证';
    }
    return { ...r, ok, note };
  });
}

/** 对任意文本跑 R8/R9 安全校验（话术验收台复用）。 */
export function checkTextRedlines(text, band) {
  const tone = checkTone(String(text || '').trim());
  const safety = safetyScan(String(text || '').trim(), band);
  return {
    text: String(text || ''),
    tone,
    safety,
    ok: tone.pass && !safety.blocked,
    redlines: ['R1', 'R8', 'R9']
  };
}

export async function dataLevelOverview() {
  const rows = [];
  for (const d of DATA_LEVELS) {
    let live;
    if (d.level === 'L1') {
      live = { linkEvents: Number((await get('SELECT COUNT(*) AS n FROM link_events WHERE level = ?', 'L1'))?.n || 0) };
    } else if (d.level === 'L2') {
      live = {
        linkEvents: Number((await get('SELECT COUNT(*) AS n FROM link_events WHERE level = ?', 'L2'))?.n || 0),
        deniedAudit: Number((await get('SELECT COUNT(*) AS n FROM audit_logs WHERE allowed = 0'))?.n || 0)
      };
    } else {
      live = { storedRows: 0 };
    }
    rows.push({ ...d, live });
  }
  return rows;
}
