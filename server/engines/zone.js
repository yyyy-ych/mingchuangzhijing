/**
 * 三区判定与隐私闸门（第 4 章，架构正中间的那道开关）
 * 不判断“孩子在干什么”，只判断“孩子现在在哪个区”，由区决定权限。
 * 判定刻意不对称：进入要连续确认，退出立刻生效，另外留宽限期。宁可漏看，不可错看。
 */
import { all, get, run, transaction } from '../db/index.js';
import { GATES, SIGNALS, ZONES, ZONE_POLICY } from '../config/domain.js';
import { localDate, uid, nowIso } from '../lib/http.js';
import { build } from './tone.js';

const states = new Map();

async function loadOpenSegment(childId) {
  return get(
    'SELECT * FROM zone_segments WHERE child_id = ? AND end_at IS NULL ORDER BY start_at DESC LIMIT 1',
    childId
  );
}

export async function getState(childId) {
  if (states.has(childId)) return states.get(childId);
  const open = await loadOpenSegment(childId);
  const lastLog = await get('SELECT decision FROM signal_log WHERE child_id = ? ORDER BY ts DESC LIMIT 1', childId);
  const st = {
    childId,
    zone: open?.zone || 'life',
    mode: 'idle',
    streak: 0,
    care: Number(open?.care_flag || 0) === 1,
    graceUntil: null,
    segmentStart: open?.start_at || nowIso(),
    strength: 0,
    lastSignals: null,
    lastDecision: lastLog?.decision || (open ? '从上次未结束的区段恢复' : '默认不在学习区'),
    updatedAt: nowIso(),
    remindCount: 0
  };
  states.set(childId, st);
  return st;
}

export function gatesFor(zone) {
  const dev = ZONES[zone].device;
  return [
    { key: 'lens', label: '镜头挡片', state: dev.camera ? '开启' : '合上', ok: dev.camera, physical: true, detail: GATES[0].detail },
    { key: 'mic', label: '麦克风继电器', state: dev.mic ? '通电' : '断电', ok: dev.mic, physical: true, detail: GATES[1].detail },
    { key: 'disk', label: '数据落地', state: dev.dataLands ? '结构化落库' : '不写盘', ok: dev.dataLands, physical: false, detail: GATES[2].detail },
    { key: 'arm', label: '机械臂', state: dev.arm === 'home' ? '归位' : dev.arm === 'idle' ? '静止' : '可用', ok: dev.arm === 'active', physical: true, detail: GATES[3].detail },
    { key: 'indicator', label: '采集指示灯', state: dev.camera ? '常亮' : '熄灭', ok: dev.camera, physical: true, detail: '采集时常亮，私人区熄灭，孩子一眼可见' }
  ];
}

async function closeSegment(childId, at, patch = {}) {
  const open = await loadOpenSegment(childId);
  if (!open) return null;
  await run('UPDATE zone_segments SET end_at = ?, care_flag = ? WHERE id = ?', at, Number(!!(patch.care ?? open.care_flag)), open.id);
  return open;
}

async function openSegment(childId, zone, at, source = 'inferred', care = 0) {
  const id = uid('seg_');
  await run(
    `INSERT INTO zone_segments (id, child_id, date, zone, start_at, end_at, source, content_visible, care_flag)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    id, childId, localDate(new Date(at)), zone, at, source, ZONES[zone].device.dataLands ? 1 : 0, Number(!!care)
  );
  return id;
}

/**
 * 判定入口：六路信号 → 区 + 闸门 + 决策说明
 * 非学习区的任何内容型字段，在这里被丢弃：不写盘、不入库、不上传。
 */
export async function evaluate({ childId, deviceId, signals = {}, persist = true }) {
  const st = await getState(childId);
  const at = nowIso();
  const s = {
    position: signals.position ?? 'desk',
    posture: signals.posture ?? 'upright',
    ink: signals.ink ?? false,
    screen: signals.screen ?? 'off',
    sound: signals.sound ?? 'environment',
    plan: signals.plan ?? false,
    activity: signals.activity ?? null,
    privacyKey: !!signals.privacyKey
  };

  const positives = [
    s.position === 'desk',
    s.posture === 'upright',
    s.ink,
    s.screen === 'study',
    s.sound !== 'quiet',
    s.plan
  ].filter(Boolean).length;
  const score = (s.ink ? 2 : 0) + (s.position === 'desk' ? 1 : 0) + (s.posture === 'upright' ? 1 : 0)
    + (s.screen === 'study' ? 1 : 0) + (s.sound === 'environment' ? 1 : 0) + (s.plan ? 1 : 0);

  let zone = st.zone;
  let mode = 'idle';
  let decision = '';
  let care = st.care;

  if (s.privacyKey) {
    zone = 'private';
    mode = 'privacy_key';
    decision = '隐私键按下：立刻进私人区，家长端只显示“私人时间”，不可回看、不可追问。';
    care = false;
  } else if (s.activity === 'cry') {
    zone = 'private';
    mode = 'care';
    care = true;
    decision = '情绪激动或哭了：立刻退出全部监督，不录、不传、不留，家长端只推一条无内容的关怀提示。';
  } else if (s.activity === 'call') {
    zone = 'private';
    mode = 'call';
    decision = '同学来家里或视频通话：判为私人区，直接断开。';
  } else if (['journal', 'drawing', 'craft'].includes(s.activity)) {
    zone = 'autonomous';
    mode = 'autonomous';
    decision = '写日记、画画、做手工：不是作业的自主活动，退出监督，也不算娱乐时间。';
  } else if (s.screen === 'entertainment' && st.zone === 'study' && s.position === 'desk') {
    zone = 'study';
    mode = 'entertainment_pause';
    decision = '学习区里的娱乐切换：任务暂停，不打断、不告状，回来时提示还剩多久；家长端只显示完成度与切换次数。';
  } else if (s.position === 'away' || s.position === 'absent') {
    const graceEnd = st.graceUntil ? new Date(st.graceUntil).getTime() : 0;
    if (st.zone === 'study' && graceEnd > Date.now()) {
      zone = 'study';
      mode = 'grace';
      decision = `学习中出去喝水：留三到五分钟宽限，还剩 ${Math.ceil((graceEnd - Date.now()) / 1000)} 秒，不判离开，正常计入学习时长。`;
    } else if (st.zone === 'study' && !st.graceUntil) {
      st.graceUntil = new Date(Date.now() + ZONE_POLICY.exitGraceSeconds * 1000).toISOString();
      zone = 'study';
      mode = 'grace';
      decision = '人刚离开书桌：先给三到五分钟宽限，避免把喝口水判成离开。';
    } else {
      zone = 'life';
      mode = 'away';
      decision = '人不在书桌前：退出学习区，只剩自由时长这一个数字。';
      st.graceUntil = null;
    }
  } else {
    st.graceUntil = null;
    const candidate = score >= ZONE_POLICY.enterMinScore && positives >= ZONE_POLICY.enterMinSignals
      && s.posture !== 'lying' && s.posture !== 'leaning';
    if (candidate) {
      if (st.zone !== 'study') {
        st.streak += 1;
        if (st.streak >= ZONE_POLICY.enterStreakSamples) {
          zone = 'study';
          mode = 'confirmed';
          decision = `六路信号中 ${positives} 路确认、持续约 20 秒，才切进学习区（加权分 ${score}/7）。`;
          st.streak = 0;
        } else {
          zone = st.zone;
          mode = 'pending';
          decision = `信号正在确认：${st.streak}/${ZONE_POLICY.enterStreakSamples} 次，未满不进学习区。`;
        }
      } else {
        zone = 'study';
        mode = 'confirmed';
        decision = `持续确认中（加权分 ${score}/7），保持学习区。`;
      }
    } else {
      if (s.posture === 'lying' || s.posture === 'leaning') {
        zone = 'life';
        mode = 'not_study';
        decision = '姿态是躺靠，不进学习区（只有伏案才算学习）。';
      } else if (st.zone === 'study' && score < 3) {
        zone = 'life';
        mode = 'signal_gone';
        decision = '学习信号消失，立刻退出采集（不靠软件开关，闸门直接落下）。';
      } else {
        zone = st.zone;
        mode = 'hysteresis';
        decision = `信号不足（加权分 ${score}/7），停在原区，避免在边界上来回跳。`;
      }
      st.streak = 0;
    }
  }

  const changed = zone !== st.zone || (mode === 'care' && !st.care);
  if (persist && changed) {
    await transaction(async () => {
      await closeSegment(childId, at, { care });
      await openSegment(childId, zone, at, s.privacyKey ? 'privacy_key' : s.activity === 'cry' ? 'care' : 'inferred', care ? 1 : 0);
    });
  }

  Object.assign(st, {
    zone, mode, care, lastSignals: s, lastDecision: decision, updatedAt: at, strength: score,
    segmentStart: changed ? at : st.segmentStart
  });

  if (persist && !['private', 'care'].includes(zone)) {
    await run(
      `INSERT INTO signal_log (id, device_id, child_id, ts, zone, payload, decision) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      uid('sg_'), deviceId || 'dev_1', childId, at, zone, JSON.stringify({
        ...s,
        positives, score
      }), decision
    );
  }

  return {
    zone,
    zoneLabel: ZONES[zone].label,
    zoneColor: ZONES[zone].color,
    mode,
    care,
    careMessage: care ? '建议关注情绪（无内容）' : null,
    decision,
    score,
    positives,
    streak: st.streak,
    streakNeeded: ZONE_POLICY.enterStreakSamples,
    graceSeconds: st.graceUntil ? Math.max(0, Math.ceil((new Date(st.graceUntil) - Date.now()) / 1000)) : 0,
    gates: gatesFor(zone),
    permission: ZONES[zone].device,
    parentSees: ZONES[zone].parentSees,
    contentVisible: ZONES[zone].contentVisible,
    updatedAt: at
  };
}

export async function privacyKey(childId, on, band = 3) {
  const st = await getState(childId);
  const at = nowIso();
  if (on) {
    await transaction(async () => {
      await closeSegment(childId, at);
      await openSegment(childId, 'private', at, 'privacy_key', 0);
    });
    const line = build('zone_leave', {}, band);
    Object.assign(st, { zone: 'private', mode: 'privacy_key', care: false, segmentStart: at, graceUntil: null, lastDecision: '隐私键：立即物理断开' });
    await run('INSERT INTO privacy_events (id, child_id, ts, kind, duration_sec) VALUES (?, ?, ?, ?, ?)', uid('pv_'), childId, at, 'privacy_key', 0);
    const r = await evaluate({ childId, deviceId: null, signals: { privacyKey: true }, persist: false });
    return { ...r, xiaoman: line.text, note: '这个键不设次数限制，也不需家长授权。按得越多，说明孩子越信任这套系统。' };
  }

  const last = await get('SELECT * FROM privacy_events WHERE child_id = ? AND duration_sec = 0 ORDER BY ts DESC LIMIT 1', childId);
  if (last) {
    const dur = Math.max(0, Math.round((Date.now() - new Date(last.ts).getTime()) / 1000));
    await run('UPDATE privacy_events SET duration_sec = ? WHERE id = ?', dur, last.id);
  }
  await transaction(async () => {
    await closeSegment(childId, at);
    await openSegment(childId, 'life', at, 'privacy_key', 0);
  });
  Object.assign(st, { zone: 'life', mode: 'privacy_off', segmentStart: at, lastDecision: '隐私键解除：先回到生活区，等信号确认再进学习区' });
  const r = await evaluate({ childId, deviceId: null, signals: { position: 'away' }, persist: false });
  return { ...r, xiaoman: '灯给你留着，你随时可以再按一次。', note: '解除后重新走一遍进入判定，不会有“刚才记录了多久”的追问。' };
}

/** 今天的三色时间轴：私人区只给色块，不给内容 */
export async function timeline(childId, date = localDate()) {
  const rows = await all(
    'SELECT * FROM zone_segments WHERE child_id = ? AND date = ? ORDER BY start_at ASC',
    childId, date
  );
  const nowT = Date.now();
  return rows.map((r) => {
    const start = new Date(r.start_at).getTime();
    const end = r.end_at ? new Date(r.end_at).getTime() : nowT;
    const minutes = Math.max(0, Math.round((end - start) / 60000));
    const zone = ZONES[r.zone] || ZONES.life;
    return {
      id: r.id,
      zone: r.zone,
      label: zone.label,
      color: zone.color,
      startAt: r.start_at,
      endAt: r.end_at,
      minutes,
      source: r.source,
      care: Number(r.care_flag) === 1,
      contentVisible: zone.contentVisible,
      // 私人区不返回任何内容载体
      content: zone.contentVisible ? null : null
    };
  });
}

export async function zoneTotals(childId, date = localDate()) {
  const segs = await timeline(childId, date);
  const totals = { study: 0, life: 0, private: 0, autonomous: 0 };
  for (const s of segs) totals[s.zone] = (totals[s.zone] || 0) + s.minutes;
  const privateFalse = await get(
    `SELECT COUNT(*) AS n FROM zone_segments WHERE child_id = ? AND date = ? AND zone = 'study' AND source = 'missjudged'`,
    childId, date
  );
  return {
    totals,
    summary: `今天专注学习 ${totals.study} 分钟，自由时间 ${totals.life} 分钟，私人时间 ${totals.private} 分钟。`,
    privateFalseRate: Number(privateFalse?.n || 0),
    privacyKeyCount: Number((await get('SELECT COUNT(*) AS n FROM privacy_events WHERE child_id = ? AND substr(ts,1,10) = ?', childId, date))?.n || 0)
  };
}

export const zoneMatrix = () => Object.values(ZONES).map((z) => ({
  key: z.key, label: z.label, when: z.when, device: z.device, parentSees: z.parentSees, color: z.color
}));

export const signalsMeta = () => SIGNALS;
